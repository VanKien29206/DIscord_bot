const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");

// Lưu trữ trạng thái phân trang
const helpPages = new Map();

module.exports.config = {
  name: "help",
  title: "Danh sách lệnh",
  version: "1.0.3",
  hasPermission: 0,
  credits: "Your Name",
  description: "Xem danh sách tất cả các lệnh của bot",
  commandCategory: "Utility",
  usages: "khelp",
  coolDowns: 5,
};

module.exports.run = async function ({ client, message }) {
  const { channel } = message;

  // Lấy danh sách lệnh
  const commands = Array.from(client.commands.values())
    .filter((cmd) => {
      return cmd.config && cmd.config.hasPermission === 0 && !["help", "helpadmin"].includes(cmd.config.title);
    })
    .sort((a, b) => a.config.name.localeCompare(b.config.name));

  if (commands.length === 0) {
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#FFFF00").setDescription("🔔 Hiện tại không có lệnh nào khả dụng!")],
    });
  }

  // Phân trang
  const itemsPerPage = 8;
  const totalPages = Math.ceil(commands.length / itemsPerPage);
  let currentPage = 1;

  const generateEmbed = (page) => {
    const start = (page - 1) * itemsPerPage;
    const end = start + itemsPerPage;
    const commandsToShow = commands.slice(start, end);

    const embed = new EmbedBuilder()
      .setTitle("📚 Danh Sách Lệnh")
      .setColor("#00FF00")
      .setDescription("Danh sách tất cả các lệnh của bot (trừ lệnh admin):")
      .setFooter({ text: `Trang ${page}/${totalPages} | Tổng lệnh: ${commands.length}` })
      .setTimestamp();
    const commandDescriptions = commandsToShow.map((cmd, index) => {
      const description = cmd.config.description || "Không có mô tả";
      const usages = cmd.config.usages || cmd.config.title;
      const formattedUsages = `${usages}`;
      return `**${start + index + 1}. ${cmd.config.title}** - ${description}\nCách dùng: \`${formattedUsages}\``;
    });

    embed.setDescription(embed.description + "\n" + commandDescriptions.join("\n"));
    return embed;
  };

  const generateButtons = (page, messageId) => {
    const row = new ActionRowBuilder();

    const prevButton = new ButtonBuilder()
      .setCustomId(`prev_help_${messageId}`)
      .setLabel("◀")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page === 1);

    const nextButton = new ButtonBuilder()
      .setCustomId(`next_help_${messageId}`)
      .setLabel("▶")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page === totalPages);

    row.addComponents(prevButton, nextButton);
    return [row];
  };
  const embed = generateEmbed(currentPage);
  const helpMessage = await channel.send({
    embeds: [embed],
  });
  await helpMessage.edit({
    embeds: [embed],
    components: generateButtons(currentPage, helpMessage.id),
  });
  helpPages.set(helpMessage.id, { currentPage, message: helpMessage, totalPages });
};

module.exports.handleInteraction = async function (interaction) {
  const { channel } = interaction;
  if (interaction.customId.startsWith("prev_help_") || interaction.customId.startsWith("next_help_")) {
    const messageId = interaction.message.id;

    if (!helpPages.has(messageId)) {
      return interaction.reply({
        content: "<a:X_:1434079206513447004> Tin nhắn danh sách lệnh không còn tồn tại! Dùng `khelp` để mở lại.",
        ephemeral: true,
      });
    }

    let { currentPage, message, totalPages } = helpPages.get(messageId);

    if (interaction.customId.startsWith("prev_help_")) {
      currentPage--;
    } else {
      currentPage++;
    }
    const commands = Array.from(interaction.client.commands.values())
      .filter((cmd) => {
        return cmd.config && cmd.config.hasPermission === 0 && !["help", "helpadmin"].includes(cmd.config.title);
      })
      .sort((a, b) => a.config.name.localeCompare(b.config.name));

    const itemsPerPage = 8;
    const generateEmbed = (page) => {
      const start = (page - 1) * itemsPerPage;
      const end = start + itemsPerPage;
      const commandsToShow = commands.slice(start, end);

      const embed = new EmbedBuilder()
        .setTitle("📚 Danh Sách Lệnh")
        .setColor("#00FF00")
        .setDescription("Danh sách tất cả các lệnh của bot (trừ lệnh admin):")
        .setFooter({ text: `Trang ${page}/${totalPages} | Tổng lệnh: ${commands.length}` })
        .setTimestamp();

      const commandDescriptions = commandsToShow.map((cmd, index) => {
        const description = cmd.config.description || "Không có mô tả";
        const usages = cmd.config.usages || cmd.config.title;
        const formattedUsages = `k${usages}`;
        return `**${start + index + 1}. k${cmd.config.title}** - ${description}\nCách dùng: \`${formattedUsages}\``;
      });

      embed.setDescription(embed.description + "\n" + commandDescriptions.join("\n"));
      return embed;
    };

    const generateButtons = (page, messageId) => {
      const row = new ActionRowBuilder();

      const prevButton = new ButtonBuilder()
        .setCustomId(`prev_help_${messageId}`)
        .setLabel("◀")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 1);

      const nextButton = new ButtonBuilder()
        .setCustomId(`next_help_${messageId}`)
        .setLabel("▶")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === totalPages);

      row.addComponents(prevButton, nextButton);
      return [row];
    };

    try {
      const embed = generateEmbed(currentPage);
      const components = generateButtons(currentPage, messageId);

      await message.edit({ embeds: [embed], components });
      helpPages.set(messageId, { currentPage, message, totalPages });

      return interaction.deferUpdate();
    } catch (error) {
      console.error("Lỗi khi cập nhật embed/components:", error);
      return interaction.reply({
        content: "<a:X_:1434079206513447004> Có lỗi xảy ra khi xử lý tương tác! Liên hệ admin để kiểm tra.",
        ephemeral: true,
      });
    }
  }
};
