const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require("discord.js");
const pool = require("../../db");

const PACKAGES = {
  1: { days: 1, rate: 0.05 },
  2: { days: 3, rate: 0.08 },
  3: { days: 5, rate: 0.1 },
};

module.exports.config = {
  name: "loan",
  title: "Cho vay nặng lãi",
  aliases: ["vay", "tra", "check"],
  description: "Vay, trả nợ, xem khoản vay.",
  usages: "kvay | ktra [số tiền] | kcheck",
  hasPermission: 0,
  coolDowns: 5,
};

module.exports.run = async ({ message, args, commandName }) => {
  const cmd = commandName.toLowerCase();
  if (cmd === "vay") return takeLoan(message);
  if (cmd === "tra") return payLoan(message, args);
  if (cmd === "check") return checkLoan(message);
  return message.reply("💰 Dùng: `kvay` | `ktra [số tiền]` | `kcheck`");
};

// ==================== VAY TIỀN (MENU & MODAL) ====================
async function takeLoan(message) {
  const { channel } = message;
  const userId = message.author.id;

  // Kiểm tra có khoản vay quá hạn chưa trả
  const [overdue] = await pool.query("SELECT * FROM loans WHERE user_id = ? AND due_date < ?", [userId, Date.now()]);
  if (overdue.length > 0) {
    await pool.query("INSERT IGNORE INTO bans (user_id, reason, end_time) VALUES (?, 'Không trả nợ đúng hạn', 0)", [userId]);
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#FF0000").setTitle("🚫 Bạn đã bị cấm vay").setDescription("Bạn đang có khoản vay **quá hạn**! Vui lòng dùng lệnh `ktra` để thanh toán trước khi tiếp tục sử dụng bot.").setTimestamp()],
    });
  }

  // Kiểm tra đang có khoản vay chưa trả
  const [hasLoan] = await pool.query("SELECT * FROM loans WHERE user_id = ?", [userId]);
  if (hasLoan.length > 0) {
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#FF0000").setTitle("<a:X_:1434079206513447004> Không Thể Vay Tiền").setDescription("Bạn đang có một khoản vay chưa trả! Hãy hoàn tất trước khi vay tiếp.").setTimestamp()],
    });
  }

  // Gửi menu chọn gói vay
  const menu = new StringSelectMenuBuilder()
    .setCustomId("loan_package")
    .setPlaceholder("📦 Chọn gói vay bạn muốn")
    .addOptions([
      { label: "Gói 1 ngày - 5% lãi", description: "Trả sau 1 ngày, lãi suất 5%", value: "1" },
      { label: "Gói 3 ngày - 8% lãi", description: "Trả sau 3 ngày, lãi suất 8%", value: "2" },
      { label: "Gói 5 ngày - 10% lãi", description: "Trả sau 5 ngày, lãi suất 10%", value: "3" },
    ]);

  const row = new ActionRowBuilder().addComponents(menu);

  const embed = new EmbedBuilder().setColor("#00FFAA").setTitle("💰 Chọn Gói Vay").setDescription("Hãy chọn **một gói vay** bên dưới để tiếp tục.\nSau khi chọn, bạn sẽ được nhập **số tiền muốn vay (tối đa 1.000.000 kcoin)**.").setTimestamp();

  return channel.send({ embeds: [embed], components: [row] });
}

// ==================== TRẢ NỢ ====================
async function payLoan(message, args) {
  const { channel } = message;
  const userId = message.author.id;
  const [loanRows] = await pool.query("SELECT * FROM loans WHERE user_id = ?", [userId]);
  const loan = loanRows[0];
  if (!loan)
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#FFD700").setDescription("<a:emojidolucas:1365195750388273179> Bạn không có khoản vay nào.").setTimestamp()],
    });

  const payAmount = parseInt(args[0]) || loan.amount_to_pay;
  const [userRows] = await pool.query("SELECT money FROM users WHERE user_id = ?", [userId]);
  const bal = userRows[0].money;
  if (bal < payAmount)
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#FF0000").setDescription("<a:X_:1434079206513447004> Bạn không đủ tiền để trả nợ!").setTimestamp()],
    });

  await pool.query("UPDATE users SET money = money - ? WHERE user_id = ?", [payAmount, userId]);

  if (payAmount >= loan.amount_to_pay) {
    await pool.query("DELETE FROM loans WHERE user_id = ?", [userId]);
    await pool.query("DELETE FROM bans WHERE user_id = ?", [userId]); // gỡ ban khi trả hết
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#00FF00").setTitle("🎉 Trả Nợ Thành Công").setDescription(`Bạn đã trả toàn bộ khoản vay **${loan.amount_to_pay.toLocaleString()} kcoin**!\nLệnh của bạn đã được mở khóa.`).setTimestamp()],
    });
  } else {
    const remain = loan.amount_to_pay - payAmount;
    await pool.query("UPDATE loans SET amount_to_pay = ? WHERE user_id = ?", [remain, userId]);
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#FFD700").setTitle("💸 Đã Trả Một Phần").setDescription(`Đã trả **${payAmount.toLocaleString()} kcoin**, còn nợ **${remain.toLocaleString()} kcoin**.`).setTimestamp()],
    });
  }
}

// ==================== KIỂM TRA ====================
async function checkLoan(message) {
  const { channel } = message;
  const userId = message.author.id;
  const [rows] = await pool.query("SELECT * FROM loans WHERE user_id = ?", [userId]);
  if (!rows.length)
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#00FF00").setDescription("<a:emojidolucas:1365195750388273179> Hiện tại bạn không có khoản vay nào!").setTimestamp()],
    });

  const l = rows[0];
  const isOverdue = Date.now() > l.due_date;
  const embed = new EmbedBuilder()
    .setColor(isOverdue ? "#FF0000" : "#FFD700")
    .setTitle("📊 Thông Tin Khoản Vay")
    .setDescription(`💰 Đã vay: **${l.amount.toLocaleString()} kcoin**\n` + `💸 Cần trả: **${l.amount_to_pay.toLocaleString()} kcoin**\n` + `📅 Gói: ${l.package_days} ngày\n` + `⏰ Hạn trả: <t:${Math.floor(l.due_date / 1000)}:R>`)

    .setTimestamp();

  if (isOverdue)
    embed.addFields({
      name: "⚠️ Trạng thái:",
      value: "Khoản vay này **đã quá hạn**! Bạn sẽ bị cấm dùng bot cho đến khi trả nợ.",
    });

  return channel.send({ embeds: [embed] });
}

// ==================== XỬ LÝ MENU CHỌN GÓI ====================
module.exports.handleInteraction = async (interaction) => {
  if (!interaction.isStringSelectMenu() || interaction.customId !== "loan_package") return;

  const pkgId = interaction.values[0];
  const pkg = PACKAGES[pkgId];

  const modal = new ModalBuilder().setCustomId(`loan_modal_${pkgId}`).setTitle(`Gói ${pkg.days} ngày (${pkg.rate * 100}% lãi)`);

  const input = new TextInputBuilder().setCustomId("loan_amount").setLabel("Nhập số tiền muốn vay (tối đa 1.000.000)").setPlaceholder("Ví dụ: 500000").setStyle(TextInputStyle.Short).setRequired(true);

  modal.addComponents(new ActionRowBuilder().addComponents(input));
  await interaction.showModal(modal);
};

// ==================== XỬ LÝ NHẬP SỐ TIỀN ====================
module.exports.handleModalSubmit = async (interaction) => {
  if (!interaction.customId.startsWith("loan_modal_")) return;

  const pkgId = interaction.customId.split("_")[2];
  const pkg = PACKAGES[pkgId];
  const userId = interaction.user.id;
  const amount = parseInt(interaction.fields.getTextInputValue("loan_amount"));

  if (isNaN(amount) || amount <= 0 || amount > 1000000) {
    return interaction.reply({
      content: "<a:X_:1434079206513447004> Số tiền không hợp lệ! Chỉ được vay tối đa 1.000.000 kcoin.",
      ephemeral: true,
    });
  }

  const [hasLoan] = await pool.query("SELECT * FROM loans WHERE user_id = ?", [userId]);
  if (hasLoan.length > 0) {
    return interaction.reply({
      content: "<a:X_:1434079206513447004> Bạn đang có khoản vay chưa trả!",
      ephemeral: true,
    });
  }

  const due = Date.now() + pkg.days * 86400000;
  const repay = Math.round(amount * (1 + pkg.rate));

  const id = interaction.user.id;
  const name = interaction.user.username;
  await pool.query(
    `INSERT INTO users (user_id, name, money, admin, daily_cooldown)
   VALUES (?, ?, 0, FALSE, 0)
   ON DUPLICATE KEY UPDATE name = VALUES(name)`,
    [id, name],
  );
  await pool.query("UPDATE users SET money = money + ? WHERE user_id = ?", [amount, userId]);
  await pool.query("INSERT INTO loans (user_id, amount, amount_to_pay, package_days, due_date, start_date) VALUES (?, ?, ?, ?, ?, ?)", [userId, amount, repay, pkg.days, due, Date.now()]);

  const embed = new EmbedBuilder()
    .setColor("#00FF00")
    .setTitle("💸 Vay Tiền Thành Công")
    .setDescription(`Bạn đã vay **${amount.toLocaleString()} kcoin <:kcoin:1364986184119353456>** với gói **${pkg.days} ngày**.\n` + `💹 Lãi suất: **${pkg.rate * 100}%**\n` + `💰 Tổng cần trả: **${repay.toLocaleString()} kcoin <:kcoin:1364986184119353456>**\n` + `⏰ Hạn trả: <t:${Math.floor(due / 1000)}:R>`)

    .setTimestamp();

  return interaction.reply({ embeds: [embed], ephemeral: false });
};
