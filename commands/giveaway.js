const { EmbedBuilder, AttachmentBuilder } = require("discord.js");
const { createCanvas, loadImage } = require("canvas");
const pool = require("../db");

module.exports.config = {
  name: "ga",
  title: "Giveaway có khung avatar",
  version: "1.3.0",
  hasPermission: 0,
  credits: "vkien",
  description: "Tạo và quản lý giveaway (hiển thị avatar có khung cho cả người tổ chức và người thắng).",
  commandCategory: "Game",
  usages: "kga [thời gian (s/p/h/d/y)] [số người trúng] [phần thưởng]",
  coolDowns: 10,
};

const activeGiveawayTimers = new Map();

/* ====== HÀM PHỤ ====== */
function parseTime(input) {
  const unit = input.slice(-1).toLowerCase();
  const val = parseInt(input.slice(0, -1));
  return (
    {
      s: val * 1000,
      p: val * 60 * 1000,
      h: val * 60 * 60 * 1000,
      d: val * 24 * 60 * 60 * 1000,
      y: val * 365 * 24 * 60 * 60 * 1000,
    }[unit] || NaN
  );
}

function formatTimeVN(time) {
  return new Date(time).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/* ====== GHÉP AVATAR + KHUNG + GLOW ====== */
async function generateFramedAvatar(userId, avatarUrl, name = "avatar", isWinner = false) {
  try {
    const avatar = await loadImage(avatarUrl);
    const [[frameData]] = await pool.query(
      `SELECT f.image FROM user_frames uf
       JOIN frames f ON uf.frame_id = f.id
       WHERE uf.user_id = ? AND uf.equipped = TRUE`,
      [userId]
    );

    const canvas = createCanvas(256, 256);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, 256, 256);

    const center = 128;
    const radius = 90;

    // Glow effect (nếu là người thắng)
    if (isWinner) {
      const gradient = ctx.createRadialGradient(center, center, 60, center, center, 120);
      gradient.addColorStop(0, "rgba(255,255,255,0.2)");
      gradient.addColorStop(0.5, "rgba(255,200,0,0.4)");
      gradient.addColorStop(1, "rgba(255,0,150,0.2)");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(center, center, 120, 0, Math.PI * 2);
      ctx.fill();
    }

    // Avatar chính
    ctx.save();
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(avatar, center - radius, center - radius, radius * 2, radius * 2);
    ctx.restore();

    // Khung overlay
    if (frameData && frameData.image) {
      const frame = await loadImage(`data:image/png;base64,${frameData.image.toString("base64")}`);
      ctx.drawImage(frame, center - 125, center - 125, 250, 250);
    }

    return new AttachmentBuilder(canvas.toBuffer(), { name: `${name}.png` });
  } catch (err) {
    console.error("Lỗi ghép khung:", err);
    return null;
  }
}

/* ====== KẾT THÚC GIVEAWAY ====== */
async function endGiveaway(giveawayId, msg, channel, client) {
  if (activeGiveawayTimers.has(giveawayId)) {
    clearTimeout(activeGiveawayTimers.get(giveawayId));
    activeGiveawayTimers.delete(giveawayId);
  }

  try {
    const [rows] = await pool.query("SELECT * FROM giveaways WHERE id = ?", [giveawayId]);
    const g = rows[0];
    if (!g || g.ended) return;

    await pool.query("UPDATE giveaways SET ended = TRUE WHERE id = ?", [giveawayId]);
    const participants = JSON.parse(g.participants || "[]");
    const winners = participants.sort(() => 0.5 - Math.random()).slice(0, g.winner_count || 1);

    const creatorUser = await client.users.fetch(g.creator_id).catch(() => null);
    const creatorAvatar = creatorUser?.displayAvatarURL({ extension: "png", size: 256 });
    const creatorFrame = creatorAvatar ? await generateFramedAvatar(g.creator_id, creatorAvatar, "creator") : null;

    const endTimeStr = formatTimeVN(Date.now());

    // ----- Cập nhật embed gốc -----
    const endedEmbed = new EmbedBuilder()
      .setTitle(`<a:giveaway:1365199396815372390> ${g.reward} <a:Giveaway2:1365199409524248660>`)
      .setDescription(
        `
        <a:Arrow:1365200030457401404> **Người tổ chức:** <@${g.creator_id}>\n<a:Arrow:1365200030457401404> **Kết thúc:** ${endTimeStr}\n<a:Arrow:1365200030457401404> **Trạng thái:** Đã kết thúc
        `
      )
      .setColor("#00FF00")
      .setFooter({ text: "🎉 Giveaway đã kết thúc!" });

    if (creatorFrame) {
      endedEmbed.setThumbnail("attachment://creator.png");
      await msg.edit({ embeds: [endedEmbed] }).catch(() => {});
    } else {
      endedEmbed.setThumbnail(g.creator_avatar_url);
      await msg.edit({ embeds: [endedEmbed] }).catch(() => {});
    }

    // ----- Gửi kết quả -----
    if (channel) {
      if (winners.length > 0) {
        const winnerId = winners[0];
        const winnerUser = await client.users.fetch(winnerId).catch(() => null);
        const winnerAvatar = winnerUser?.displayAvatarURL({ extension: "png", size: 256 });
        const winnerFrame = winnerAvatar ? await generateFramedAvatar(winnerId, winnerAvatar, "winner", true) : null;

        const winnerMention = `<@${winnerId}>`;
        const endEmbed = new EmbedBuilder()
          .setColor("#00cc66")
          .setDescription(
            `
            🎉 **Chúc mừng ${winnerMention} bạn đã thắng giveaway!**\n<a:Arrow:1365200030457401404> **Người tổ chức:** <@${g.creator_id}>
            `
          )
          .setFooter({ text: "Liên hệ người tổ chức để nhận thưởng!" })
          .setTitle(`<a:giveaway:1365199396815372390> ${g.reward} <a:Giveaway2:1365199409524248660>`);

        let sendOptions = { embeds: [endEmbed] };

        if (winnerFrame) {
          endEmbed.setThumbnail("attachment://winner.png");
          sendOptions.files = [winnerFrame];
        }

        await channel.send(sendOptions).catch(() => {});
      } else {
        const endEmbed = new EmbedBuilder()
          .setTitle(`<a:giveaway:1365199396815372390> ${g.reward}`)
          .setDescription(
            `
            😢 Không có ai tham gia!\n<@${g.creator_id}> hãy tăng phần thưởng đi nào!
            `
          )
          .setColor("#999999");
        await channel.send({ embeds: [endEmbed] }).catch(() => {});
      }
    }
  } catch (err) {
    console.error("Lỗi endGiveaway:", err);
  }
}

/* ====== LOAD LẠI ====== */
async function loadActiveGiveaways(client) {
  try {
    const [rows] = await pool.query("SELECT * FROM giveaways WHERE ended = FALSE AND end_time > ?", [Date.now()]);
    for (const g of rows) {
      const ch = client.channels.cache.get(g.channel_id);
      if (!ch) continue;
      const msg = await ch.messages.fetch(g.message_id).catch(() => null);
      const remain = g.end_time - Date.now();
      const timer = setTimeout(() => endGiveaway(g.id, msg, ch, client), Math.max(remain, 1000));
      activeGiveawayTimers.set(g.id, timer);
    }
  } catch (err) {
    if (pool.isRetryableError && pool.isRetryableError(err)) {
      console.warn("⚠️ Bỏ qua loadActiveGiveaways vì MySQL tạm thời chưa sẵn sàng.");
    } else {
      console.error("Lỗi loadActiveGiveaways:", err);
    }
  }
}

/* ====== TẠO GIVEAWAY ====== */
module.exports.run = async ({ client, message, args }) => {
  const { channel, author } = message;
  const prefix = "k";

  if (!args[0]) return channel.send(`Sử dụng: ${prefix}ga [thời gian] [số người trúng] [phần thưởng]\nVD: ${prefix}ga 5p 2 Nitro`);

  const time = parseTime(args[0]);
  const count = parseInt(args[1]) || 1;
  const reward = args.slice(2).join(" ");
  if (isNaN(time) || time <= 0) return channel.send("⏳ Thời gian không hợp lệ!");
  if (count < 1 || count > 10) return channel.send("⚠️ Giới hạn người thắng là 1–10!");
  if (!reward) return channel.send("🎁 Hãy nhập phần thưởng!");

  const start = Date.now(),
    end = start + time;
  const id = Math.random().toString(36).slice(2, 12);
  const created = formatTimeVN(start);
  const endStr = formatTimeVN(end);

  const creatorFrame = await generateFramedAvatar(author.id, author.displayAvatarURL({ extension: "png", size: 256 }), "creator");

  const embed = new EmbedBuilder()
    .setTitle(`<a:giveaway:1365199396815372390> ${reward} <a:Giveaway2:1365199409524248660>`)
    .setDescription(
      `
      <a:Arrow:1365200030457401404> **Người tổ chức:** <@${author.id}>\n<a:Arrow:1365200030457401404> **Kết thúc:** ${endStr}\n<a:Arrow:1365200030457401404> **Trạng thái:** Đang diễn ra
      `
    )
    .setColor("#00ac00")
    .setFooter({ text: "🌟 Nhấn để tham gia giveaway!" });

  try {
    let msg;
    if (creatorFrame) {
      embed.setThumbnail("attachment://creator.png");
      msg = await channel.send({ embeds: [embed], files: [creatorFrame] });
    } else {
      embed.setThumbnail(author.displayAvatarURL({ dynamic: true }));
      msg = await channel.send({ embeds: [embed] });
    }
    await msg.react("🌟");
    await message.delete().catch(() => {});

    await pool.query(
      `INSERT INTO giveaways (id, channel_id, message_id, creator_id, creator_avatar_url, reward, start_time, end_time, participants, ended, created_at_local, winner_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, channel.id, msg.id, author.id, author.displayAvatarURL({ dynamic: true }), reward, start, end, JSON.stringify([]), false, created, count]
    );

    const timer = setTimeout(() => endGiveaway(id, msg, channel, client), time);
    activeGiveawayTimers.set(id, timer);
  } catch (err) {
    console.error("Lỗi tạo giveaway:", err);
    await channel.send("<a:X_:1434079206513447004> Có lỗi xảy ra khi tạo giveaway!");
  }
};

/* ====== XỬ LÝ REACTION ====== */
module.exports.handleReaction = async (reaction, user) => {
  if (user.bot || reaction.emoji.name !== "🌟") return;
  const msg = reaction.message;
  try {
    const [rows] = await pool.query("SELECT id, participants, ended FROM giveaways WHERE message_id = ? AND channel_id = ?", [msg.id, msg.channel.id]);
    const g = rows[0];
    if (!g || g.ended) return;

    let participants = JSON.parse(g.participants || "[]");
    if (!participants.includes(user.id)) {
      participants.push(user.id);
      await pool.query("UPDATE giveaways SET participants = ? WHERE id = ?", [JSON.stringify(participants), g.id]);
    }
  } catch (err) {
    console.error("Lỗi handleReaction:", err);
  }
};

module.exports.loadActiveGiveaways = loadActiveGiveaways;
