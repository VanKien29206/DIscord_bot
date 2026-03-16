const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  NoSubscriberBehavior,
  VoiceConnectionStatus,
  entersState,
  AudioPlayerStatus,
  StreamType,
} = require("@discordjs/voice");
const YouTube = require("youtube-sr").default;
const { spawn } = require("child_process");
const { join } = require("path");
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require("discord.js");

const YT_DLP_PATH = join(__dirname, "..", "yt-dlp.exe");
const FFMPEG_PATH = join(__dirname, "..", "node_modules", "ffmpeg-static", "ffmpeg.exe");

const SEARCH_CACHE_TTL = 10 * 60 * 1000;
const VIDEO_INFO_CACHE_TTL = 15 * 60 * 1000;
const searchCache = new Map(); // query(normalized) -> { data, time }
const videoInfoCache = new Map(); // url -> { data, time }

// ========== QUẢN LÝ HÀNG ĐỢI THEO GUILD ==========
const queues = new Map();

function getQueue(guildId) {
  if (!queues.has(guildId)) {
    queues.set(guildId, {
      songs: [],
      current: 0,
      player: null,
      connection: null,
      loop: "off", // off | song | queue
      autoplay: false,
      paused: false,
      nowPlayingMsg: null,
      idleTimer: null,
      seekPosition: 0,
      playStartedAt: null,
      seekDebounce: null,
      activeProcs: [],
      textChannel: null,
    });
  }
  return queues.get(guildId);
}

function destroyQueue(guildId, keepConnection = false) {
  const queue = queues.get(guildId);
  if (queue) {
    clearTimeout(queue.idleTimer);
    clearTimeout(queue.seekDebounce);
    killActiveProcs(queue);
    if (queue.player) queue.player.stop(true);
    if (!keepConnection && queue.connection) {
      try { queue.connection.destroy(); } catch (e) {}
    }
    queues.delete(guildId);
  }
}

function killActiveProcs(queue) {
  if (!queue?.activeProcs) return;
  for (const proc of queue.activeProcs) {
    try { proc.kill("SIGKILL"); } catch {}
  }
  queue.activeProcs = [];
}

// ========== TIỆN ÍCH ==========
function formatDuration(seconds) {
  if (!seconds || isNaN(seconds)) return "Live";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function isYouTubeURL(str) {
  return /^(https?:\/\/)?(www\.)?(youtube\.com\/(watch|playlist|shorts)|youtu\.be\/)/.test(str);
}

// ========== LẤY AUDIO STREAM TỪ YT-DLP ==========
// ========== CACHE URL TRỰC TIẾP (GLOBAL) ==========
const directUrlCache = new Map(); // ytUrl -> { directUrl, time }
const URL_CACHE_TTL = 5 * 60 * 1000; // 5 phút

async function getCachedDirectURL(ytUrl) {
  const cached = directUrlCache.get(ytUrl);
  if (cached && (Date.now() - cached.time) < URL_CACHE_TTL) {
    return cached.directUrl;
  }
  const directUrl = await getDirectURL(ytUrl);
  directUrlCache.set(ytUrl, { directUrl, time: Date.now() });
  return directUrl;
}

function prefetchNextSong(guildId) {
  const queue = queues.get(guildId);
  if (!queue) return;
  const nextIdx = queue.current + 1;
  if (nextIdx < queue.songs.length) {
    getCachedDirectURL(queue.songs[nextIdx].url).catch(() => {});
  }
}

function cleanupExpiredCache(map, ttl) {
  const now = Date.now();
  for (const [key, value] of map.entries()) {
    if (!value || now - value.time > ttl) {
      map.delete(key);
    }
  }
}

// ========== TẠO STREAM (luôn dùng direct URL + ffmpeg) ==========
async function createYTDLPStream(url, startTime = 0, queue = null) {
  killActiveProcs(queue);

  const directUrl = await getCachedDirectURL(url);

  const ffmpegArgs = [
    "-hide_banner", "-loglevel", "error",
    "-reconnect", "1", "-reconnect_streamed", "1",
    "-reconnect_delay_max", "5",
  ];

  if (startTime > 0) {
    ffmpegArgs.push("-ss", String(Math.floor(startTime)));
  }

  ffmpegArgs.push(
    "-i", directUrl,
    "-vn",
    "-f", "s16le", "-ar", "48000", "-ac", "2",
    "-threads", "1",
    "pipe:1"
  );

  const proc = spawn(FFMPEG_PATH, ffmpegArgs, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  proc.stderr.on("data", (data) => {
    const msg = data.toString().trim();
    if (msg && !isExpectedPipeError(msg)) console.error("[ffmpeg]", msg);
  });
  if (queue) queue.activeProcs.push(proc);
  proc.on("close", () => removeProc(queue, proc));
  return { stream: proc.stdout, inputType: StreamType.Raw };
}

function isExpectedPipeError(msg) {
  return /Invalid argument|Broken pipe|Error muxing|Error writing|Error closing|Error submitting|Error in the pull function|IO error|Error number/i.test(msg);
}

function removeProc(queue, proc) {
  if (!queue?.activeProcs) return;
  const idx = queue.activeProcs.indexOf(proc);
  if (idx !== -1) queue.activeProcs.splice(idx, 1);
}

// ========== LẤY URL TRỰC TIẾP ==========
async function getDirectURL(url) {
  return new Promise((resolve, reject) => {
    const args = [
      url,
      "-f", "bestaudio",
      "-g",
      "--no-warnings",
      "--no-playlist",
      "--no-check-certificates",
      "--quiet",
    ];
    const proc = spawn(YT_DLP_PATH, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let data = "";
    proc.stdout.on("data", (chunk) => { data += chunk; });
    proc.on("close", (code) => {
      if (code !== 0) return reject(new Error("yt-dlp get-url failed"));
      resolve(data.trim());
    });
    proc.on("error", reject);
  });
}

async function searchWithYtDlp(query) {
  return new Promise((resolve, reject) => {
    const args = [
      `ytsearch3:${query}`,
      "--dump-single-json",
      "--skip-download",
      "--no-warnings",
      "--quiet",
      "--no-check-certificates",
    ];
    const proc = spawn(YT_DLP_PATH, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    proc.on("close", (code) => {
      if (code !== 0) {
        return reject(new Error(stderr.trim() || "yt-dlp search failed"));
      }
      try {
        const parsed = JSON.parse(stdout || "{}");
        const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
        const first = entries.find((x) => x && (x.id || x.webpage_url));
        if (!first) return resolve(null);

        const id = first.id;
        const url = first.webpage_url || (id ? `https://www.youtube.com/watch?v=${id}` : null);
        if (!url) return resolve(null);

        const thumbnails = Array.isArray(first.thumbnails) ? first.thumbnails : [];
        const thumb = thumbnails.length > 0 ? thumbnails[thumbnails.length - 1].url : null;

        resolve({
          title: first.title || "Không rõ",
          url,
          duration: Number(first.duration) || 0,
          thumbnail: thumb,
          author: first.uploader || first.channel || "Không rõ",
        });
      } catch (e) {
        reject(e);
      }
    });

    proc.on("error", reject);
  });
}

async function searchVideoInfo(query) {
  const key = query.trim().toLowerCase();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.time < SEARCH_CACHE_TTL) {
    return cached.data;
  }

  let info = null;

  try {
    const results = await YouTube.search(query, { limit: 3, type: "video" });
    if (results && results.length > 0) {
      const picked = results.find((x) => x?.url) || results[0];
      info = {
        title: picked.title || "Không rõ",
        url: picked.url,
        duration: picked.duration ? Math.floor(picked.duration / 1000) : 0,
        thumbnail: picked.thumbnail?.url || null,
        author: picked.channel?.name || "Không rõ",
      };
    }
  } catch {}

  if (!info) {
    info = await searchWithYtDlp(query);
  }

  if (info) {
    cleanupExpiredCache(searchCache, SEARCH_CACHE_TTL);
    searchCache.set(key, { data: info, time: Date.now() });
  }

  return info;
}

// ========== TÌM BÀI TỰ ĐỘNG (AUTOPLAY) ==========
async function findAutoplayNext(queue) {
  const playedUrls = new Set(queue.songs.map((s) => s.url));
  const recentSongs = queue.songs.slice(-5);
  const artists = [...new Set(recentSongs.map((s) => s.author).filter((a) => a && a !== "Không rõ"))];
  const titles = recentSongs.map((s) => s.title || "");

  function extractKeywords(title) {
    return title
      .replace(/\(.*?\)|\[.*?\]/g, "")
      .replace(/official|music video|mv|lyrics|lyric|audio|hd|4k|remaster|ft\.?|feat\.?/gi, "")
      .trim();
  }

  const cleanTitles = titles.map(extractKeywords).filter(Boolean);
  const queries = [];

  if (artists[0]) {
    queries.push(`${artists[0]} top songs`);
    queries.push(`${artists[0]} best hits`);
  }
  if (cleanTitles[0]) {
    const words = cleanTitles[0].split(/\s+/).filter((w) => w.length > 2).slice(0, 3);
    if (words.length > 0) queries.push(`${words.join(" ")} nhạc tương tự`);
  }
  if (artists.length >= 2) {
    queries.push(`${artists.slice(0, 2).join(" ")} similar music`);
  }
  const genreHints = ["chill", "acoustic", "remix", "cover", "lofi", "ballad", "EDM", "pop", "R&B"];
  if (artists[0]) {
    const hint = genreHints[Math.floor(Math.random() * genreHints.length)];
    queries.push(`${artists[0]} ${hint}`);
  }

  for (const query of queries) {
    try {
      const results = await YouTube.search(query, { limit: 15, type: "video" });
      const candidates = results.filter((r) =>
        r.url && !playedUrls.has(r.url) && (!r.duration || r.duration > 30000)
      );
      if (candidates.length > 0) {
        const pick = candidates[Math.floor(Math.random() * Math.min(5, candidates.length))];
        return {
          title: pick.title || "Không rõ",
          url: pick.url,
          duration: pick.duration ? Math.floor(pick.duration / 1000) : 0,
          thumbnail: pick.thumbnail?.url || null,
          author: pick.channel?.name || "Không rõ",
          requester: "Tự động phát",
        };
      }
    } catch {}
  }
  return null;
}

// ========== LẤY THÔNG TIN VIDEO (youtube-sr — nhanh) ==========
async function getVideoInfo(url) {
  const cached = videoInfoCache.get(url);
  if (cached && Date.now() - cached.time < VIDEO_INFO_CACHE_TTL) {
    return cached.data;
  }

  const video = await YouTube.getVideo(url);
  if (!video) throw new Error("Không tìm thấy video");
  const info = {
    title: video.title || "Không rõ",
    url: video.url,
    duration: video.duration ? Math.floor(video.duration / 1000) : 0,
    thumbnail: video.thumbnail?.url || null,
    author: video.channel?.name || "Không rõ",
  };

  cleanupExpiredCache(videoInfoCache, VIDEO_INFO_CACHE_TTL);
  videoInfoCache.set(url, { data: info, time: Date.now() });
  return info;
}

// ========== LẤY PLAYLIST (yt-dlp — ổn định) ==========
async function getPlaylistInfo(url) {
  return new Promise((resolve, reject) => {
    const args = [url, "--flat-playlist", "--dump-json", "--no-warnings", "--no-check-certificates", "--quiet"];
    const proc = spawn(YT_DLP_PATH, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let data = "";
    proc.stdout.on("data", (chunk) => { data += chunk; });
    proc.on("close", (code) => {
      if (code !== 0) return reject(new Error("yt-dlp playlist failed"));
      try {
        const lines = data.trim().split("\n").filter(Boolean);
        if (lines.length === 0) return reject(new Error("Playlist trống"));
        const videos = lines.map((line) => {
          const info = JSON.parse(line);
          return {
            title: info.title || "Không rõ",
            url: info.url
              ? (info.url.startsWith("http") ? info.url : `https://www.youtube.com/watch?v=${info.id || info.url}`)
              : info.webpage_url || `https://www.youtube.com/watch?v=${info.id}`,
            duration: info.duration || 0,
            thumbnail: info.thumbnails?.[0]?.url || null,
            author: info.uploader || info.channel || "Không rõ",
          };
        });
        resolve(videos);
      } catch (e) { reject(e); }
    });
    proc.on("error", reject);
  });
}

// ========== TẠO EMBED & BUTTONS ==========
function createNowPlayingEmbed(queue) {
  const song = queue.songs[queue.current];
  if (!song) return null;

  const elapsed = queue.playStartedAt ? (Date.now() - queue.playStartedAt) / 1000 : 0;
  const currentPos = Math.min(Math.floor(queue.seekPosition + elapsed), song.duration || 9999);
  const loopText = queue.loop === "off" ? "Tắt" : queue.loop === "song" ? "🔂 Bài hiện tại" : "🔁 Cả hàng đợi";
  const statusText = queue.paused ? "⏸️ Tạm dừng" : "▶️ Đang phát";

  const embed = new EmbedBuilder()
    .setColor(0xff0000)
    .setTitle("🎵 Trình phát nhạc")
    .setDescription(
      `**${song.title}**\n` +
      `👤 ${song.author}\n\n` +
      `${statusText}\n` +
      `⏱️ \`${formatDuration(currentPos)}\` / \`${formatDuration(song.duration)}\`\n` +
      ` Lặp: ${loopText} | 📻 Tự động phát: ${queue.autoplay ? "Bật" : "Tắt"}\n\n` +
      `📋 Hàng đợi: **${queue.current + 1}/${queue.songs.length}** bài`
    )
    if (song.thumbnail) embed.setThumbnail(song.thumbnail);
    if (song.requester) embed.setFooter({ text: `Yêu cầu bởi ${song.requester}` });

  return embed;
}

function createControlButtons(queue) {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("music_prev").setEmoji("⏮️").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("music_back10").setEmoji("⏪").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("music_pause")
      .setEmoji(queue.paused ? "▶️" : "⏸️")
      .setStyle(queue.paused ? ButtonStyle.Success : ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("music_fwd10").setEmoji("⏩").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("music_next").setEmoji("⏭️").setStyle(ButtonStyle.Secondary),
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("music_stop").setEmoji("⏹️").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId("music_loop").setEmoji("🔄").setStyle(ButtonStyle.Secondary).setLabel(queue.loop === "off" ? "Lặp" : queue.loop === "song" ? "🔂" : "🔁"),
    new ButtonBuilder().setCustomId("music_shuffle").setEmoji("🔀").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("music_autoplay").setEmoji("📻").setStyle(queue.autoplay ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("music_queue").setEmoji("📋").setStyle(ButtonStyle.Secondary).setLabel("Hàng đợi"),
  );

  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("music_help").setEmoji("❓").setStyle(ButtonStyle.Secondary).setLabel("Hướng dẫn"),
  );

  return [row1, row2, row3];
}

// ========== PHÁT NHẠC ==========
async function playSong(guildId, channel, startTime = 0) {
  const queue = getQueue(guildId);
  // Lưu channel vào queue, dùng fallback nếu channel bị null
  if (channel) queue.textChannel = channel;
  else channel = queue.textChannel;
  const song = queue.songs[queue.current];
  if (!song) {
    channel?.send("📭 Hàng đợi trống!").catch(() => {});
    destroyQueue(guildId, true);
    return;
  }

  try {
    const { stream, inputType } = await createYTDLPStream(song.url, startTime, queue);
    const resource = createAudioResource(stream, { inputType });

    queue.player.play(resource);
    queue.paused = false;
    queue.seekPosition = startTime;
    queue.playStartedAt = Date.now();

    // Prefetch URL bài tiếp theo (chạy nền, không chờ)
    prefetchNextSong(guildId);

    // Cập nhật embed
    const embed = createNowPlayingEmbed(queue);
    const buttons = createControlButtons(queue);

    try {
      if (queue.nowPlayingMsg) {
        await queue.nowPlayingMsg.edit({ embeds: [embed], components: buttons });
      } else {
        queue.nowPlayingMsg = await channel.send({ embeds: [embed], components: buttons });
      }
    } catch {
      queue.nowPlayingMsg = await channel.send({ embeds: [embed], components: buttons });
    }
  } catch (err) {
    console.error("Lỗi phát nhạc:", err?.message);
    // Xóa cache URL lỗi
    directUrlCache.delete(song.url);
    channel?.send(`❌ Không thể phát: **${song.title}**. Bỏ qua...`).catch(() => {});
    queue.current++;
    if (queue.current >= queue.songs.length) {
      if (queue.loop === "queue") {
        queue.current = 0;
      } else if (queue.autoplay) {
        // Thử tìm bài autoplay thay vì dừng hẳn
        try {
          const next = await findAutoplayNext(queue);
          if (next) {
            queue.songs.push(next);
            playSong(guildId, channel);
            return;
          }
        } catch {}
        resetIdleTimer(guildId, channel);
        channel?.send("📻 Không tìm thấy bài tự động phát phù hợp.").catch(() => {});
        return;
      } else {
        resetIdleTimer(guildId, channel);
        return;
      }
    }
    playSong(guildId, channel);
  }
}

async function updateNowPlaying(queue) {
  if (!queue.nowPlayingMsg) return;
  try {
    const embed = createNowPlayingEmbed(queue);
    const buttons = createControlButtons(queue);
    if (embed) await queue.nowPlayingMsg.edit({ embeds: [embed], components: buttons });
  } catch {}
}

// ========== RESET AUTO LEAVE ==========
function resetIdleTimer(guildId, channel) {
  const queue = queues.get(guildId);
  if (!queue) return;
  clearTimeout(queue.idleTimer);
  queue.idleTimer = setTimeout(() => {
    destroyQueue(guildId, true);
  }, 5 * 60 * 1000);
}

// ========== MODULE EXPORT ==========
module.exports = {
  isMusicPlaying(guildId) {
    const q = queues.get(guildId);
    return !!(q && q.player && q.songs.length > 0);
  },

  config: {
    name: "music",
    title: "Phát nhạc YouTube",
    description: "Phát nhạc từ YouTube với đầy đủ điều khiển",
    usage: "kmusic <link/tên bài> | kmusic leave | kmusic queue | kmusic remove <số>",
    aliases: ["m", "play", "p"],
    hasPermission: 0,
  },

  run: async ({ client, message, args }) => {
    if (!args[0]) {
      const embed = new EmbedBuilder()
        .setColor(0xff0000)
        .setTitle("🎵 Hướng dẫn sử dụng Music Bot")
        .setDescription(
          "**Lệnh cơ bản:**\n" +
          "`kmusic <link YT / tên bài>` — Phát nhạc\n" +
          "`kmusic queue` — Xem hàng đợi\n" +
          "`kmusic remove <số>` — Xóa bài khỏi hàng đợi\n" +
          "`kmusic clear` — Xóa toàn bộ hàng đợi\n" +
          "`kmusic leave` — Bot rời kênh\n" +
          "`kmusic nowplaying` — Hiện lại bảng điều khiển\n\n" +
          "**Phím tắt:** `kp`, `km`\n\n" +
          "**Nút bấm trên bảng điều khiển:**\n" +
          "⏮️ Bài trước | ⏸️ Dừng/Tiếp | ⏭️ Bài tiếp\n" +
          "⏪ Tua lùi 10s | ⏩ Tua tới 10s" +
          "⏹️ Dừng hẳn | 🔄 Lặp | 🔀 Trộn \n" +
          "📻 Tự động phát | 📋 Hàng đợi\n" +
          "❓ Hướng dẫn sử dụng"
        );
      return message.reply({ embeds: [embed] });
    }

    // ----- LEAVE -----
    if (args[0].toLowerCase() === "leave" || args[0].toLowerCase() === "disconnect") {
      destroyQueue(message.guild.id);
      return message.reply("👋 Bot đã rời kênh thoại!");
    }

    // ----- QUEUE -----
    if (args[0].toLowerCase() === "queue" || args[0].toLowerCase() === "q") {
      const queue = queues.get(message.guild.id);
      if (!queue || queue.songs.length === 0) return message.reply("📭 Hàng đợi trống!");

      const pages = [];
      const songsPerPage = 10;
      for (let i = 0; i < queue.songs.length; i += songsPerPage) {
        const slice = queue.songs.slice(i, i + songsPerPage);
        const desc = slice.map((s, idx) => {
          const num = i + idx + 1;
          const playing = i + idx === queue.current ? "▶️ " : "";
          return `${playing}**${num}.** [${s.title}](${s.url}) — \`${formatDuration(s.duration)}\` — ${s.requester}`;
        }).join("\n");
        pages.push(desc);
      }

      const embed = new EmbedBuilder()
        .setColor(0xff0000)
        .setTitle(`📋 Hàng đợi — ${queue.songs.length} bài`)
        .setDescription(pages[0])
        .setFooter({ text: `Trang 1/${pages.length} | Lặp: ${queue.loop} | Tự động: ${queue.autoplay ? "Bật" : "Tắt"}` });

      return message.reply({ embeds: [embed] });
    }

    // ----- REMOVE -----
    if (args[0].toLowerCase() === "remove" || args[0].toLowerCase() === "rm") {
      const queue = queues.get(message.guild.id);
      if (!queue || queue.songs.length === 0) return message.reply("📭 Hàng đợi trống!");
      const idx = parseInt(args[1]) - 1;
      if (isNaN(idx) || idx < 0 || idx >= queue.songs.length) return message.reply("❌ Số thứ tự không hợp lệ!");
      if (idx === queue.current) return message.reply("❌ Không thể xóa bài đang phát! Dùng ⏭️ để bỏ qua.");
      const removed = queue.songs.splice(idx, 1)[0];
      if (idx < queue.current) queue.current--;
      return message.reply(`🗑️ Đã xóa: **${removed.title}**`);
    }

    // ----- CLEAR -----
    if (args[0].toLowerCase() === "clear") {
      const queue = queues.get(message.guild.id);
      if (!queue) return message.reply("📭 Hàng đợi trống!");
      const current = queue.songs[queue.current];
      queue.songs = current ? [current] : [];
      queue.current = 0;
      return message.reply("🗑️ Đã xóa toàn bộ hàng đợi (giữ bài đang phát)!");
    }

    // ----- NOW PLAYING -----
    if (args[0].toLowerCase() === "nowplaying" || args[0].toLowerCase() === "np") {
      const queue = queues.get(message.guild.id);
      if (!queue || !queue.songs[queue.current]) return message.reply("📭 Không có bài nào đang phát!");
      const embed = createNowPlayingEmbed(queue);
      const buttons = createControlButtons(queue);
      queue.nowPlayingMsg = await message.channel.send({ embeds: [embed], components: buttons });
      return;
    }

    // ----- PHÁT NHẠC -----
    const voiceChannel = message.member.voice.channel;
    if (!voiceChannel) return message.reply("⚠️ Bạn cần vào kênh thoại trước!");

    const searchQuery = args.join(" ");
    const loadingMsg = await message.reply("🔍 Đang tìm kiếm...");

    try {
      let songs = [];

      // Kiểm tra playlist
      if (searchQuery.includes("list=")) {
        try {
          const videos = await getPlaylistInfo(searchQuery);
          songs = videos.map((v) => ({ ...v, requester: message.author.username }));
          if (songs.length === 0) throw new Error("Playlist trống");
        } catch (e) {
          console.error("Playlist error:", e?.message);
          await loadingMsg.edit("❌ Không thể tải playlist!");
          return;
        }
      }
      // Link YouTube trực tiếp
      else if (isYouTubeURL(searchQuery)) {
        try {
          const info = await getVideoInfo(searchQuery);
          songs.push({ ...info, requester: message.author.username });
        } catch (e) {
          console.error("Video info error:", e?.message);
          await loadingMsg.edit("❌ Không thể lấy thông tin video!");
          return;
        }
      }
      // Tìm kiếm bằng youtube-sr
      else {
        try {
          const info = await searchVideoInfo(searchQuery);
          if (!info) {
            await loadingMsg.edit("❌ Không tìm thấy kết quả!");
            return;
          }
          songs.push({ ...info, requester: message.author.username });
        } catch (e) {
          console.error("Search error:", e?.message);
          await loadingMsg.edit("❌ Lỗi tìm kiếm!");
          return;
        }
      }

      // Thêm vào hàng đợi
      const queue = getQueue(message.guild.id);
      const wasEmpty = queue.songs.length === 0;
      queue.songs.push(...songs);

      // Prefetch stream URL để giảm thời gian chờ khi bắt đầu phát
      if (songs[0]?.url) {
        getCachedDirectURL(songs[0].url).catch(() => {});
      }

      // Kết nối voice nếu chưa
      if (!queue.connection || queue.connection.state.status === VoiceConnectionStatus.Destroyed || queue.connection.state.status === VoiceConnectionStatus.Disconnected) {
        try {
          queue.connection = joinVoiceChannel({
            channelId: voiceChannel.id,
            guildId: message.guild.id,
            adapterCreator: message.guild.voiceAdapterCreator,
            selfDeaf: false,
          });

          queue.connection.on(VoiceConnectionStatus.Disconnected, async () => {
            try {
              await Promise.race([
                entersState(queue.connection, VoiceConnectionStatus.Signalling, 5_000),
                entersState(queue.connection, VoiceConnectionStatus.Connecting, 5_000),
              ]);
            } catch {
              destroyQueue(message.guild.id);
            }
          });

          await entersState(queue.connection, VoiceConnectionStatus.Ready, 30_000);
        } catch (e) {
          console.error("Music voice error:", e?.message);
          destroyQueue(message.guild.id);
          await loadingMsg.edit("❌ Không thể kết nối kênh thoại!");
          return;
        }
      }

      // Tạo player nếu chưa có
      if (!queue.player) {
        queue.player = createAudioPlayer({
          behaviors: { noSubscriber: NoSubscriberBehavior.Play },
        });

        queue.connection.subscribe(queue.player);

        queue.player.on(AudioPlayerStatus.Idle, async () => {
          const q = queues.get(message.guild.id);
          if (!q) return;
          const ch = q.textChannel;

          // Xử lý loop
          if (q.loop === "song") {
            playSong(message.guild.id, ch);
            return;
          }

          q.current++;

          if (q.current >= q.songs.length) {
            if (q.loop === "queue") {
              q.current = 0;
              playSong(message.guild.id, ch);
            } else if (q.autoplay && q.songs.length > 0) {
              try {
                const next = await findAutoplayNext(q);
                if (next) {
                  q.songs.push(next);
                  playSong(message.guild.id, ch);
                } else {
                  resetIdleTimer(message.guild.id, ch);
                  ch?.send("📻 Không tìm thấy bài tự động phát phù hợp.").catch(() => {});
                }
              } catch {
                resetIdleTimer(message.guild.id, ch);
              }
            } else {
              resetIdleTimer(message.guild.id, ch);
              ch?.send("✅ Đã phát hết hàng đợi!").catch(() => {});
            }
          } else {
            playSong(message.guild.id, ch);
          }
        });

        queue.player.on("error", async (error) => {
          console.error("Music player error:", error?.message);
          const q = queues.get(message.guild.id);
          if (!q) return;
          const ch = q.textChannel;
          // Xóa cache URL lỗi
          const failedSong = q.songs[q.current];
          if (failedSong) directUrlCache.delete(failedSong.url);
          q.current++;
          if (q.current < q.songs.length) {
            playSong(message.guild.id, ch);
          } else if (q.autoplay) {
            try {
              const next = await findAutoplayNext(q);
              if (next) {
                q.songs.push(next);
                playSong(message.guild.id, ch);
                return;
              }
            } catch {}
            resetIdleTimer(message.guild.id, ch);
          } else {
            resetIdleTimer(message.guild.id, ch);
          }
        });
      }

      // Phát nhạc
      if (wasEmpty || queue.player.state.status === AudioPlayerStatus.Idle) {
        queue.current = queue.songs.length - songs.length;
        await loadingMsg.edit(`🎵 Đang phát: **${songs[0].title}**${songs.length > 1 ? ` (+${songs.length - 1} bài)` : ""}`);
        playSong(message.guild.id, message.channel);
      } else {
        if (songs.length === 1) {
          await loadingMsg.edit(`✅ Đã thêm vào hàng đợi: **${songs[0].title}** (vị trí #${queue.songs.length})`);
        } else {
          await loadingMsg.edit(`✅ Đã thêm **${songs.length}** bài từ playlist vào hàng đợi!`);
        }
      }
    } catch (err) {
      console.error("Music error:", err);
      await loadingMsg.edit("❌ Có lỗi xảy ra! Vui lòng thử lại.").catch(() => {});
    }
  },

  // ========== XỬ LÝ BUTTON INTERACTIONS ==========
  handleInteraction: async (interaction) => {
    const action = interaction.customId.replace("music_", "");

    // Help không cần kiểm tra gì
    if (action === "help") {
      const helpEmbed = new EmbedBuilder()
        .setColor(0xff0000)
        .setTitle("❓ Hướng dẫn sử dụng Music Bot")
        .setDescription(
          "**Lệnh cơ bản:**\n" +
          "`kmusic <link YT / tên bài>` — Phát nhạc\n" +
          "`kmusic queue` — Xem hàng đợi\n" +
          "`kmusic remove <số>` — Xóa bài khỏi hàng đợi\n" +
          "`kmusic clear` — Xóa toàn bộ hàng đợi\n" +
          "`kmusic leave` — Bot rời kênh\n" +
          "`kmusic nowplaying` — Hiện lại bảng điều khiển\n\n" +
          "**Phím tắt:** `kp`, `km`, `kplay`\n\n" +
          "**Nút bấm trên bảng điều khiển:**\n" +
          "⏮️ Bài trước | ⏪ Tua lùi 10s | ⏸️ Dừng/Tiếp | ⏩ Tua tới 10s | ⏭️ Bài tiếp\n" +
          "⏹️ Dừng hẳn | 🔄 Lặp | 🔀 Trộn hàng đợi\n" +
          "📻 Tự động phát bài liên quan | 📋 Xem hàng đợi\n" +
          "❓ Hiện hướng dẫn này"
        );
      return interaction.reply({ embeds: [helpEmbed], ephemeral: true });
    }

    const guildId = interaction.guild.id;
    const queue = queues.get(guildId);

    if (!queue || queue.songs.length === 0) {
      return interaction.reply({ content: "📭 Không có nhạc đang phát!", ephemeral: true });
    }

    const member = interaction.guild.members.cache.get(interaction.user.id);
    if (!member?.voice?.channel) {
      return interaction.reply({ content: "⚠️ Bạn cần vào kênh thoại!", ephemeral: true });
    }

    switch (action) {
      case "pause": {
        if (queue.paused) {
          queue.player.unpause();
          queue.paused = false;
          queue.playStartedAt = Date.now();
        } else {
          queue.player.pause();
          queue.paused = true;
          const elapsed = queue.playStartedAt ? (Date.now() - queue.playStartedAt) / 1000 : 0;
          queue.seekPosition += elapsed;
          queue.playStartedAt = null;
        }
        await updateNowPlaying(queue);
        await interaction.deferUpdate();
        break;
      }

      case "next": {
        await interaction.deferUpdate();
        queue.current++;
        if (queue.current >= queue.songs.length) {
          if (queue.loop === "queue") {
            queue.current = 0;
          } else {
            try {
              const next = await findAutoplayNext(queue);
              if (next) {
                queue.songs.push(next);
                killActiveProcs(queue);
                queue.player.stop();
                playSong(guildId, interaction.channel);
                break;
              }
            } catch {}
            queue.current = queue.songs.length - 1;
            interaction.followUp({ content: "📭 Đã hết hàng đợi và không tìm được bài mới!", ephemeral: true }).catch(() => {});
            break;
          }
        }
        killActiveProcs(queue);
        queue.player.stop();
        playSong(guildId, interaction.channel);
        break;
      }

      case "prev": {
        await interaction.deferUpdate();
        queue.current = Math.max(0, queue.current - 1);
        killActiveProcs(queue);
        queue.player.stop();
        playSong(guildId, interaction.channel);
        break;
      }

      case "stop": {
        destroyQueue(guildId);
        await interaction.update({ content: "⏹️ Đã dừng phát nhạc!", embeds: [], components: [] });
        break;
      }

      case "loop": {
        if (queue.loop === "off") queue.loop = "song";
        else if (queue.loop === "song") queue.loop = "queue";
        else queue.loop = "off";
        await updateNowPlaying(queue);
        await interaction.deferUpdate();
        break;
      }

      case "shuffle": {
        const current = queue.songs[queue.current];
        const before = queue.songs.slice(0, queue.current);
        const after = queue.songs.slice(queue.current + 1);
        // Fisher-Yates shuffle
        for (let i = after.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [after[i], after[j]] = [after[j], after[i]];
        }
        queue.songs = [...before, current, ...after];
        await interaction.reply({ content: "🔀 Đã trộn hàng đợi!", ephemeral: true });
        await updateNowPlaying(queue);
        break;
      }

      case "autoplay": {
        queue.autoplay = !queue.autoplay;
        await updateNowPlaying(queue);
        await interaction.reply({ content: queue.autoplay ? "📻 Tự động phát: **Bật**" : "📻 Tự động phát: **Tắt**", ephemeral: true });
        break;
      }

      case "queue": {
        if (queue.songs.length === 0) {
          return interaction.reply({ content: "📭 Hàng đợi trống!", ephemeral: true });
        }
        const list = queue.songs.map((s, i) => {
          const playing = i === queue.current ? "▶️ " : "";
          return `${playing}**${i + 1}.** ${s.title} — \`${formatDuration(s.duration)}\``;
        }).slice(0, 15).join("\n");

        const embed = new EmbedBuilder()
          .setColor(0xff0000)
          .setTitle(`📋 Hàng đợi — ${queue.songs.length} bài`)
          .setDescription(list + `\n ` + (queue.songs.length > 15 ? `\n... và ${queue.songs.length - 15} bài khác` : ""))
          .setFooter({ text: `Lặp: ${queue.loop} | Tự động: ${queue.autoplay ? "Bật" : "Tắt"}` });

        await interaction.reply({ embeds: [embed], ephemeral: true });
        break;
      }

      case "back10":
      case "fwd10": {
        const elapsed = queue.playStartedAt ? (Date.now() - queue.playStartedAt) / 1000 : 0;
        const currentPos = queue.seekPosition + elapsed;
        const delta = action === "back10" ? -10 : 10;
        const targetPos = Math.max(0, currentPos + delta);
        const songDur = queue.songs[queue.current]?.duration;

        if (songDur && targetPos >= songDur) {
          queue.player.stop();
          await interaction.deferUpdate();
          break;
        }

        // Cập nhật position ngay để bấm liên tục vẫn tính đúng
        queue.seekPosition = targetPos;
        queue.playStartedAt = Date.now();

        // Debounce: hủy seek trước đó, chờ 600ms rồi mới thực sự seek
        clearTimeout(queue.seekDebounce);
        queue.seekDebounce = setTimeout(() => {
          playSong(guildId, interaction.channel, queue.seekPosition);
        }, 600);

        await interaction.deferUpdate();
        break;
      }

      default:
        await interaction.deferUpdate();
    }
  },
};
