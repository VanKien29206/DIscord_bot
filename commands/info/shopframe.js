const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require("discord.js");
const pool = require("../../db");

module.exports.config = {
  name: "shopf",
  title: "Cửa hàng khung avatar",
  description: "<a:__:1434081657828409384> Xem và mua khung avatar.",
  usages: "kshopf",
  hasPermission: 0,
  coolDowns: 5,
};

module.exports.run = async ({ message }) => {
  const userId = message.author.id;
  const [frames] = await pool.query("SELECT id, name, price, image, emoji FROM frames");
  if (frames.length === 0) return message.reply("Hiện chưa có khung nào trong shop.");

  const menu = new StringSelectMenuBuilder()
    .setCustomId("shop_frame_menu")
    .setPlaceholder("Chọn khung muốn mua")
    .addOptions(
      frames.map((f) => ({
        label: f.name,
        description: `Giá: ${f.price.toLocaleString()} kcoin`,
        value: f.id.toString(),
        emoji: f.emoji,
      })),
    );

  const row = new ActionRowBuilder().addComponents(menu);
  const embed = new EmbedBuilder().setTitle("<a:__:1434081657828409384> CỬA HÀNG KHUNG AVATAR <a:__:1434081657828409384>").setColor("#FFD700").setDescription("Chọn khung bạn muốn mua bằng menu bên dưới.");

  const shopMsg = await message.channel.send({ embeds: [embed], components: [row] });

  const collector = shopMsg.createMessageComponentCollector({ time: 60000 });

  collector.on("collect", async (interaction) => {
    if (interaction.user.id !== userId) {
      return interaction.reply({
        content: "<a:X_:1434079206513447004> Chỉ người gọi lệnh mới có thể sử dụng menu này!",
        ephemeral: true,
      });
    }

    try {
      await interaction.deferReply({ ephemeral: true });

      const frameId = parseInt(interaction.values[0]);
      const [[frame]] = await pool.query("SELECT * FROM frames WHERE id = ?", [frameId]);
      if (!frame) return interaction.editReply("<a:X_:1434079206513447004> Không tìm thấy khung này!");

      const [[user]] = await pool.query("SELECT * FROM users WHERE user_id = ?", [interaction.user.id]);
      if (!user) return interaction.editReply("<a:X_:1434079206513447004> Bạn chưa có tài khoản trong hệ thống.");

      if (user.money < frame.price) return interaction.editReply("<a:sad:1365195709388951603> Bạn không đủ tiền để mua khung này.");

      const [[owned]] = await pool.query("SELECT * FROM user_frames WHERE user_id = ? AND frame_id = ?", [interaction.user.id, frameId]);
      if (owned) return interaction.editReply("<a:emojidolucas:1365195750388273179> Bạn đã sở hữu khung này rồi!");

      const confirmRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("confirm_buy").setLabel("Mua").setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId("cancel_buy").setLabel("Hủy").setStyle(ButtonStyle.Danger));

      const confirmEmbed = new EmbedBuilder().setColor("#00C8FF").setTitle(`${frame.emoji} Xác nhận mua khung`).setDescription(`Bạn có chắc muốn mua khung **${frame.name}** với giá **${frame.price.toLocaleString()} kcoin** không?`).setImage("attachment://frame.png");

      const attachment = new AttachmentBuilder(frame.image, { name: "frame.png" });

      const confirmMessage = await interaction.editReply({
        embeds: [confirmEmbed],
        files: [attachment],
        components: [confirmRow],
        fetchReply: true,
      });

      const btn = await confirmMessage
        .awaitMessageComponent({
          filter: (i) => i.user.id === userId && ["confirm_buy", "cancel_buy"].includes(i.customId),
          time: 15000,
        })
        .catch(() => null);

      if (!btn) return interaction.editReply({ content: "Hết thời gian xác nhận!", components: [] });

      if (btn.customId === "confirm_buy") {
        await btn.deferReply({ ephemeral: true });

        await pool.query("UPDATE users SET money = money - ? WHERE user_id = ?", [frame.price, userId]);
        await pool.query("INSERT INTO user_frames (user_id, frame_id, equipped) VALUES (?, ?, FALSE)", [userId, frameId]);

        const doneEmbed = new EmbedBuilder().setTitle(`<a:emojidolucas:1365195750388273179> Đã mua khung **${frame.name}**!`).setDescription(`<a:rain44:1365195716028530718> Giá: **${frame.price.toLocaleString()} kcoin**`).setColor("#00FF9C").setImage("attachment://frame.png");

        await btn.editReply({ embeds: [doneEmbed], files: [attachment] });
      } else {
      }
    } catch (err) {
      console.error("Lỗi xử lý menu:", err);
      await interaction.followUp({ content: "<a:X_:1434079206513447004> Đã xảy ra lỗi, vui lòng thử lại.", ephemeral: true });
    }
  });

  collector.on("end", async () => {
    try {
      const disabledRow = new ActionRowBuilder().addComponents(menu.setDisabled(true));
      await shopMsg.edit({ components: [disabledRow] });
    } catch {}
  });
};
