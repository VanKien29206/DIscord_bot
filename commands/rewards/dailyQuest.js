const { EmbedBuilder } = require("discord.js");
const pool = require("../../db");

module.exports.config = {
  name: "daily",
  title: "Điểm danh | nhiệm vụ hàng ngày",
  aliases: ["quest"],
  description: "Nhận thưởng hằng ngày hoặc xem nhiệm vụ.",
  usages: "kdaily | kquest",
  hasPermission: 0,
  coolDowns: 5,
};

module.exports.run = async ({ message, commandName }) => {
  const cmd = commandName.toLowerCase();
  if (cmd === "daily") return dailyReward(message);
  if (cmd === "quest") return questStatus(message);
  return message.reply("🎁 Dùng: `kdaily` để nhận thưởng hằng ngày hoặc `kquest` để xem nhiệm vụ.");
};

const QUEST_LIST = [
  { type: "command", description: "Sử dụng 3 lệnh bất kỳ", goal: 3, reward: 10000 },
  { type: "daily", description: "Nhận thưởng daily 1 lần", goal: 1, reward: 15000 },
  { type: "tx", description: "Chơi tài xỉu 3 lần", goal: 3, reward: 20000 },
  { type: "ga", description: "Tham gia giveaway 1 lần", goal: 1, reward: 15000 },
  { type: "command", description: "Dùng 5 lệnh khác nhau", goal: 5, reward: 20000 },
  { type: "chat", description: "Gửi 5 tin nhắn trong máy chủ", goal: 5, reward: 10000 },
  { type: "tx", description: "Thắng tài xỉu 2 lần", goal: 2, reward: 30000 },
  { type: "ga", description: "Tham gia 2 giveaway khác nhau", goal: 2, reward: 20000 },
  { type: "command", description: "Dùng 10 lệnh bất kỳ trong ngày", goal: 10, reward: 25000 },
  { type: "daily", description: "Nhận thưởng daily liên tiếp 2 lần", goal: 2, reward: 30000 },
  { type: "command", description: "Tương tác tích cực (5 lệnh hoặc chat)", goal: 8, reward: 25000 },
];

async function questStatus(message) {
  const id = message.author.id;
  const { channel } = message;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS quest_progress (
      user_id VARCHAR(50) PRIMARY KEY,
      quest_type VARCHAR(50),
      quest_description TEXT,
      quest_goal INT,
      progress INT,
      quest_reward INT,
      completed BOOLEAN,
      notified BOOLEAN,
      last_updated BIGINT
    )
  `);

  let [rows] = await pool.query("SELECT * FROM quest_progress WHERE user_id = ?", [id]);
  const now = Date.now();

  if (!rows.length || now - rows[0].last_updated > 24 * 60 * 60 * 1000) {
    const newQuest = QUEST_LIST[Math.floor(Math.random() * QUEST_LIST.length)];
    await pool.query(
      `REPLACE INTO quest_progress 
       (user_id, quest_type, quest_description, quest_goal, progress, quest_reward, completed, notified, last_updated)
       VALUES (?, ?, ?, ?, 0, ?, FALSE, FALSE, ?)`,
      [id, newQuest.type, newQuest.description, newQuest.goal, newQuest.reward, now],
    );
    [rows] = await pool.query("SELECT * FROM quest_progress WHERE user_id = ?", [id]);
  }

  const q = rows[0];
  const embed = new EmbedBuilder()
    .setColor(q.completed ? "#00FF00" : "#00FFAA")
    .setTitle("📜 Nhiệm Vụ Hôm Nay")
    .setDescription(`📝 **${q.quest_description}**\n📊 Tiến độ: **${q.progress}/${q.quest_goal}**\n💰 Phần thưởng: **${q.quest_reward.toLocaleString()} kcoin**\n${q.completed ? "<a:emojidolucas:1365195750388273179> Đã hoàn thành" : "⏳ Đang tiến hành"}`)

    .setTimestamp();

  return channel.send({ embeds: [embed] });
}

async function dailyReward(message) {
  const { channel } = message;
  const id = message.author.id;
  const name = message.author.username;

  await pool.query(
    `INSERT INTO users (user_id, name, money, admin, daily_cooldown)
   VALUES (?, ?, 0, FALSE, 0)
   ON DUPLICATE KEY UPDATE name = VALUES(name)`,
    [id, name],
  );

  const [u] = await pool.query("SELECT money, daily_cooldown FROM users WHERE user_id = ?", [id]);
  const last = u[0].daily_cooldown || 0;
  const cooldown = 12 * 60 * 60 * 1000;

  if (Date.now() - last < cooldown) {
    const remain = Math.ceil((cooldown - (Date.now() - last)) / 3600000);
    return channel.send({
      embeds: [new EmbedBuilder().setColor("#FFD700").setTitle("⏳ Chưa Đến Giờ Nhận Thưởng").setDescription(`Bạn cần chờ thêm **${remain} giờ** nữa để nhận thưởng tiếp theo.`).setTimestamp()],
    });
  }

  const reward = Math.floor(Math.random() * 50000 + 50000);
  await pool.query("UPDATE users SET money = money + ?, daily_cooldown = ? WHERE user_id = ?", [reward, Date.now(), id]);

  await updateQuestProgress(id, "daily", 1, message);

  return channel.send({
    embeds: [new EmbedBuilder().setColor("#00FF00").setTitle("🎉 Nhận Thưởng Thành Công").setDescription(`Bạn đã nhận được **${reward.toLocaleString()} kcoin <:kcoin:1364986184119353456>** tiền thưởng hằng ngày!`).setTimestamp()],
  });
}

async function updateQuestProgress(userId, type, amount = 1, message = null) {
  const [rows] = await pool.query("SELECT * FROM quest_progress WHERE user_id = ?", [userId]);
  if (!rows.length) return;

  const quest = rows[0];
  if (quest.completed || quest.quest_type !== type) return;

  const newProgress = quest.progress + amount;
  const completed = newProgress >= quest.quest_goal;

  await pool.query("UPDATE quest_progress SET progress = ?, completed = ?, last_updated = ? WHERE user_id = ?", [newProgress, completed, Date.now(), userId]);

  if (completed && !quest.notified) {
    await pool.query("UPDATE quest_progress SET notified = TRUE WHERE user_id = ?", [userId]);
    await pool.query("UPDATE users SET money = money + ? WHERE user_id = ?", [quest.quest_reward, userId]);

    if (message?.channel) {
      const embed = new EmbedBuilder().setColor("#00FF00").setTitle("🎯 Nhiệm Vụ Hoàn Thành!").setDescription(`<a:emojidolucas:1365195750388273179> Bạn đã hoàn thành nhiệm vụ **${quest.quest_description}**!\n💰 Nhận ngay **${quest.quest_reward.toLocaleString()} kcoin**!`).setTimestamp();
      await message.channel.send({ embeds: [embed] });
    }
  }
}

module.exports.handleCommand = async (userId, commandName, message) => {
  let type = "command";
  if (["tx", "taixiu"].includes(commandName)) type = "tx";
  if (["ga", "giveaway"].includes(commandName)) type = "ga";
  if (["daily"].includes(commandName)) type = "daily";
  await updateQuestProgress(userId, type, 1, message);
};

module.exports.handleMessage = async (userId, message) => {
  await updateQuestProgress(userId, "chat", 1, message);
};

module.exports.updateQuestProgress = updateQuestProgress;
