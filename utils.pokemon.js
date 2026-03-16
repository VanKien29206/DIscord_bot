const pool = require("./db");

function weightedRandom(items) {
  const safeItems = Array.isArray(items) ? items : [];
  if (safeItems.length === 0) return null;

  const normalized = safeItems.map((it) => {
    const w = Number(it?.weight);
    return {
      item: it,
      weight: Number.isFinite(w) && w > 0 ? w : 1,
    };
  });

  const total = normalized.reduce((sum, it) => sum + it.weight, 0);
  if (!Number.isFinite(total) || total <= 0) {
    return safeItems[Math.floor(Math.random() * safeItems.length)];
  }

  let r = Math.random() * total;
  for (const it of normalized) {
    r -= it.weight;
    if (r <= 0) return it.item;
  }
  return normalized[normalized.length - 1].item;
}

async function ensureUserItem(userId, itemName) {
  await pool.query(
    `INSERT INTO user_items (user_id, item_name, quantity)
     VALUES (?, ?, 0) ON DUPLICATE KEY UPDATE quantity = quantity`,
    [userId, itemName]
  );
}

async function addUserItem(userId, itemName, qty) {
  await ensureUserItem(userId, itemName);
  await pool.query("UPDATE user_items SET quantity = quantity + ? WHERE user_id = ? AND item_name = ?", [qty, userId, itemName]);
}

async function takeUserItem(userId, itemName, qty) {
  const [[row]] = await pool.query("SELECT quantity FROM user_items WHERE user_id = ? AND item_name = ?", [userId, itemName]);
  const have = row ? row.quantity : 0;
  if (have < qty) return false;
  await pool.query("UPDATE user_items SET quantity = quantity - ? WHERE user_id = ? AND item_name = ?", [qty, userId, itemName]);
  return true;
}

module.exports = {
  weightedRandom,
  ensureUserItem,
  addUserItem,
  takeUserItem,
};
