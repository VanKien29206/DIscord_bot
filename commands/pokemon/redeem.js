const { EmbedBuilder } = require("discord.js");
const pool = require("../../db");

module.exports.config = {
  name: "redeem",
  title: "Đổi thưởng sưu tầm",
  description: "Nhận phần thưởng khi đạt các mốc sưu tầm.",
  usages: "kredeem",
  hasPermission: 0,
  coolDowns: 5,
};

async function hasClaimed(userId, rewardId) {
  const [[row]] = await pool.query("SELECT id FROM collection_claims WHERE user_id = ? AND reward_id = ?", [userId, rewardId]);
  return !!row;
}

module.exports.run = async ({ message }) => {
  const userId = message.author.id;

  const [rewards] = await pool.query("SELECT * FROM collection_rewards ORDER BY id");
  const canClaim = [];

  const [haveRows] = await pool.query("SELECT DISTINCT pokemon_name FROM pokedex_user WHERE user_id = ?", [userId]);
  const haveSet = new Set(haveRows.map((r) => r.pokemon_name));

  for (const r of rewards) {
    if (await hasClaimed(userId, r.id)) continue;
    let ok = false;

    if (r.requirement_type === "count") {
      const needed = parseInt(r.requirement_value);
      ok = haveSet.size >= needed;
    } else if (r.requirement_type === "list") {
      try {
        const requiredList = JSON.parse(r.requirement_value);
        ok = requiredList.every((name) => haveSet.has(name));
      } catch {}
    } else if (r.requirement_type === "map") {
      const mapId = parseInt(r.requirement_value);
      const [[row]] = await pool.query("SELECT COUNT(DISTINCT pokemon_name) AS got FROM pokemon_inventory WHERE user_id = ? AND map_id = ?", [userId, mapId]);
      const [[{ total }]] = await pool.query("SELECT COUNT(*) AS total FROM map_pokemons WHERE map_id = ?", [mapId]);
      ok = row && row.got >= Math.ceil((total || 1) / 2);
    }
    if (ok) canClaim.push(r);
  }

  if (canClaim.length === 0) return message.reply("Bạn chưa có phần thưởng nào để nhận.");

  let desc = "";
  for (const r of canClaim) {
    if (r.reward_type === "kcoin") {
      const amount = parseInt(r.reward_value);
      await pool.query("UPDATE users SET money = money + ? WHERE user_id = ?", [amount, userId]);
    } else if (r.reward_type === "item") {
      const parts = r.reward_value.split(":");
      const name = parts[0];
      const qty = parseInt(parts[1] || "1");
      await pool.query("INSERT INTO user_items (user_id, item_name, quantity) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity)", [userId, name, qty]);
    } else if (r.reward_type === "frame") {
      const frameId = parseInt((r.reward_value || "").split("=")[1] || "0");
      if (frameId > 0) {
        await pool.query("CREATE TABLE IF NOT EXISTS user_frames (user_id VARCHAR(50), frame_id INT, equipped BOOLEAN DEFAULT FALSE, PRIMARY KEY (user_id, frame_id))");
        await pool.query("INSERT IGNORE INTO user_frames (user_id, frame_id, equipped) VALUES (?, ?, FALSE)", [userId, frameId]);
      }
    } else if (r.reward_type === "title") {
      await pool.query("CREATE TABLE IF NOT EXISTS user_titles (user_id VARCHAR(50), title_name VARCHAR(100), obtained_at BIGINT, PRIMARY KEY (user_id, title_name))");
      await pool.query("INSERT IGNORE INTO user_titles (user_id, title_name, obtained_at) VALUES (?, ?, ?)", [userId, r.reward_value, Date.now()]);
    }
    await pool.query("INSERT INTO collection_claims (user_id, reward_id, claimed_at) VALUES (?, ?, ?)", [userId, r.id, Date.now()]);
    desc += `• **${r.set_name}** → nhận **${r.reward_type}**: ${r.reward_value}\n`;
  }

  const embed = new EmbedBuilder()
    .setColor("#00FF88")
    .setTitle("🎁 Nhận thưởng sưu tầm")
    .setDescription(desc || "Không có mô tả.");
  await message.channel.send({ embeds: [embed] });
};
