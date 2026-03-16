const { EmbedBuilder } = require("discord.js");
const pool = require("../db");
const cron = require("node-cron");

cron.schedule(
  "0 17 * * *",
  async () => {
    try {
      await pool.query("TRUNCATE TABLE tx_history");
      console.log("Đã reset bảng xếp hạng tài xỉu lúc 00:00 (VN)");
    } catch (error) {
      console.error("Lỗi khi reset tx_history:", error);
    }
  },
  {
    timezone: "UTC",
  }
);

module.exports = {
  config: {
    name: "bet",
    title: "Bảng xếp hạng thắng/thua",
    description: "Xem bảng xếp hạng thắng/thua khi chơi tài xỉu (Reset mỗi ngày)",
    hasPermission: 0,
  },

  async run({ client, message }) {
    try {
      const [rows] = await pool.query("SELECT user_id, total_net FROM tx_history ORDER BY total_net DESC");

      if (rows.length === 0) {
        return message.reply("<a:X_:1434079206513447004> Chưa có dữ liệu bảng xếp hạng tài xỉu!");
      }

      // Create leaderboard embed
      const embed = new EmbedBuilder().setTitle("🏆 Bảng thống kê lịch sử nghiện cờ bạc 🏆").setDescription("Xem số tiền thắng/thua khi chơi tài xỉu.\n Toàn bộ sẽ được reset vào 00h hàng ngày.").setColor("#FFD700").setTimestamp();

      let leaderboard = "";
      for (let i = 0; i < rows.length; i++) {
        const { user_id, total_net } = rows[i];
        const rank = i + 1;
        const sign = total_net >= 0 ? "+" : "";
        leaderboard += `${rank}. <@${user_id}>: ${sign}${total_net.toLocaleString("vi-VN")} <:kcoin:1364986184119353456>\n`;
      }

      embed.addFields({
        name: "Danh Sách Người Chơi",
        value: leaderboard || "Không có dữ liệu",
      });

      await message.channel.send({ embeds: [embed] });
    } catch (error) {
      console.error("Lỗi trong lệnh bet:", error);
      return message.reply("<a:X_:1434079206513447004> Có lỗi xảy ra khi đọc dữ liệu bảng xếp hạng!");
    }
  },
};
