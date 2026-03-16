const { joinVoiceChannel, createAudioPlayer, createAudioResource, getVoiceConnection, NoSubscriberBehavior, VoiceConnectionStatus, entersState, AudioPlayerStatus } = require("@discordjs/voice");
const axios = require("axios");
const { writeFileSync, existsSync, unlinkSync } = require("fs");
const { join } = require("path");

module.exports = {
  config: {
    name: "v",
    title: "Đọc văn bản",
    description: "Bot đọc văn bản trong kênh thoại",
    usage: "kv [nội dung] | kv leave",
    aliases: ["kv [nội dung]"],
    hasPermission: 0,
  },

  run: async ({ client, message, args }) => {
    if (!args[0]) return message.reply("❌ Nhập nội dung hoặc `kv leave` để thoát!");

    const voiceChannel = message.member.voice.channel;
    if (!voiceChannel) return message.reply("⚠️ Bạn cần vào kênh thoại trước!");

    if (args[0].toLowerCase() === "leave") {
      const connection = getVoiceConnection(message.guild.id);
      if (connection) {
        connection.destroy();
        return message.reply("👋 Bot đã rời kênh thoại!");
      }
      return message.reply("❌ Bot không ở trong kênh thoại nào!");
    }

    // ----- XỬ LÝ NỘI DUNG -----
    let text = args.join(" ");
    const limit = 200;
    if (text.length > limit) {
      text = text.substring(0, limit);
      message.reply(`⚠️ Chỉ đọc ${limit} ký tự đầu tiên!`);
    }

    // ----- KẾT NỐI HOẶC KHỞI TẠO -----
    let connection = getVoiceConnection(message.guild.id);
    if (!connection || connection.state.status === VoiceConnectionStatus.Disconnected) {
      try {
        connection = joinVoiceChannel({
          channelId: voiceChannel.id,
          guildId: message.guild.id,
          adapterCreator: message.guild.voiceAdapterCreator,
          selfDeaf: false,
        });

        connection.on(VoiceConnectionStatus.Disconnected, async () => {
          try {
            await Promise.race([entersState(connection, VoiceConnectionStatus.Signalling, 5_000), entersState(connection, VoiceConnectionStatus.Connecting, 5_000)]);
          } catch {
            try {
              connection.destroy();
            } catch (e) {
              // Connection already destroyed
            }
          }
        });

        await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
      } catch (e) {
        console.error("Voice connection error:", e?.message);
        try { connection.destroy(); } catch (err) {}
        return message.reply("❌ Không thể tham gia kênh thoại!");
      }
    }

    try {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(text)}&tl=vi&client=tw-ob`;

      const response = await axios.get(url, {
        responseType: "arraybuffer",
        headers: { "User-Agent": "Mozilla/5.0" },
      });

      const outputPath = join(__dirname, `tts_${message.id}.mp3`);
      writeFileSync(outputPath, response.data);

      const player = createAudioPlayer({
        behaviors: { noSubscriber: NoSubscriberBehavior.Stop },
      });

      const resource = createAudioResource(outputPath);
      connection.subscribe(player);
      player.play(resource);

      let idleTimer;
      function resetAutoLeave() {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(
          () => {
            // Nếu music đang phát thì không rời kênh
            try {
              const musicModule = require("./music.js");
              if (musicModule.isMusicPlaying && musicModule.isMusicPlaying(message.guild.id)) return;
            } catch {}

            const conn = getVoiceConnection(message.guild.id);
            if (conn) {
              try {
                conn.destroy();
                message.channel.send("⏰ Không hoạt động 10 phút, bot đã tự rời kênh thoại!");
              } catch (e) {
                // Connection already destroyed
              }
            }
          },
          10 * 60 * 1000,
        );
      }
      player.on(AudioPlayerStatus.Playing, resetAutoLeave);
      player.on(AudioPlayerStatus.Idle, resetAutoLeave);
      player.on("error", resetAutoLeave);

      player.on(AudioPlayerStatus.Idle, () => {
        if (existsSync(outputPath)) unlinkSync(outputPath);
      });

      player.on("error", (error) => {
        console.error("Lỗi player:", error);
        if (existsSync(outputPath)) unlinkSync(outputPath);
        message.reply("⚠️ Có lỗi khi phát âm thanh, bot sẽ tự khởi tạo lại!");
        try {
          connection.destroy();
        } catch (e) {
          // Connection already destroyed
        }
      });

      message.reply("🎤 Bot đang đọc tin nhắn của bạn!");
    } catch (err) {
      console.error(err);
      message.reply("❌ Có lỗi xảy ra khi xử lý TTS!");
    }
  },
};
