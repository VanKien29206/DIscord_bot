const { EmbedBuilder } = require("discord.js");
const pool = require("../db");

module.exports.config = {
  name: "top",
  title: "Bảng xếp hạng kCoin",
  version: "1.0.1",
  hasPermission: 0,
  credits: "Your Name",
  description: "Xem top 10 người giàu nhất.",
  commandCategory: "Utility",
  usages: "top",
  coolDowns: 5,
};

module.exports.run = async function ({ client, message }) {
  const { channel } = message;

  try {
    // Lấy danh sách top 10 người có nhiều tiền nhất
    const [rows] = await pool.query("SELECT user_id, money FROM users WHERE money > 0 ORDER BY money DESC LIMIT 10");

    const embed = new EmbedBuilder()
      .setTitle("<:grandchampion43:1365195735225602132> Top 10 Người Giàu Nhất <:grandchampion43:1365195735225602132>")
      .setColor("#ffb8c6")
      .setDescription(rows.length > 0 ? rows.map((row, index) => `**${index + 1}. <@${row.user_id}>**: ${Number(row.money).toLocaleString()} kcoin <:kcoin:1364986184119353456>`).join("\n") : "Chưa có ai trong bảng xếp hạng!")
      .setTimestamp();

    await channel.send({ embeds: [embed] });
  } catch (error) {
    console.error("Lỗi trong lệnh top:", error);
    await channel.send({
      embeds: [new EmbedBuilder().setColor("#FF0000").setTitle("<a:X_:1434079206513447004> Lỗi").setDescription("Đã xảy ra lỗi khi xử lý lệnh! Liên hệ admin để kiểm tra.").setTimestamp()],
    });
  }
};
