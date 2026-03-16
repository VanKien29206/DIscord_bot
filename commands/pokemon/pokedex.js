// ===============================================
// pokedex.js — Pokedex gallery ảnh có phân trang
// ===============================================
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require("discord.js");
const { createCanvas, loadImage } = require("canvas");
const pool = require("../../db");
const { resolveDbEmoji, resolvePokemonEmoji, safeDisplayEmoji } = require("./emojiResolver");

module.exports.config = {
  name: "pkm",
  aliases: ["pkm"],
  title: "Xem Pokemon của bạn",
  description: "Xem Pokemon đã bắt.",
  usages: "kpkm",
  hasPermission: 0,
  coolDowns: 5,
};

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

async function createPokedexBoard(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  const cols = Math.min(4, entries.length);
  const rows = Math.ceil(entries.length / cols);
  const cardW = 170;
  const cardH = 220;
  const gap = 12;
  const pad = 16;
  const width = pad * 2 + cols * cardW + (cols - 1) * gap;
  const height = pad * 2 + rows * cardH + (rows - 1) * gap;

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, "#111827");
  bg.addColorStop(1, "#1b2a3f");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  for (let i = 0; i < entries.length; i++) {
    const p = entries[i];
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x = pad + c * (cardW + gap);
    const y = pad + r * (cardH + gap);

    ctx.fillStyle = "#0f1724";
    ctx.fillRect(x, y, cardW, cardH);

    ctx.strokeStyle = rarityCardColor(p.rarity);
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1, y + 1, cardW - 2, cardH - 2);

    const imgX = x + 10;
    const imgY = y + 10;
    const imgW = cardW - 20;
    const imgH = 130;

    ctx.fillStyle = "#1b2a3f";
    ctx.fillRect(imgX, imgY, imgW, imgH);

    try {
      if (p.image_url) {
        const img = await loadImage(p.image_url);
        ctx.drawImage(img, imgX, imgY, imgW, imgH);
      }
    } catch {}

    ctx.fillStyle = "#e8f0ff";
    ctx.font = "bold 13px Sans";
    const name = String(p.pokemon_name || "unknown");
    const drawName = name.length > 18 ? `${name.slice(0, 15)}...` : name;
    ctx.fillText(drawName, x + 10, y + 158);

    ctx.fillStyle = rarityCardColor(p.rarity);
    ctx.font = "bold 12px Sans";
    ctx.fillText(String(p.rarity || "common").toUpperCase(), x + 10, y + 178);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 12px Sans";
    ctx.fillText(`SL: x${p.count || 1}`, x + 10, y + 197);

  }

  return new AttachmentBuilder(canvas.toBuffer("image/png"), { name: "pokedex-board.png" });
}

module.exports.run = async ({ message }) => {
  const userId = message.author.id;

  let rows;
  try {
    // Thử query có cột emoji
    const [withEmoji] = await pool.query(
      `
      SELECT 
        pi.pokemon_name,
        MAX(pc.emoji) AS emoji,
        MAX(mp.image_url) AS image_url,
        MAX(pc.local_image_path) AS local_image_path,
        COUNT(*) AS count,
        COALESCE(MAX(mp.rarity), 'common') AS rarity
      FROM pokemon_inventory pi
      LEFT JOIN map_pokemons mp ON pi.pokemon_name = mp.pokemon_name
      LEFT JOIN pokemon_catalog pc ON pc.pokemon_name = pi.pokemon_name
      WHERE pi.user_id = ?
      GROUP BY pi.pokemon_name
      ORDER BY rarity DESC, pi.pokemon_name
    `,
      [userId]
    );
    rows = withEmoji;
  } catch (err) {
    // Nếu lỗi do thiếu cột emoji → fallback không dùng emoji
    if (err && err.code === "ER_BAD_FIELD_ERROR") {
      const [noEmoji] = await pool.query(
        `
        SELECT 
          pi.pokemon_name,
          MAX(pc.emoji) AS emoji,
          MAX(mp.image_url) AS image_url,
          MAX(pc.local_image_path) AS local_image_path,
          COUNT(*) AS count,
          COALESCE(MAX(mp.rarity), 'common') AS rarity
        FROM pokemon_inventory pi
        LEFT JOIN map_pokemons mp ON pi.pokemon_name = mp.pokemon_name
        LEFT JOIN pokemon_catalog pc ON pc.pokemon_name = pi.pokemon_name
        WHERE pi.user_id = ?
        GROUP BY pi.pokemon_name
        ORDER BY rarity DESC, pi.pokemon_name
      `,
        [userId]
      );
      rows = noEmoji;
    } else {
      console.error("Pokedex query error:", err);
      return message.reply("❌ Lỗi truy vấn Pokedex. Kiểm tra console để xem chi tiết.");
    }
  }

  if (!rows || !rows.length) {
    return message.reply("📭 Bạn chưa bắt được Pokemon nào cả.");
  }

  const visualRows = await Promise.all(
    rows.map(async (p) => {
      const direct = resolveDbEmoji(p.emoji);
      if (direct) return { ...p, resolvedVisual: safeDisplayEmoji(direct.display) };

      const resolved = await resolvePokemonEmoji(message.guild, p.pokemon_name, p.emoji, p.local_image_path, message.client);
      return { ...p, resolvedVisual: safeDisplayEmoji(resolved.display) };
    })
  );

  const perPage = 8;
  let page = 1;
  const totalPages = Math.max(1, Math.ceil(visualRows.length / perPage));

  const buildView = async (currentPage) => {
    const start = (currentPage - 1) * perPage;
    const chunk = visualRows.slice(start, start + perPage);
    const lines = chunk.map((p, i) => `${start + i + 1}. ${p.resolvedVisual} **${p.pokemon_name}** ×${p.count} — ${String(p.rarity).toUpperCase()}`);

    const embed = new EmbedBuilder()
      .setColor("#FFD93D")
      .setTitle(`Pokemon của ${message.author.username}`)
      .setDescription(lines.join("\n"))
      .setFooter({ text: `Trang ${currentPage}/${totalPages} • Tổng: ${visualRows.length} Pokemon` });

    const board = await createPokedexBoard(chunk).catch(() => null);
    if (board) embed.setImage("attachment://pokedex-board.png");

    const rows = [];
    if (totalPages > 1) {
      rows.push(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId("pkm_prev").setLabel("⏮️ Trước").setStyle(ButtonStyle.Secondary).setDisabled(currentPage === 1),
          new ButtonBuilder().setCustomId("pkm_next").setLabel("⏭️ Sau").setStyle(ButtonStyle.Secondary).setDisabled(currentPage === totalPages)
        )
      );
    }

    return { embed, board, rows };
  };

  const initial = await buildView(page);
  const sent = await message.channel.send({
    embeds: [initial.embed],
    files: initial.board ? [initial.board] : [],
    components: initial.rows,
  });

  if (totalPages <= 1) return;

  const collector = sent.createMessageComponentCollector({ time: 10 * 60 * 1000 });
  collector.on("collect", async (i) => {
    if (i.user.id !== message.author.id) {
      return i.reply({ ephemeral: true, content: "⚠️ Menu này không thuộc về bạn." });
    }
    if (i.customId === "pkm_prev") page = Math.max(1, page - 1);
    if (i.customId === "pkm_next") page = Math.min(totalPages, page + 1);

    const view = await buildView(page);
    await i.update({
      embeds: [view.embed],
      files: view.board ? [view.board] : [],
      components: view.rows,
    });
  });

  collector.on("end", async () => {
    try {
      await sent.edit({ components: [] });
    } catch {}
  });
};
