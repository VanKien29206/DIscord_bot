const { EmbedBuilder, AttachmentBuilder } = require("discord.js");
const { createCanvas, loadImage } = require("canvas");
const pool = require("../../db");

module.exports.config = {
  name: "info",
  title: "Thông tin cá nhân",
  description: "Xem thông tin cá nhân hoặc của người được tag.",
  usages: "kinfo [@user]",
  hasPermission: 0,
  coolDowns: 5,
};

module.exports.run = async ({ message }) => {
  // ===== XÁC ĐỊNH NGƯỜI DÙNG =====
  const targetUser = message.mentions.users.first() || message.author;
  const targetMember = message.guild.members.cache.get(targetUser.id);
  const userId = targetUser.id;

  // ===== LẤY DỮ LIỆU TỪ DB =====
  const [userRows] = await pool.query("SELECT * FROM users WHERE user_id = ?", [userId]);
  const userData = userRows[0] || { money: 0 };

  // ===== ICONS =====
  const icons = {
    money: "<a:rain44:1365195716028530718>",
    calendar: "<a:Money:1365195750388273179>",
    join: "<a:Arrow:1365200030457401404>",
  };

  // ===== LẤY AVATAR & KHUNG (nếu có) =====
  const avatarURL = targetUser.displayAvatarURL({ extension: "png", size: 256 });
  const avatar = await loadImage(avatarURL);

  const [[frameData]] = await pool.query(
    `SELECT f.image 
     FROM user_frames uf
     JOIN frames f ON uf.frame_id = f.id
     WHERE uf.user_id = ? AND uf.equipped = TRUE`,
    [userId],
  );

  let frame = null;
  if (frameData && frameData.image) {
    const base64 = `data:image/png;base64,${frameData.image.toString("base64")}`;
    frame = await loadImage(base64);
  }

  // ===== GHÉP AVATAR + KHUNG =====
  const canvas = createCanvas(128, 128);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (frame) {
    // Có khung → vẽ avatar tròn
    const center = 64;
    const radius = 40;

    ctx.save();
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2, true);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(avatar, center - radius, center - radius, radius * 2, radius * 2);
    ctx.restore();

    ctx.drawImage(frame, center - 58, center - 58, 116, 116);
  } else {
    ctx.drawImage(avatar, 0, 0, 128, 128);
  }

  const overlayAttachment = new AttachmentBuilder(canvas.toBuffer(), { name: "profile.png" });

  function timeAgo(timestamp) {
    if (!timestamp) return "Không xác định";
    const diff = Date.now() - timestamp;
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    return `${days} ngày`;
  }

  const createdAgo = timeAgo(targetUser.createdTimestamp);
  const joinedAgo = targetMember ? timeAgo(targetMember.joinedTimestamp) : "Chưa xác định";

  const embed = new EmbedBuilder()
    .setAuthor({
      name: `Hồ sơ của ${targetUser.username}`,
      iconURL: targetUser.displayAvatarURL({ dynamic: true }),
    })
    .setColor("#00F8FF")
    .setDescription(
      `
        🧩 **Tag:** ${targetUser.tag}
        ${icons.money} **Tiền:** ${userData.money.toLocaleString()} kcoin
        ${icons.calendar} **Tạo tài khoản:** ${createdAgo}
        ${icons.join} **Tham gia server:** ${joinedAgo}
      `,
    )
    .setThumbnail("attachment://profile.png")
    .setFooter({
      text: "\u200b",
      iconURL: "https://cdn.discordapp.com/emojis/1365203019876543210.gif?size=44&quality=lossless",
    })
    .setTimestamp();

  await message.channel.send({ embeds: [embed], files: [overlayAttachment] });
};
