// ===============================================
// hunt.js — Pokemon Hunt v5.0 (multi-mode + mượt + tối ưu)
// ===============================================
const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require("discord.js");
const { createCanvas, loadImage } = require("canvas");
const pool = require("../../db");
const { weightedRandom, takeUserItem } = require("../../utils.pokemon");
const { resolvePokemonEmoji, safeDisplayEmoji } = require("./emojiResolver");

const EMOJI_GIF = "<a:yecomefatjoin:1433687074686636144>";
const CACHE_TTL_MS = 90 * 1000;
const cooldown = new Map();
const mapInfoCache = new Map();
const mapPoolCache = new Map();
const inflightPoolLoads = new Map();
const recentEncounterByUserMap = new Map();
let huntStateTableReady = false;

const MODE_CONFIG = {
  normal: {
    label: "Normal",
    cost: 10000,
    picks: 5,
    cooldownMs: 10000,
    modeBoost: 0,
    showSpin: true,
    rewardMult: 1,
  },
  quick: {
    label: "Quick",
    cost: 7000,
    picks: 3,
    cooldownMs: 7000,
    modeBoost: -0.08,
    showSpin: false,
    rewardMult: 0.7,
  },
  chain: {
    label: "Chain",
    cost: 12000,
    picks: 6,
    cooldownMs: 9000,
    modeBoost: 0.03,
    showSpin: false,
    rewardMult: 1.25,
  },
  chaos: {
    label: "Chaos",
    cost: 16000,
    picks: 8,
    cooldownMs: 12000,
    modeBoost: 0,
    showSpin: false,
    rewardMult: 1.6,
  },
};

module.exports.config = {
  name: "hunt",
  title: "Săn Pokemon (v5.0)",
  description: "Săn 1 Pokemon mỗi lượt, có hiển thị ảnh trước khi ném bóng.",
  usages: "khunt [normal|quick|chain|chaos|stats|help]",
  hasPermission: 0,
  coolDowns: 5,
};

function checkCooldown(userId, mode) {
  const last = cooldown.get(userId) || 0;
  const now = Date.now();
  const remain = mode.cooldownMs - (now - last);
  if (remain > 0) return Math.ceil(remain / 1000);
  cooldown.set(userId, now);
  return 0;
}

function getFromCache(cache, key) {
  const cached = cache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return cached.data;
}

function setToCache(cache, key, data) {
  cache.set(key, {
    data,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

async function getMapInfoById(mapId) {
  const cached = getFromCache(mapInfoCache, mapId);
  if (cached) return cached;

  const [[map]] = await pool.query("SELECT * FROM pokemon_maps WHERE id = ?", [mapId]);
  if (map) setToCache(mapInfoCache, mapId, map);
  return map || null;
}

async function getMapPoolById(mapId, forceRefresh = false) {
  if (!forceRefresh) {
    const cached = getFromCache(mapPoolCache, mapId);
    if (cached) return cached;
  }

  const existingLoad = inflightPoolLoads.get(mapId);
  if (existingLoad) return existingLoad;

  const loadPromise = (async () => {
    const [rows] = await pool.query(
      `
      SELECT mp.pokemon_name, mp.rarity, mp.base_catch_rate, mp.weight, mp.image_url, pc.emoji, pc.local_image_path
      FROM map_pokemons mp
      LEFT JOIN pokemon_catalog pc ON pc.pokemon_name = mp.pokemon_name
      WHERE mp.map_id = ?
    `,
      [mapId]
    );
    setToCache(mapPoolCache, mapId, rows);
    return rows;
  })();

  inflightPoolLoads.set(mapId, loadPromise);

  try {
    return await loadPromise;
  } finally {
    inflightPoolLoads.delete(mapId);
  }
}

async function ensureHuntStateTable() {
  if (huntStateTableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pokemon_hunt_state (
      user_id VARCHAR(50) NOT NULL PRIMARY KEY,
      streak INT NOT NULL DEFAULT 0,
      best_streak INT NOT NULL DEFAULT 0,
      total_hunts INT NOT NULL DEFAULT 0,
      total_success INT NOT NULL DEFAULT 0,
      total_fail INT NOT NULL DEFAULT 0,
      coins_earned BIGINT NOT NULL DEFAULT 0,
      last_mode VARCHAR(20),
      last_hunt_at BIGINT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
  huntStateTableReady = true;
}

async function getHuntState(userId) {
  await ensureHuntStateTable();
  const [[row]] = await pool.query("SELECT * FROM pokemon_hunt_state WHERE user_id = ?", [userId]);
  if (row) return row;

  await pool.query("INSERT INTO pokemon_hunt_state (user_id) VALUES (?)", [userId]);
  return {
    user_id: userId,
    streak: 0,
    best_streak: 0,
    total_hunts: 0,
    total_success: 0,
    total_fail: 0,
    coins_earned: 0,
  };
}

async function updateHuntState(userId, beforeState, modeName, success, coinsEarned) {
  const nextStreak = success ? Number(beforeState.streak || 0) + 1 : 0;
  const bestStreak = Math.max(Number(beforeState.best_streak || 0), nextStreak);

  await pool.query(
    `UPDATE pokemon_hunt_state
     SET streak = ?,
         best_streak = ?,
         total_hunts = total_hunts + 1,
         total_success = total_success + ?,
         total_fail = total_fail + ?,
         coins_earned = coins_earned + ?,
         last_mode = ?,
         last_hunt_at = ?
     WHERE user_id = ?`,
    [nextStreak, bestStreak, success ? 1 : 0, success ? 0 : 1, coinsEarned, modeName, Date.now(), userId]
  );

  return { nextStreak, bestStreak };
}

function getRarityCoinReward(rarity) {
  switch (String(rarity || "common").toLowerCase()) {
    case "mythical":
      return 9000;
    case "legendary":
      return 6000;
    case "epic":
      return 3200;
    case "rare":
      return 1900;
    case "uncommon":
      return 1100;
    default:
      return 600;
  }
}

function getBallPower(ballName) {
  if (ballName.includes("Ultra")) return 2;
  if (ballName.includes("Great")) return 1.5;
  return 1;
}

function parseDbEmojiForComponent(rawEmoji) {
  const text = String(rawEmoji || "").trim();
  if (!text) return null;

  const custom = text.match(/^<(a?):([a-zA-Z0-9_]+):(\d+)>$/);
  if (custom) {
    const animated = custom[1] === "a";
    const name = custom[2] || "ball";
    const id = custom[3];
    return { id, name, animated };
  }

  return text;
}

function clamp(num, min, max) {
  return Math.max(min, Math.min(max, num));
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function rarityCardColor(rarity) {
  switch (String(rarity || "common").toLowerCase()) {
    case "mythical":
      return "#f8d66d";
    case "legendary":
      return "#ff7676";
    case "epic":
      return "#ff9f43";
    case "rare":
      return "#a66cff";
    case "uncommon":
      return "#4ea8de";
    default:
      return "#7bd389";
  }
}

async function createEncounterBoard(picks) {
  if (!Array.isArray(picks) || picks.length === 0) return null;

  const cardW = 170;
  const cardH = 220;
  const gap = 12;
  const pad = 16;
  const width = pad * 2 + picks.length * cardW + (picks.length - 1) * gap;
  const height = cardH + pad * 2;

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, "#101927");
  bg.addColorStop(1, "#16263b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  for (let i = 0; i < picks.length; i++) {
    const p = picks[i];
    const x = pad + i * (cardW + gap);
    const y = pad;

    ctx.fillStyle = "#0f1724";
    ctx.fillRect(x, y, cardW, cardH);

    ctx.strokeStyle = rarityCardColor(p.rarity);
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1, y + 1, cardW - 2, cardH - 2);

    const imgX = x + 10;
    const imgY = y + 10;
    const imgW = cardW - 20;
    const imgH = 140;

    ctx.fillStyle = "#1b2a3f";
    ctx.fillRect(imgX, imgY, imgW, imgH);

    try {
      if (p.image_url) {
        const img = await loadImage(p.image_url);
        ctx.drawImage(img, imgX, imgY, imgW, imgH);
      }
    } catch {}

    ctx.fillStyle = "#e8f0ff";
    ctx.font = "bold 16px Sans";
    ctx.fillText(`#${i + 1}`, x + 10, y + 170);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 13px Sans";
    const rawName = String(p.pokemon_name || "unknown");
    const drawName = rawName.length > 18 ? `${rawName.slice(0, 15)}...` : rawName;
    ctx.fillText(drawName, x + 10, y + 192);

    ctx.fillStyle = rarityCardColor(p.rarity);
    ctx.font = "bold 12px Sans";
    ctx.fillText(String(p.rarity || "common").toUpperCase(), x + 10, y + 210);
  }

  return new AttachmentBuilder(canvas.toBuffer("image/png"), { name: "hunt-encounter.png" });
}

function pickUniquePokemon(poolData, count) {
  const randomizedPool = [...poolData];
  for (let i = randomizedPool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [randomizedPool[i], randomizedPool[j]] = [randomizedPool[j], randomizedPool[i]];
  }

  const chosen = [];
  const seen = new Set();
  const maxTry = Math.max(10, count * 20);

  for (let i = 0; i < maxTry && chosen.length < count; i++) {
    const p = weightedRandom(randomizedPool);
    const key = p?.pokemon_name;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    chosen.push(p);
  }

  if (chosen.length < count) {
    for (const p of poolData) {
      if (chosen.length >= count) break;
      if (!seen.has(p.pokemon_name)) {
        chosen.push(p);
        seen.add(p.pokemon_name);
      }
    }
  }

  return chosen;
}

function getRecentEncounterSet(userId, mapId) {
  const key = `${userId}:${mapId}`;
  const arr = recentEncounterByUserMap.get(key) || [];
  return new Set(arr);
}

function rememberEncounter(userId, mapId, picks) {
  const key = `${userId}:${mapId}`;
  const before = recentEncounterByUserMap.get(key) || [];
  const append = picks.map((p) => p?.pokemon_name).filter(Boolean);
  const merged = [...before, ...append];
  const keep = merged.slice(-25);
  recentEncounterByUserMap.set(key, keep);
}

function diversifyPoolForUser(userId, mapId, poolData, minNeed) {
  const recent = getRecentEncounterSet(userId, mapId);
  if (recent.size === 0) return poolData;

  const filtered = poolData.filter((p) => !recent.has(p.pokemon_name));
  if (filtered.length >= minNeed) return filtered;

  return poolData;
}

async function showModeHelp(message) {
  const lines = [
    "`khunt normal` — Cân bằng, dễ chơi.",
    "`khunt quick` — Nhanh hơn, rẻ hơn, tỉ lệ thấp hơn.",
    "`khunt chain` — Có bonus theo streak bắt liên tiếp.",
    "`khunt chaos` — High-risk high-reward, biến số lớn.",
    "`khunt stats` — Xem thống kê săn của bạn.",
  ];

  const embed = new EmbedBuilder().setColor("#00B2FF").setTitle("🎮 Pokemon Hunt v5.0").setDescription(lines.join("\n")).setFooter({ text: "Tip: hãy chọn map bằng kmap trước khi săn." });
  return message.channel.send({ embeds: [embed] });
}

async function showStats(message) {
  const userId = message.author.id;
  const state = await getHuntState(userId);
  const total = Number(state.total_hunts || 0);
  const success = Number(state.total_success || 0);
  const rate = total > 0 ? ((success / total) * 100).toFixed(1) : "0.0";

  const embed = new EmbedBuilder()
    .setColor("#FFD93D")
    .setTitle(`📊 Hunt Stats: ${message.author.username}`)
    .addFields(
      { name: "Tổng lượt săn", value: String(total), inline: true },
      { name: "Bắt thành công", value: String(success), inline: true },
      { name: "Tỉ lệ thành công", value: `${rate}%`, inline: true },
      { name: "Streak hiện tại", value: String(state.streak || 0), inline: true },
      { name: "Best streak", value: String(state.best_streak || 0), inline: true },
      { name: "Thưởng tích lũy", value: `${Number(state.coins_earned || 0).toLocaleString()} <:kcoin:1364986184119353456>`, inline: true }
    );

  return message.channel.send({ embeds: [embed] });
}

async function playGifEffectLikeTX(channel) {
  const msg = await channel.send(`${EMOJI_GIF} ${EMOJI_GIF} ${EMOJI_GIF}`);
  try {
    await new Promise((r) => setTimeout(r, 800));
    await msg.edit(`${EMOJI_GIF} ${EMOJI_GIF} <:Pokemonball:1434156358390906971>`);
    await new Promise((r) => setTimeout(r, 800));
    await msg.edit(`${EMOJI_GIF} <:Pokemonball:1434156358390906971> <:Pokemonball:1434156358390906971>`);
    await new Promise((r) => setTimeout(r, 800));
    await msg.edit(`<:Pokemonball:1434156358390906971> <:Pokemonball:1434156358390906971> <:Pokemonball:1434156358390906971>`);
    await new Promise((r) => setTimeout(r, 800));
    await msg.delete().catch(() => {});
  } catch (err) {
    console.error("Lỗi hiệu ứng GIF:", err);
  }
}

module.exports.run = async ({ message, args }) => {
  const userId = message.author.id;
  const modeName = String(args?.[0] || "normal").toLowerCase();

  if (["help", "modes", "mode"].includes(modeName)) return showModeHelp(message);
  if (["stats", "stat"].includes(modeName)) return showStats(message);

  const mode = MODE_CONFIG[modeName] || MODE_CONFIG.normal;
  const modeKey = MODE_CONFIG[modeName] ? modeName : "normal";

  const cooldownLeft = checkCooldown(userId, mode);
  if (cooldownLeft > 0) {
    return message.reply(`⏱️ Bạn cần chờ **${cooldownLeft}s** trước khi săn tiếp ở mode **${mode.label}**.`);
  }

  const state = await getHuntState(userId);

  const [[user]] = await pool.query("SELECT money, current_map FROM users WHERE user_id = ?", [userId]);
  const money = user?.money || 0;
  const mapId = user?.current_map;

  if (money < mode.cost) return message.reply(`❌ Bạn cần ít nhất **${mode.cost.toLocaleString()} <:kcoin:1364986184119353456>** để săn ở mode **${mode.label}**!`);
  if (!mapId) return message.reply("⚠️ Bạn chưa chọn map! Dùng `kmap` trước nhé.");

  const map = await getMapInfoById(mapId);
  if (!map) return message.reply("❌ Map không tồn tại, hãy chọn lại bằng `kmap`.");

  const [debitResult] = await pool.query("UPDATE users SET money = money - ? WHERE user_id = ? AND money >= ?", [mode.cost, userId, mode.cost]);
  if (!debitResult || debitResult.affectedRows === 0) {
    return message.reply("❌ Không thể trừ tiền săn lúc này, vui lòng thử lại.");
  }

  let poolData = await getMapPoolById(mapId);
  let targetPickCount = 1;

  if (poolData.length < targetPickCount) {
    poolData = await getMapPoolById(mapId, true);
  }
  if (poolData.length < targetPickCount) return message.reply("❌ Map này chưa có đủ dữ liệu Pokemon.");

  const diversifiedPool = diversifyPoolForUser(userId, mapId, poolData, targetPickCount);
  const picked = weightedRandom(diversifiedPool) || diversifiedPool[0];
  const target = {
    ...picked,
    resolvedEmoji: await resolvePokemonEmoji(message.guild, picked.pokemon_name, picked.emoji, picked.local_image_path, message.client),
  };
  rememberEncounter(userId, mapId, [target]);

  if (mode.showSpin) await playGifEffectLikeTX(message.channel);

  const revealEmbed = new EmbedBuilder()
    .setColor("#00B2FF")
    .setTitle(`<a:Arrow:1365200030457401404> ${map.name} • Mode ${mode.label}`)
    .setDescription(
      `✨ Pokemon hoang dã xuất hiện!\n` +
        `**${safeDisplayEmoji(target.resolvedEmoji?.display) || "🐾"} ${target.pokemon_name}** — ${String(target.rarity || "common").toUpperCase()}\n` +
        `💸 Phí săn: **${mode.cost.toLocaleString()} <:kcoin:1364986184119353456>** | Cooldown: **${Math.floor(mode.cooldownMs / 1000)}s**\n` +
        `🎯 Mục tiêu vòng này: **1 Pokemon**`
    );

  if (target.image_url) revealEmbed.setThumbnail(target.image_url);

  await message.channel.send({ embeds: [revealEmbed] });

  // kiểm tra bóng
  const [balls] = await pool.query(
    `
    SELECT ui.item_name, SUM(ui.quantity) AS quantity, MAX(it.emoji) AS emoji
    FROM user_items ui
    LEFT JOIN items it ON ui.item_name = it.name
    WHERE ui.user_id = ? AND ui.item_name LIKE '%Ball%' AND ui.quantity > 0
    GROUP BY ui.item_name
    HAVING SUM(ui.quantity) > 0
  `,
    [userId]
  );
  if (!balls.length) {
    await updateHuntState(userId, state, modeKey, false, 0);
    return message.reply("💡 Bạn không có bóng nào cả! Mua ở `kmarket` nhé.");
  }

  const menu = new StringSelectMenuBuilder()
    .setCustomId("select_ball")
    .setPlaceholder("Chọn bóng để ném!")
    .addOptions(
      balls.slice(0, 25).map((b) => {
        const dbEmoji = parseDbEmojiForComponent(b.emoji);
        const safeEmoji = dbEmoji || "⚾";
        return {
          label: `${b.item_name} (${b.quantity})`,
          description: b.item_name.includes("Ultra") ? "Tăng tỉ lệ bắt 2×" : b.item_name.includes("Great") ? "Tăng tỉ lệ bắt 1.5×" : "Tỉ lệ cơ bản",
          value: b.item_name,
          emoji: safeEmoji,
        };
      })
    );

  const row = new ActionRowBuilder().addComponents(menu);
  const selMsg = await message.channel.send({
    content: `<a:NC_green_crown:1434081660902572164> Chọn loại bóng để bắt **${safeDisplayEmoji(target.resolvedEmoji?.display) || "✨"} ${target.pokemon_name}**!`,
    components: [row],
  });

  const sel = await selMsg.awaitMessageComponent({ filter: (i) => i.user.id === userId && i.customId === "select_ball", time: 120000 }).catch(() => null);
  if (!sel) {
    await updateHuntState(userId, state, modeKey, false, 0);
    return selMsg.edit({ content: "⏰ Hết thời gian chọn bóng. Hãy thử lại sau!", components: [] });
  }

  const ballName = sel.values[0];
  await sel.deferUpdate();
  await selMsg.edit({ components: [] }).catch(() => {});

  const power = getBallPower(ballName);
  const ok = await takeUserItem(userId, ballName, 1);
  if (!ok) {
    await updateHuntState(userId, state, modeKey, false, 0);
    return message.reply("⚠️ Không thể trừ bóng, thử lại sau.");
  }

  const baseChance = Number(target.base_catch_rate || 10) / 100;
  const streakBoost = modeKey === "chain" ? Math.min(Number(state.streak || 0) * 0.015, 0.18) : 0;
  const chaosShift = modeKey === "chaos" ? (Math.random() < 0.5 ? -0.12 : 0.18) : 0;
  const randomFactor = 0.92 + Math.random() * 0.16;
  const finalChance = clamp((baseChance + mode.modeBoost + streakBoost + chaosShift) * power * randomFactor, 0.03, 0.95);

  const success = Math.random() <= finalChance;

  if (!success) {
    const streakInfo = await updateHuntState(userId, state, modeKey, false, 0);
    const fail = new EmbedBuilder()
      .setColor("#FF4D4D")
      .setDescription(
        `💥 Bạn ném **${ballName}**, nhưng **${target.pokemon_name}** đã chạy mất!\n` +
          `Tỉ lệ lần này: **${Math.round(finalChance * 100)}%**\n` +
          `Streak hiện tại: **${streakInfo.nextStreak}**`
      );
    return message.channel.send({ embeds: [fail] });
  }

  await pool.query(
    `
    INSERT INTO pokemon_inventory (user_id, pokemon_name, rarity, map_id, caught_at, image_url)
    VALUES (?, ?, ?, ?, ?, ?)
  `,
    [userId, target.pokemon_name, target.rarity, mapId, Date.now(), target.image_url]
  );

  await pool.query(
    `
    INSERT INTO pokedex_user (user_id, pokemon_name, count, first_caught_at)
    VALUES (?, ?, 1, ?)
    ON DUPLICATE KEY UPDATE count = count + 1
  `,
    [userId, target.pokemon_name, Date.now()]
  );

  const coinReward = Math.floor(getRarityCoinReward(target.rarity) * mode.rewardMult);
  if (coinReward > 0) {
    await pool.query("UPDATE users SET money = money + ? WHERE user_id = ?", [coinReward, userId]);
  }

  const streakInfo = await updateHuntState(userId, state, modeKey, true, coinReward);

  const okEmbed = new EmbedBuilder()
    .setColor("#00FF9C")
    .setTitle(`<a:pusheenbox:1434081663574610011> Bạn đã bắt được ${safeDisplayEmoji(target.resolvedEmoji?.display) || "✨"} ${target.pokemon_name}!`)
    .setDescription(
      `Dùng **${ballName}** thành công!\n` +
        `Mode: **${mode.label}**\n` +
        `Độ hiếm: **${String(target.rarity).toUpperCase()}**\n` +
        `Thưởng: **+${coinReward.toLocaleString()} <:kcoin:1364986184119353456>**\n` +
        `Streak: **${streakInfo.nextStreak}** (Best: ${streakInfo.bestStreak})`
    )
    .setThumbnail(target.image_url || null);

  await message.channel.send({ embeds: [okEmbed] });
};
