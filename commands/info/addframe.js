const pool = require("../../db");

module.exports.config = {
  name: "addf",
  title: "Thêm khung avatar mới",
  description: "👑 Thêm khung vào shop",
  usages: "addf <tên> <giá> (kèm ảnh)",
  hasPermission: 1,
  coolDowns: 5,
};

module.exports.run = async ({ message, args }) => {
  if (!message.member.permissions.has("Administrator")) return message.reply("<a:X_:1434079206513447004> Bạn không có quyền dùng lệnh này.");

  const [name, price] = args;
  if (!name || !price) return message.reply("⚠️ Cú pháp: `!addframe <tên> <giá>` (kèm ảnh PNG/JPG)");

  const priceNum = parseInt(price);
  if (isNaN(priceNum) || priceNum <= 0) return message.reply("⚠️ Giá phải là số hợp lệ.");

  const attachment = message.attachments.first();
  if (!attachment) return message.reply("<a:X_:1434079206513447004> Bạn phải đính kèm 1 ảnh PNG hoặc JPG.");

  // ==== Tải ảnh từ Discord ====
  const response = await fetch(attachment.url);
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  // ==== Kiểm tra quyền emoji ====
  if (!message.guild.members.me.permissions.has("ManageEmojisAndStickers")) {
    return message.reply("⚠️ Bot chưa có quyền **Manage Emojis and Stickers**.");
  }

  try {
    const emojiName = name.toLowerCase().replace(/\s+/g, "_");
    const emoji = await message.guild.emojis.create({ attachment: buffer, name: emojiName });

    const emojiTag = `<:${emoji.name}:${emoji.id}>`;
    console.log(`<a:emojidolucas:1365195750388273179> Emoji created: ${emojiTag}`);

    // ==== Lưu vào DB ====
    await pool.query("INSERT INTO frames (name, price, image, emoji) VALUES (?, ?, ?, ?)", [name, priceNum, buffer, emojiTag]);

    await message.reply({
      content: `<a:emojidolucas:1365195750388273179> Đã thêm khung **${name}**!\n💰 Giá: **${priceNum.toLocaleString()} kcoin**\nEmoji: ${emojiTag}`,
      files: [attachment.url],
    });
  } catch (err) {
    console.error("<a:X_:1434079206513447004> Lỗi tạo emoji:", err);
    if (err.message.includes("Maximum number of emojis reached")) return message.reply("⚠️ Server đã đạt giới hạn emoji, không thể thêm mới.");
    message.reply("<a:X_:1434079206513447004> Không thể tạo emoji. Kiểm tra quyền hoặc dung lượng ảnh (<= 256KB).");
  }
};
