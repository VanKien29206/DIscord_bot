const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require("discord.js");
const pool = require("../../db");

module.exports.config = {
  name: "f",
  title: "Sử dụng khung avatar",
  description: "<a:NC_green_crown:1434081660902572164> Chọn và trang bị khung avatar.",
  usages: "kf",
  hasPermission: 0,
  coolDowns: 5,
};

module.exports.run = async ({ message }) => {
  const userId = message.author.id;

  const [rows] = await pool.query(
    `SELECT f.id, f.name, f.image, f.emoji
     FROM user_frames uf
     JOIN frames f ON uf.frame_id = f.id
     WHERE uf.user_id = ?`,
    [userId]
  );

  if (rows.length === 0) return message.reply("Bạn chưa sở hữu khung nào.");

  const menu = new StringSelectMenuBuilder()
    .setCustomId("use_frame_menu")
    .setPlaceholder("Chọn khung để sử dụng")
    .addOptions(
      rows.map((f) => ({
        label: f.name,
        value: f.id.toString(),
        emoji: f.emoji || "✨",
      }))
    );

  const row = new ActionRowBuilder().addComponents(menu);
  const embed = new EmbedBuilder().setTitle("<a:__:1434081657828409384> KHUNG CỦA BẠN <a:__:1434081657828409384>").setColor("#00B2FF").setDescription("Chọn khung bạn muốn hiển thị trong hồ sơ.");

  const msg = await message.channel.send({ embeds: [embed], components: [row] });

  const collector = msg.createMessageComponentCollector({ time: 60000 });

  collector.on("collect", async (interaction) => {
    if (interaction.user.id !== userId)
      return interaction.reply({
        content: "Chỉ người gọi lệnh mới có thể sử dụng menu này!",
        ephemeral: true,
      });

    try {
      await interaction.deferReply({ ephemeral: true });

      const frameId = parseInt(interaction.values[0]);
      const [[frame]] = await pool.query("SELECT * FROM frames WHERE id = ?", [frameId]);
      if (!frame) return interaction.editReply({ content: "<a:X_:1434079206513447004> Không tìm thấy khung!" });

      const confirmRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("confirm_use").setLabel("Dùng khung này").setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId("cancel_use").setLabel("Hủy").setStyle(ButtonStyle.Danger));

      const confirmEmbed = new EmbedBuilder().setColor("#00C8FF").setTitle(`${frame.emoji} Xác nhận trang bị khung`).setDescription(`Bạn có chắc muốn sử dụng khung **${frame.name}** làm khung chính không?`).setImage("attachment://frame.png");

      const attachment = new AttachmentBuilder(frame.image, { name: "frame.png" });

      const confirmMessage = await interaction.editReply({
        embeds: [confirmEmbed],
        files: [attachment],
        components: [confirmRow],
        fetchReply: true,
      });

      const btn = await confirmMessage
        .awaitMessageComponent({
          filter: (i) => i.user.id === userId && ["confirm_use", "cancel_use"].includes(i.customId),
          time: 15000,
        })
        .catch(() => null);

      if (!btn) return interaction.editReply({ content: "Hết thời gian xác nhận!", components: [] });

      if (btn.customId === "confirm_use") {
        await btn.deferReply({ ephemeral: true });

        await pool.query("UPDATE user_frames SET equipped = FALSE WHERE user_id = ?", [userId]);
        await pool.query("UPDATE user_frames SET equipped = TRUE WHERE user_id = ? AND frame_id = ?", [userId, frameId]);

        const doneEmbed = new EmbedBuilder().setTitle(`<a:emojidolucas:1365195750388273179> Đã chọn khung **${frame.name}** làm khung chính!`).setColor("#00FFB2").setImage("attachment://frame.png");

        await btn.editReply({ embeds: [doneEmbed], files: [attachment] });
      } else {
      }
    } catch (err) {
      console.error("Lỗi menu f:", err);
      try {
        await interaction.followUp({
          content: "<a:X_:1434079206513447004> Đã xảy ra lỗi, vui lòng thử lại.",
          ephemeral: true,
        });
      } catch {}
    }
  });

  collector.on("end", async () => {
    try {
      const disabledRow = new ActionRowBuilder().addComponents(menu.setDisabled(true));
      await msg.edit({ components: [disabledRow] });
    } catch {}
  });
};
