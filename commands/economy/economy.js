const { EmbedBuilder } = require("discord.js");
const pool = require("../../db");

module.exports.config = {
  name: "k",
  title: "Quản lý tiền tệ",
  aliases: ["coin", "bank", "set"],
  description: "Quản lý tiền tệ: xem số dư, chuyển và cộng tiền (admin).",
  usages: "kcoin | kbank @user <số tiền> | kset @user <số tiền>",
  hasPermission: 0,
  coolDowns: 5,
};

module.exports.run = async ({ client, message, args, commandName }) => {
  const cmd = commandName.toLowerCase();
  const { channel } = message;
  const id = message.author.id;
  const name = message.author.username;

  await pool.query(
    `INSERT INTO users (user_id, name, money, admin, daily_cooldown)
     VALUES (?, ?, 0, FALSE, 0)
     ON DUPLICATE KEY UPDATE name = VALUES(name)`,
    [id, name],
  );
  if (cmd === "coin") return checkBalance(channel, message);
  if (cmd === "bank") return transferMoney(channel, client, message, args);
  if (cmd === "set") return addMoney(channel, message, args);

  return channel.send({
    embeds: [new EmbedBuilder().setColor("#FFD700").setTitle("⚙️ Hướng Dẫn Lệnh").setDescription("`kcoin` → xem tiền\n`kbank @user <số tiền>` → chuyển tiền\n`kset @user <số tiền>` → cộng tiền (admin)").setTimestamp()],
  });
};

// ========== Xem số dư ==========
async function checkBalance(channel, message) {
  const user = message.mentions.users.first() || message.author;
  const [rows] = await pool.query("SELECT money FROM users WHERE user_id = ?", [user.id]);
  const money = rows[0]?.money || 0;
  const embed = new EmbedBuilder().setColor("#00FF00").setTitle("💰 SỐ DƯ TÀI KHOẢN 💰").setDescription(`<@${user.id}> hiện có **${money.toLocaleString()} kcoin <:kcoin:1364986184119353456>**`).setTimestamp();
  return channel.send({ embeds: [embed] });
}

// ========== Chuyển tiền ==========
async function transferMoney(channel, client, message, args) {
  const senderId = message.author.id;
  const recipient = message.mentions.users.first();
  const amount = parseInt(args[1]);
  const format = (n) => n.toLocaleString();

  if (!recipient || isNaN(amount) || amount <= 0) return channel.send({ embeds: [new EmbedBuilder().setColor("#FF0000").setTitle("<a:X_:1434079206513447004> Cú Pháp Sai").setDescription("Dùng: `kbank @user <số tiền>`").setTimestamp()] });
  if (recipient.id === senderId) return channel.send({ embeds: [new EmbedBuilder().setColor("#FF0000").setDescription("<a:X_:1434079206513447004> Bạn không thể chuyển tiền cho chính mình!").setTimestamp()] });

  const id = message.author.id;
  const name = message.author.username;

  await pool.query(
    `INSERT INTO users (user_id, name, money, admin, daily_cooldown)
   VALUES (?, ?, 0, FALSE, 0)
   ON DUPLICATE KEY UPDATE name = VALUES(name)`,
    [id, name],
  );
  const [senderRows] = await pool.query("SELECT money FROM users WHERE user_id = ?", [senderId]);
  const bal = senderRows[0]?.money || 0;
  if (bal < amount)
    return channel.send({
      embeds: [
        new EmbedBuilder()
          .setColor("#FF0000")
          .setDescription(`<a:X_:1434079206513447004> Không đủ kcoin để chuyển!\nCần: **${format(amount)}**, bạn có: **${format(bal)}**`)
          .setTimestamp(),
      ],
    });

  await pool.query("UPDATE users SET money = money - ? WHERE user_id = ?", [amount, senderId]);
  await pool.query("UPDATE users SET money = money + ? WHERE user_id = ?", [amount, recipient.id]);
  await pool.query("INSERT INTO bank_history (user_id, action, amount, balance_before, balance_after, recipient_id, timestamp) VALUES (?, 'transfer', ?, ?, ?, ?, ?)", [senderId, amount, bal, bal - amount, recipient.id, Date.now()]);

  const embed = new EmbedBuilder()
    .setColor("#00FF00")
    .setTitle("<a:emojidolucas:1365195750388273179> Chuyển Tiền Thành Công <a:emojidolucas:1365195750388273179>")
    .setDescription(`Bạn đã chuyển **${format(amount)} kcoin <:kcoin:1364986184119353456>** cho <@${recipient.id}>.`)

    .setTimestamp();
  return channel.send({ embeds: [embed] });
}

// ========== Cộng tiền (Admin) ==========
async function addMoney(channel, message, args) {
  const target = message.mentions.users.first();
  const amount = parseInt(args[1]);
  const sender = message.author;
  if (!target || isNaN(amount)) {
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#FF0000").setTitle("<a:X_:1434079206513447004> Cú Pháp Sai").setDescription("Dùng: `kset @user <số tiền>`").setTimestamp()],
    });
  }
  const [adminRows] = await pool.query("SELECT admin FROM users WHERE user_id = ?", [sender.id]);
  if (!adminRows.length || !adminRows[0].admin) {
    return channel.send({ embeds: [new EmbedBuilder().setColor("#FF0000").setTitle("<a:X_:1434079206513447004> Có cái lờ").setDescription("Chỉ admin mới được phép dùng lệnh này!").setTimestamp()] });
  }

  await pool.query("INSERT INTO users (user_id, money, admin, daily_cooldown) VALUES (?, ?, FALSE, 0) ON DUPLICATE KEY UPDATE money = money + ?", [target.id, amount, amount]);
  const [rows] = await pool.query("SELECT money FROM users WHERE user_id = ?", [target.id]);
  const embed = new EmbedBuilder().setColor("#00FF00").setTitle("💸 Cộng Tiền Thành Công").setDescription(`Đã cộng **${amount.toLocaleString()} kcoin <:kcoin:1364986184119353456>** cho <@${target.id}>.\nSố dư hiện tại: **${rows[0].money.toLocaleString()} kcoin <:kcoin:1364986184119353456>**`).setTimestamp();
  return channel.send({ embeds: [embed] });
}
