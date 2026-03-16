// ===============================================
// market.js — Shop & Chợ Pokemon (v4.0: fix interaction + emoji mapping + quantity display)
// ===============================================
const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ButtonBuilder, ButtonStyle } = require("discord.js");
const { createCanvas, loadImage } = require("canvas");
const pool = require("../../db");
const { addUserItem } = require("../../utils.pokemon");
const MAX_SELECT_OPTIONS = 25;
const BALL_IMAGE_MAP = {
  "Poke Ball": "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/poke-ball.png",
  "Great Ball": "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/great-ball.png",
  "Ultra Ball": "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/ultra-ball.png",
};

// ====== CONFIG ======
module.exports.config = {
  name: "market",
  aliases: ["kmarket"],
  title: "Shop & Chợ Pokemon",
  description: "Mua vật phẩm hệ thống, mua/bán trên chợ người chơi.",
  usages: "kmarket",
  hasPermission: 0,
  coolDowns: 3,
};

// ====== HELPERS ======
async function getMoney(userId) {
  const [[row]] = await pool.query("SELECT money FROM users WHERE user_id = ?", [userId]);
  return row ? Number(row.money || 0) : 0;
}

async function addPokemonToUser(userId, pokemonName) {
  const [[meta]] = await pool.query("SELECT pokemon_name, rarity, image_url, map_id FROM map_pokemons WHERE pokemon_name = ? LIMIT 1", [pokemonName]);
  const rarity = meta?.rarity || "common";
  const image = meta?.image_url || null;
  const mapId = meta?.map_id || null;
  await pool.query("INSERT INTO pokemon_inventory (user_id,pokemon_name,rarity,map_id,caught_at,image_url) VALUES (?,?,?,?,?,?)", [userId, pokemonName, rarity, mapId, Date.now(), image]);
  await pool.query("INSERT INTO pokedex_user (user_id,pokemon_name,count,first_caught_at) VALUES (?,?,1,?) ON DUPLICATE KEY UPDATE count = count + 1", [userId, pokemonName, Date.now()]);
}

async function respondInteraction(interaction, payload) {
  if (interaction.deferred || interaction.replied) {
    return interaction.followUp({ ...payload, fetchReply: true });
  }
  await interaction.reply(payload);
  return interaction.fetchReply();
}

function getItemPreviewImage(itemName) {
  const exact = BALL_IMAGE_MAP[itemName];
  if (exact) return exact;

  const lower = String(itemName || "").toLowerCase();
  if (lower.includes("ultra") && lower.includes("ball")) return BALL_IMAGE_MAP["Ultra Ball"];
  if (lower.includes("great") && lower.includes("ball")) return BALL_IMAGE_MAP["Great Ball"];
  if (lower.includes("poke") && lower.includes("ball")) return BALL_IMAGE_MAP["Poke Ball"];
  return null;
}

function parseDbEmojiForComponent(rawEmoji) {
  const text = String(rawEmoji || "").trim();
  if (!text) return null;

  const custom = text.match(/^<(a?):([a-zA-Z0-9_]+):(\d+)>$/);
  if (custom) {
    const animated = custom[1] === "a";
    const name = custom[2] || "emoji";
    const id = custom[3];
    return { id, name, animated };
  }

  return text;
}

function getDisplayEmoji(rawEmoji) {
  const text = String(rawEmoji || "").trim();
  if (!text) return "";
  return text;
}

function getSafeComponentEmoji(rawEmoji, guild) {
  const parsed = parseDbEmojiForComponent(rawEmoji);
  if (!parsed) return null;

  if (typeof parsed === "string") return parsed;

  // Resolve by id from current cache to avoid stale/wrong name values from DB.
  if (!parsed.id) return null;

  const fromGuild = guild?.emojis?.cache?.get(parsed.id);
  if (fromGuild) {
    return {
      id: fromGuild.id,
      name: fromGuild.name,
      animated: !!fromGuild.animated,
    };
  }

  const fromClient = guild?.client?.emojis?.cache?.get(parsed.id);
  if (fromClient) {
    return {
      id: fromClient.id,
      name: fromClient.name,
      animated: !!fromClient.animated,
    };
  }

  if (!parsed.name) return { id: parsed.id };
  return parsed;
}

function withEmojiName(name, rawEmoji) {
  const em = getDisplayEmoji(rawEmoji);
  return em ? `${em} ${name}` : name;
}

async function getListingPreviewImage(listing) {
  if (!listing) return null;
  if (listing.preview_image) return listing.preview_image;
  if (listing.item_name?.startsWith("Pkm:")) {
    const pkmName = listing.item_name.slice(4);
    const [[row]] = await pool.query("SELECT image_url FROM map_pokemons WHERE pokemon_name = ? LIMIT 1", [pkmName]);
    return row?.image_url || null;
  }
  return getItemPreviewImage(listing.item_name);
}

async function createMarketPreviewBoard(listings) {
  if (!Array.isArray(listings) || listings.length === 0) return null;

  const cards = listings.slice(0, 6);
  const cols = 3;
  const rows = Math.ceil(cards.length / cols);
  const cardW = 210;
  const cardH = 210;
  const pad = 16;
  const gap = 12;
  const width = pad * 2 + cols * cardW + (cols - 1) * gap;
  const height = pad * 2 + rows * cardH + (rows - 1) * gap;

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, "#0f1928");
  bg.addColorStop(1, "#182942");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  for (let i = 0; i < cards.length; i++) {
    const l = cards[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (cardW + gap);
    const y = pad + row * (cardH + gap);

    ctx.fillStyle = "#101a2b";
    ctx.fillRect(x, y, cardW, cardH);
    ctx.strokeStyle = "#f8d66d";
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, cardW - 2, cardH - 2);

    const preview = await getListingPreviewImage(l);
    const imgX = x + 10;
    const imgY = y + 10;
    const imgW = cardW - 20;
    const imgH = 135;

    ctx.fillStyle = "#1b2a3f";
    ctx.fillRect(imgX, imgY, imgW, imgH);

    try {
      if (preview) {
        const img = await loadImage(preview);
        ctx.drawImage(img, imgX, imgY, imgW, imgH);
      }
    } catch {}

    const name = String(l.item_name || "").replace("Pkm:", "");
    const shortName = name.length > 17 ? `${name.slice(0, 14)}...` : name;

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 15px Sans";
    ctx.fillText(`#${l.id} ${shortName}`, x + 10, y + 162);

    ctx.fillStyle = "#f8d66d";
    ctx.font = "bold 14px Sans";
    ctx.fillText(`x${l.quantity} • ${Number(l.price || 0).toLocaleString()} K`, x + 10, y + 184);
  }

  return {
    attachment: canvas.toBuffer("image/png"),
    name: "market-preview.png",
  };
}

// ====== MAIN ENTRY ======
module.exports.run = async ({ message }) => {
  const userId = message.author.id;

  const menu = new StringSelectMenuBuilder()
    .setCustomId("mode_select")
    .setPlaceholder("📦 Chọn chế độ hiển thị")
    .addOptions([
      { label: "🛍️ Shop vật phẩm", value: "shop" },
      { label: "💸 Chợ người chơi", value: "market" },
    ]);

  const msg = await message.channel.send({
    embeds: [new EmbedBuilder().setColor("#00B2FF").setTitle("🏪 Hệ thống Shop & Chợ Pokemon").setDescription("Chọn một chế độ bên dưới để mua hoặc giao dịch.")],
    components: [new ActionRowBuilder().addComponents(menu)],
  });

  const collector = msg.createMessageComponentCollector({ time: 15 * 60 * 1000 });
  collector.on("collect", async (i) => {
    if (i.user.id !== userId) return i.reply({ ephemeral: true, content: "⚠️ Menu này không thuộc về bạn." });
    const value = i.values[0];
    await i.deferUpdate().catch(() => {});
    if (value === "shop") return renderShop(message, userId);
    if (value === "market") return renderMarket(message, userId);
  });
};

// ===================== SHOP =====================
async function renderShop(message, userId) {
  const [items] = await pool.query("SELECT id, name, description, price, emoji FROM items ORDER BY id");
  if (!items.length) return message.channel.send("❌ Shop hiện đang trống.");

  const perPage = MAX_SELECT_OPTIONS;
  const totalPages = Math.ceil(items.length / perPage);
  let page = 1;

  const buildShopView = (currentPage) => {
    const start = (currentPage - 1) * perPage;
    const pageItems = items.slice(start, start + perPage);

    const shopMenu = new StringSelectMenuBuilder()
      .setCustomId("shop_select")
      .setPlaceholder("🛒 Chọn vật phẩm muốn mua")
      .addOptions(
        pageItems.map((it) => {
          const emoji = getSafeComponentEmoji(it.emoji, message.guild);
          return {
            label: `${withEmojiName(it.name, it.emoji)}`,
            description: `${it.description || "Không có mô tả"} — ${it.price.toLocaleString()}`.slice(0, 100),
            value: String(it.id),
            ...(emoji ? { emoji } : {}),
          };
        })
      );

    const components = [new ActionRowBuilder().addComponents(shopMenu)];
    if (totalPages > 1) {
      const nav = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("shop_prev").setLabel("⏮️ Trước").setStyle(ButtonStyle.Secondary).setDisabled(currentPage === 1),
        new ButtonBuilder().setCustomId("shop_next").setLabel("⏭️ Sau").setStyle(ButtonStyle.Secondary).setDisabled(currentPage === totalPages)
      );
      components.push(nav);
    }

    const embed = new EmbedBuilder()
      .setColor("#00FFB2")
      .setTitle("🎯 SHOP VẬT PHẨM")
      .setDescription("Chọn vật phẩm muốn mua bằng menu bên dưới.")
      .setFooter({ text: `Trang ${currentPage}/${totalPages} • Tổng vật phẩm: ${items.length}` });

    return { embed, components };
  };

  const view = buildShopView(page);
  const shopMsg = await message.channel.send({
    embeds: [view.embed],
    components: view.components,
  });

  const collector = shopMsg.createMessageComponentCollector({ time: 15 * 60 * 1000 });

  collector.on("collect", async (i) => {
    if (i.user.id !== userId) return i.reply({ ephemeral: true, content: "⚠️ Menu này không thuộc về bạn." });

    if (i.customId === "shop_prev" || i.customId === "shop_next") {
      page += i.customId === "shop_next" ? 1 : -1;
      if (page < 1) page = 1;
      if (page > totalPages) page = totalPages;
      const nextView = buildShopView(page);
      return i.update({ embeds: [nextView.embed], components: nextView.components });
    }

    const itemId = parseInt(i.values[0]);
    const [[item]] = await pool.query("SELECT * FROM items WHERE id = ?", [itemId]);
    if (!item) return i.reply({ ephemeral: true, content: "❌ Vật phẩm không tồn tại." });

    const qtyMenu = new StringSelectMenuBuilder()
      .setCustomId("shop_qty")
      .setPlaceholder(`🔢 Chọn số lượng mua cho ${item.name}`)
      .addOptions(
        Array.from({ length: 10 }, (_, i) => ({
          label: `×${i + 1}`,
          description: `Mua ${i + 1} — ${(item.price * (i + 1)).toLocaleString()} <:kcoin:1364986184119353456>`,
          value: String(i + 1),
        }))
      );

    await i.reply({
      ephemeral: true,
      content: `🛍️ Bạn đang mua **${withEmojiName(item.name, item.emoji)}**. Hãy chọn số lượng:`,
      embeds: [
        new EmbedBuilder()
          .setColor("#00FFB2")
          .setTitle(`${withEmojiName(item.name, item.emoji)}`)
          .setDescription(`${item.description || "Không có mô tả"}\nGiá: **${Number(item.price || 0).toLocaleString()} <:kcoin:1364986184119353456>**`)
          .setThumbnail(getItemPreviewImage(item.name)),
      ],
      components: [new ActionRowBuilder().addComponents(qtyMenu)],
    });

    const replyMsg = await i.fetchReply();
    const qtyCollector = replyMsg.createMessageComponentCollector({ time: 900 * 1000 });

    qtyCollector.on("collect", async (q) => {
      if (q.user.id !== userId) return q.reply({ ephemeral: true, content: "⚠️ Không phải menu của bạn." });

      const qty = parseInt(q.values[0]);
      const total = item.price * qty;
      const money = await getMoney(userId);

      if (money < total) return q.reply({ ephemeral: true, content: `❌ Không đủ tiền (${money}/${total}).` });

      await pool.query("UPDATE users SET money = money - ? WHERE user_id = ?", [total, userId]);
      await addUserItem(userId, item.name, qty);

      await q.reply({
        ephemeral: true,
        embeds: [
          new EmbedBuilder()
            .setColor("#00FF9C")
            .setTitle("Mua thành công")
            .setDescription(`**${qty}× ${withEmojiName(item.name, item.emoji)}**\nGiá: **${total.toLocaleString()} <:kcoin:1364986184119353456>**`)
            .setThumbnail(getItemPreviewImage(item.name)),
        ],
      });
      qtyCollector.stop();
    });
  });
}

// ===================== MARKET =====================
async function renderMarket(message, userId) {
  const [listings] = await pool.query(`
    SELECT 
      ml.id, ml.seller_id, ml.item_name, ml.price, ml.quantity, ml.sold,
      CASE
        WHEN ml.item_name LIKE 'Pkm:%' THEN COALESCE(pc.emoji, '🐾')
        ELSE COALESCE(it.emoji, '💠')
      END AS emoji,
      CASE
        WHEN ml.item_name LIKE 'Pkm:%' THEN COALESCE(pc.image_url, NULL)
        ELSE NULL
      END AS preview_image
    FROM market_listings ml
    LEFT JOIN (
      SELECT pokemon_name, MAX(emoji) AS emoji, MAX(image_url) AS image_url
      FROM pokemon_catalog
      GROUP BY pokemon_name
    ) pc
      ON REPLACE(ml.item_name, 'Pkm:', '') = pc.pokemon_name
    LEFT JOIN items it 
      ON ml.item_name = it.name
    WHERE ml.sold = 0
    ORDER BY ml.id DESC
  `);

  const dedupListings = [...new Map((listings || []).map((l) => [l.id, l])).values()];

  if (!dedupListings.length) {
    const embed = new EmbedBuilder().setColor("#FFD93D").setTitle("🏪 Chợ người chơi").setDescription("📭 Hiện chưa có món nào đang được bán.\n\nBạn có thể đăng bán vật phẩm hoặc Pokémon của mình bằng menu bên dưới.");

    const menu = new StringSelectMenuBuilder()
      .setCustomId("market_action")
      .setPlaceholder("Chọn hành động")
      .addOptions([
        { label: "💸 Đăng bán vật phẩm", value: "sell_item" },
        { label: "🧬 Đăng bán Pokémon", value: "sell_pkm" },
      ]);

    const msg = await message.channel.send({
      embeds: [embed],
      components: [new ActionRowBuilder().addComponents(menu)],
    });

    const collector = msg.createMessageComponentCollector({ time: 15 * 60 * 1000 });
    collector.on("collect", async (i) => {
      if (i.user.id !== userId) return i.reply({ ephemeral: true, content: "⚠️ Menu này không thuộc về bạn." });
      const value = i.values[0];
      await i.deferUpdate().catch(() => {});
      if (value === "sell_item") return sellItem(i, userId);
      if (value === "sell_pkm") return sellPokemon(i, userId);
    });
    return;
  }

  const perPage = 10;
  let page = 1;
  const totalPages = Math.ceil(dedupListings.length / perPage);

  async function renderPage(page) {
    const start = (page - 1) * perPage;
    const current = dedupListings.slice(start, start + perPage);

    const desc = current
      .map((l) => {
        const name = l.item_name.replace("Pkm:", "");
        return `ID #${l.id}: **${withEmojiName(name, l.emoji)} ×${l.quantity} — ${l.price.toLocaleString()} <:kcoin:1364986184119353456>**`;
      })
      .join("\n");

    const summaryEmbed = new EmbedBuilder()
      .setColor("#FFD93D")
      .setTitle("🏪 Chợ người chơi")
      .setDescription(desc)
      .setFooter({ text: `Trang ${page}/${totalPages}` });

    const previewBoard = await createMarketPreviewBoard(current).catch(() => null);
    const files = [];
    if (previewBoard) {
      summaryEmbed.setImage("attachment://market-preview.png");
      files.push(previewBoard);
    }

    const navButtons = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("prev_page")
        .setLabel("⏮️ Trước")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 1),
      new ButtonBuilder()
        .setCustomId("next_page")
        .setLabel("⏭️ Sau")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === totalPages)
    );

    const menu = new StringSelectMenuBuilder()
      .setCustomId("market_action")
      .setPlaceholder("Chọn hành động")
      .addOptions([
        { label: "🛒 Mua vật phẩm/Pokémon", value: "buy" },
        { label: "💸 Đăng bán vật phẩm", value: "sell_item" },
        { label: "🧬 Đăng bán Pokémon", value: "sell_pkm" },
        { label: "❌ Gỡ món đang bán", value: "remove" },
      ]);

    return { embeds: [summaryEmbed], components: [new ActionRowBuilder().addComponents(menu), navButtons], current, files };
  }

  let { embeds, components, current, files } = await renderPage(page);
  const msg = await message.channel.send({ embeds, components, files });

  const collector = msg.createMessageComponentCollector({ time: 15 * 60 * 1000 });

  collector.on("collect", async (i) => {
    if (i.user.id !== userId) return i.reply({ ephemeral: true, content: "⚠️ Menu này không thuộc về bạn." });

    if (i.customId === "prev_page" || i.customId === "next_page") {
      page += i.customId === "next_page" ? 1 : -1;
      const pageData = await renderPage(page);
      current = pageData.current;
      return i.update({ embeds: pageData.embeds, components: pageData.components, files: pageData.files || [] });
    }

    const value = i.values?.[0];
    if (value === "buy") return buyMarket(i, userId, current);
    if (value === "remove") return removeListing(i, userId, current);
    if (value === "sell_item") return sellItem(i, userId);
    if (value === "sell_pkm") return sellPokemon(i, userId);
  });

  collector.on("end", async () => {
    try {
      const endedEmbed = EmbedBuilder.from(msg.embeds[0]);
      endedEmbed.setFooter({
        text: `${endedEmbed.data.footer?.text || ""} • ⏰ Menu đã hết hạn, dùng lại lệnh /kmarket.`,
      });
      await msg.edit({ embeds: [endedEmbed], components: [] });
    } catch {}
  });
}

// ===================== BUY MARKET =====================
async function buyMarket(i, userId, currentList) {
  const list = [...new Map((currentList || []).map((l) => [l.id, l])).values()];
  if (!list.length) return i.reply({ ephemeral: true, content: "❌ Không có món nào trong trang này để mua." });

  const options = list.slice(0, MAX_SELECT_OPTIONS).map((l, idx) => {
    const emoji = getSafeComponentEmoji(l.emoji, i.guild);
    return {
      label: `${l.item_name.replace("Pkm:", "")} ×${l.quantity}`,
      description: `${l.price.toLocaleString()} <:kcoin:1364986184119353456> • ID #${l.id}`,
      value: `${l.id}|${idx}`,
      ...(emoji ? { emoji } : {}),
    };
  });

  const menu = new StringSelectMenuBuilder()
    .setCustomId("market_buy")
    .setPlaceholder("🛒 Chọn món bạn muốn mua trong trang này")
    .addOptions(options);

  await i.reply({
    ephemeral: true,
    content: "Chọn món bạn muốn mua trong trang này:",
    components: [new ActionRowBuilder().addComponents(menu)],
  });

  const replyMsg = await i.fetchReply();
  const collector = replyMsg.createMessageComponentCollector({ time: 900 * 1000 });

  collector.on("end", () => replyMsg.edit({ components: [], content: "⏰ Menu này đã hết hạn, vui lòng mở lại lệnh." }).catch(() => {}));

  collector.on("collect", async (x) => {
    if (x.user.id !== userId) return x.reply({ ephemeral: true, content: "⚠️ Không phải menu của bạn." });

    const id = parseInt(String(x.values[0]).split("|")[0]);
    const item = list.find((l) => l.id === id);
    if (!item) return x.reply({ ephemeral: true, content: "❌ Mục này không tồn tại trong trang này." });

    const preview = await getListingPreviewImage(item);

    // 🧱 Chặn mua hàng của chính mình
    if (item.seller_id === userId) return x.reply({ ephemeral: true, content: "❌ Bạn không thể mua món do chính bạn đăng bán." });

    const [[exists]] = await pool.query("SELECT * FROM market_listings WHERE id = ? AND sold = 0", [id]);
    if (!exists) return x.reply({ ephemeral: true, content: "⚠️ Món này đã được mua hoặc gỡ." });

    const money = await getMoney(userId);
    if (money < item.price) return x.reply({ ephemeral: true, content: "❌ Không đủ tiền để mua món này." });

    await pool.query("UPDATE market_listings SET sold = 1 WHERE id = ?", [id]);
    const tax = Math.floor(item.price * 0.025);
    const netGain = item.price - tax;

    await pool.query("UPDATE users SET money = money - ? WHERE user_id = ?", [item.price, userId]);
    await pool.query("UPDATE users SET money = money + ? WHERE user_id = ?", [netGain, item.seller_id]);

    if (item.item_name.startsWith("Pkm:")) {
      const name = item.item_name.slice(4);
      await addPokemonToUser(userId, name);
    } else {
      await pool.query("INSERT INTO user_items (user_id,item_name,quantity) VALUES (?,?,?) ON DUPLICATE KEY UPDATE quantity = quantity + ?", [userId, item.item_name, item.quantity, item.quantity]);
    }

    await x.reply({
      ephemeral: true,
      embeds: [
        new EmbedBuilder()
          .setColor("#00FF9C")
          .setTitle("Mua thành công")
          .setDescription(
            `${item.item_name.startsWith("Pkm:") ? "🧬 Pokemon" : "🧰 Vật phẩm"}\n` +
              `**${withEmojiName(item.item_name.replace("Pkm:", ""), item.emoji)} ×${item.quantity}**\n` +
              `Giá: **${item.price.toLocaleString()} <:kcoin:1364986184119353456>**`
          )
          .setThumbnail(preview),
      ],
    });
  });
}

// ===================== REMOVE LISTING =====================
async function removeListing(i, userId, currentList) {
  const list = (currentList || []).filter((x) => x.seller_id === userId);
  if (!list.length) return i.reply({ ephemeral: true, content: "❌ Bạn không có món nào ở trang này để gỡ." });

  const menu = new StringSelectMenuBuilder()
    .setCustomId("remove_listing")
    .setPlaceholder("Chọn món để gỡ khỏi chợ")
    .addOptions(
      list.slice(0, MAX_SELECT_OPTIONS).map((l) => {
        const emoji = getSafeComponentEmoji(l.emoji, i.guild);
        return {
          label: `${l.item_name.replace("Pkm:", "")} ×${l.quantity}`,
          description: `${l.price.toLocaleString()} <:kcoin:1364986184119353456> • ID #${l.id}`,
          value: String(l.id),
          ...(emoji ? { emoji } : {}),
        };
      })
    );

  await i.reply({
    ephemeral: true,
    content: "Chọn món bạn muốn gỡ khỏi trang này:",
    components: [new ActionRowBuilder().addComponents(menu)],
  });

  const replyMsg = await i.fetchReply();
  const collector = replyMsg.createMessageComponentCollector({ time: 900 * 1000 });

  collector.on("end", () => replyMsg.edit({ components: [], content: "⏰ Menu này đã hết hạn, vui lòng mở lại lệnh." }).catch(() => {}));

  collector.on("collect", async (x) => {
    if (x.user.id !== userId) return x.reply({ ephemeral: true, content: "⚠️ Không phải menu của bạn." });

    const id = parseInt(x.values[0]);
    const item = list.find((l) => l.id === id);
    if (!item) return x.reply({ ephemeral: true, content: "❌ Món này không tồn tại trong trang này." });

    const [lock] = await pool.query("DELETE FROM market_listings WHERE id = ? AND sold = 0", [id]);
    if (lock.affectedRows === 0) return x.reply({ ephemeral: true, content: "⚠️ Món này đã được mua hoặc gỡ bởi người khác." });

    if (item.item_name.startsWith("Pkm:")) {
      const name = item.item_name.slice(4);
      await addPokemonToUser(userId, name);
    } else {
      await pool.query("INSERT INTO user_items (user_id,item_name,quantity) VALUES (?,?,?) ON DUPLICATE KEY UPDATE quantity = quantity + ?", [userId, item.item_name, item.quantity, item.quantity]);
    }

    await x.reply({
      ephemeral: true,
      content: `✅ Đã gỡ **${withEmojiName(item.item_name.replace("Pkm:", ""), item.emoji)} ×${item.quantity}** khỏi chợ và hoàn về túi đồ!`,
    });
  });
}

// ===================== SELL ITEM =====================
async function sellItem(interaction, userId) {
  const [items] = await pool.query(
    `SELECT ui.item_name, SUM(ui.quantity) AS quantity, MAX(it.emoji) AS emoji
     FROM user_items ui
     LEFT JOIN items it ON ui.item_name = it.name
     WHERE ui.user_id = ? AND ui.quantity > 0
     GROUP BY ui.item_name
     HAVING SUM(ui.quantity) > 0
     ORDER BY ui.item_name`,
    [userId]
  );
  if (!items.length)
    return respondInteraction(interaction, {
      ephemeral: true,
      content: "❌ Bạn không có vật phẩm nào để đăng bán.",
    });

  const select = new StringSelectMenuBuilder()
    .setCustomId("sel_item_sell")
    .setPlaceholder("🛍️ Chọn vật phẩm muốn đăng bán")
    .addOptions(
      items.slice(0, MAX_SELECT_OPTIONS).map((it) => {
        const emoji = getSafeComponentEmoji(it.emoji, interaction.guild);
        return {
          label: `${it.item_name} (${it.quantity})`,
          value: String(it.item_name),
          ...(emoji ? { emoji } : {}),
        }; 
      })
    );

  const replyMsg = await respondInteraction(interaction, {
    ephemeral: true,
    content: "Chọn vật phẩm bạn muốn đăng bán:",
    components: [new ActionRowBuilder().addComponents(select)],
    embeds: [
      new EmbedBuilder().setColor("#00B2FF").setTitle("💸 Đăng bán vật phẩm").setDescription("Chọn vật phẩm từ túi đồ của bạn."),
    ],
  });

  const collector = replyMsg.createMessageComponentCollector({ time: 900 * 1000 });

  collector.on("collect", async (i) => {
    if (i.user.id !== userId) return i.reply({ ephemeral: true, content: "⚠️ Không phải menu của bạn." });
    const name = i.values[0];
    const selectedItem = items.find((x) => x.item_name === name);
    const selectedName = withEmojiName(name, selectedItem?.emoji);

    const modal = new ModalBuilder()
      .setCustomId(`sell_item_modal`)
      .setTitle(`Đăng bán ${selectedName}`)
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("qty").setLabel("Số lượng muốn bán").setPlaceholder("VD: 5").setStyle(TextInputStyle.Short).setRequired(true)), new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("price").setLabel("Giá mỗi đơn vị (<:kcoin:1364986184119353456>)").setPlaceholder("VD: 1000").setStyle(TextInputStyle.Short).setRequired(true)));

    await i.showModal(modal);
    const submitted = await i.awaitModalSubmit({ filter: (m) => m.user.id === userId, time: 900 * 1000 }).catch(() => null);
    if (!submitted) return;

    const qty = Math.max(1, parseInt(submitted.fields.getTextInputValue("qty")) || 0);
    const price = Math.max(1, parseInt(submitted.fields.getTextInputValue("price")) || 0);

    const [[inv]] = await pool.query("SELECT quantity FROM user_items WHERE user_id = ? AND item_name = ?", [userId, name]);
    if (!inv || inv.quantity < qty)
      return submitted.reply({
        ephemeral: true,
        content: "❌ Bạn không đủ vật phẩm để đăng bán.",
      });

    await pool.query("UPDATE user_items SET quantity = quantity - ? WHERE user_id = ? AND item_name = ?", [qty, userId, name]);
    await pool.query("INSERT INTO market_listings (seller_id, item_name, price, quantity, sold) VALUES (?,?,?,?,0)", [userId, name, price, qty]);

    await submitted.reply({
      ephemeral: true,
      content: `✅ Đã đăng bán **${qty}× ${selectedName}** với giá **${price.toLocaleString()} <:kcoin:1364986184119353456>** mỗi đơn vị!`,
    });
  });
}

// ===================== SELL POKEMON =====================
async function sellPokemon(interaction, userId) {
  const [pkm] = await pool.query(
    `
    SELECT 
      pokemon_inventory.id AS inv_id,
      pokemon_inventory.pokemon_name,
      pokemon_inventory.rarity,
      pc.emoji
    FROM pokemon_inventory
    LEFT JOIN pokemon_catalog pc 
      ON pokemon_inventory.pokemon_name = pc.pokemon_name
    WHERE pokemon_inventory.user_id = ?
    LIMIT 25
  `,
    [userId]
  );

  if (!pkm.length)
    return respondInteraction(interaction, {
      ephemeral: true,
      content: "❌ Bạn không có Pokémon nào để đăng bán.",
    });

  const select = new StringSelectMenuBuilder()
    .setCustomId("sel_pkm_sell")
    .setPlaceholder("🧬 Chọn Pokémon muốn đăng bán")
    .addOptions(
      pkm.map((p) => {
        const emoji = getSafeComponentEmoji(p.emoji, interaction.guild);
        return {
          label: `${p.pokemon_name} (${p.rarity})`,
          value: String(p.inv_id),
          ...(emoji ? { emoji } : {}),
        };
      })
    );

  const replyMsg = await respondInteraction(interaction, {
    ephemeral: true,
    content: "Chọn Pokémon bạn muốn đăng bán:",
    components: [new ActionRowBuilder().addComponents(select)],
    embeds: [new EmbedBuilder().setColor("#7bd389").setTitle("🧬 Đăng bán Pokémon").setDescription("Chọn Pokémon muốn đưa lên chợ.")],
  });
  const collector = replyMsg.createMessageComponentCollector({ time: 60 * 1000 });

  collector.on("collect", async (i) => {
    if (i.user.id !== userId) return i.reply({ ephemeral: true, content: "⚠️ Không phải menu của bạn." });
    const id = parseInt(i.values[0]);
    const selected = pkm.find((p) => Number(p.inv_id) === id);

    const [[poke]] = await pool.query("SELECT pokemon_name FROM pokemon_inventory WHERE id = ? AND user_id = ?", [id, userId]);
    if (!poke)
      return i.reply({
        ephemeral: true,
        content: "❌ Pokémon này không tồn tại hoặc không thuộc về bạn.",
      });

    const displayName = withEmojiName(poke.pokemon_name, selected?.emoji);

    const modal = new ModalBuilder()
      .setCustomId("sell_pkm_modal")
      .setTitle(`Đăng bán ${displayName}`)
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("price").setLabel("Giá bán (<:kcoin:1364986184119353456>)").setPlaceholder("VD: 50000").setStyle(TextInputStyle.Short).setRequired(true)));

    await i.showModal(modal);
    const submitted = await i.awaitModalSubmit({ filter: (m) => m.user.id === userId, time: 60 * 1000 }).catch(() => null);
    if (!submitted) return;

    const price = Math.max(1, parseInt(submitted.fields.getTextInputValue("price")) || 0);
    await pool.query("DELETE FROM pokemon_inventory WHERE id = ? AND user_id = ?", [id, userId]);
    await pool.query("INSERT INTO market_listings (seller_id, item_name, price, quantity, sold) VALUES (?,?,?,1,0)", [userId, `Pkm:${poke.pokemon_name}`, price]);

    await submitted.reply({
      ephemeral: true,
      content: `✅ Đã đăng bán **${displayName}** với giá **${price.toLocaleString()} <:kcoin:1364986184119353456>**!`,
    });
  });
}
