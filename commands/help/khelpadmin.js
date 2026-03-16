const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");

// Lưu trạng thái phân trang
const helpAdminPages = new Map();

module.exports.config = {
  name: "helpad",
  title: "Danh sách lệnh Admin",
  version: "1.0.5",
  hasPermission: 1,
  credits: "vkien",
  description: "Xem danh sách các lệnh chỉ dành cho admin",
  commandCategory: "Admin",
  usages: "khelpad",
  coolDowns: 5,
};

module.exports.run = async function ({ client, message }) {
  const { channel, member } = message;

  // ===== KIỂM TRA QUYỀN ADMIN =====
  if (!member.permissions.has("Administrator")) {
    return channel.send("<a:X_:1434079206513447004> Bạn không có quyền sử dụng lệnh này!");
  }

  // ===== LỌC CÁC LỆNH ADMIN =====
  const commands = Array.from(client.commands.values())
    .filter((cmd) => cmd.config && cmd.config.hasPermission === 1)
    .sort((a, b) => a.config.name.localeCompare(b.config.name));

  if (commands.length === 0) {
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#FFFF00").setDescription("🔔 Hiện tại không có lệnh admin nào khả dụng!")],
    });
  }

  // ===== PHÂN TRANG =====
  const itemsPerPage = 8;
  const totalPages = Math.ceil(commands.length / itemsPerPage);
  let currentPage = 1;

  const generateEmbed = (page) => {
    const start = (page - 1) * itemsPerPage;
    const end = start + itemsPerPage;
    const commandsToShow = commands.slice(start, end);

    const embed = new EmbedBuilder()
      .setTitle("🛠️ Danh Sách Lệnh Admin")
      .setColor("#FF0000")
      .setDescription("Các lệnh chỉ dành cho quản trị viên:")
      .setFooter({
        text: `Trang ${page}/${totalPages} | Tổng lệnh: ${commands.length}`,
      })
      .setTimestamp();

    const commandDescriptions = commandsToShow.map((cmd, index) => {
      const description = cmd.config.description || "Không có mô tả";
      const usages = cmd.config.usages || `k${cmd.config.name}`;
      return `**${start + index + 1}. k${cmd.config.name}** - ${description}\nCách dùng: \`${usages}\``;
    });

    embed.setDescription(embed.data.description + "\n" + commandDescriptions.join("\n"));
    return embed;
  };

  const generateButtons = (page, messageId) => {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`prev_helpadmin_${messageId}`)
        .setLabel("◀")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 1),
      new ButtonBuilder()
        .setCustomId(`next_helpadmin_${messageId}`)
        .setLabel("▶")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === totalPages)
    );
    return [row];
  };

  const embed = generateEmbed(currentPage);
  const helpMessage = await channel.send({ embeds: [embed] });
  await helpMessage.edit({
    embeds: [embed],
    components: generateButtons(currentPage, helpMessage.id),
  });

  helpAdminPages.set(helpMessage.id, { currentPage, message: helpMessage, totalPages });
};

// ==================== XỬ LÝ PHÂN TRANG ====================
module.exports.handleInteraction = async function (interaction) {
  if (!interaction.customId.startsWith("prev_helpadmin_") && !interaction.customId.startsWith("next_helpadmin_")) return;

  const messageId = interaction.message.id;
  if (!helpAdminPages.has(messageId)) {
    return interaction.reply({
      content: "<a:X_:1434079206513447004> Tin nhắn danh sách lệnh không còn tồn tại! Dùng `khelpad` để mở lại.",
      ephemeral: true,
    });
  }

  // Kiểm tra quyền admin
  if (!interaction.member.permissions.has("Administrator")) {
    return interaction.reply({
      content: "<a:X_:1434079206513447004> Bạn không có quyền xem danh sách lệnh admin!",
      ephemeral: true,
    });
  }

  let { currentPage, message, totalPages } = helpAdminPages.get(messageId);
  if (interaction.customId.startsWith("prev_helpadmin_")) currentPage--;
  else currentPage++;

  const commands = Array.from(interaction.client.commands.values())
    .filter((cmd) => cmd.config && cmd.config.hasPermission === 1)
    .sort((a, b) => a.config.name.localeCompare(b.config.name));

  const itemsPerPage = 8;
  const start = (currentPage - 1) * itemsPerPage;
  const end = start + itemsPerPage;
  const commandsToShow = commands.slice(start, end);

  const embed = new EmbedBuilder()
    .setTitle("🛠️ Danh Sách Lệnh Admin")
    .setColor("#FF0000")
    .setDescription("Các lệnh chỉ dành cho quản trị viên:")
    .setFooter({
      text: `Trang ${currentPage}/${totalPages} | Tổng lệnh: ${commands.length}`,
    })
    .setTimestamp();
  const commandDescriptions = commandsToShow.map((cmd, index) => {
    const description = cmd.config.description || "Không có mô tả";
    const usages = cmd.config.usages || cmd.config.title;
    const formattedUsages = `${usages}`;
    return `**${start + index + 1}. ${cmd.config.title}** - ${description}\nCách dùng: \`${formattedUsages}\``;
  });

  embed.setDescription(embed.data.description + "\n" + commandDescriptions.join("\n"));

  const components = [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`prev_helpadmin_${messageId}`)
        .setLabel("◀")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(currentPage === 1),
      new ButtonBuilder()
        .setCustomId(`next_helpadmin_${messageId}`)
        .setLabel("▶")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(currentPage === totalPages)
    ),
  ];

  await message.edit({ embeds: [embed], components });
  helpAdminPages.set(messageId, { currentPage, message, totalPages });
  return interaction.deferUpdate();
};
