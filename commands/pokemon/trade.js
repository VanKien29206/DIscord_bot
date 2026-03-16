// ===============================================
// trade.js — Giao dịch Pokémon / Kcoin (v3.7 có timeout footer)
// ===============================================
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require("discord.js");
const pool = require("../../db");

module.exports.config = {
  name: "trade",
  aliases: ["ktrade"],
  title: "Trao đổi Pokemon / Kcoin",
  description: "Giao dịch Pokemon giữa hai người chơi.",
  usages: "ktrade @user",
  hasPermission: 0,
  coolDowns: 10,
};

// =============== ENTRY ===============
module.exports.run = async ({ message }) => {
  const userA = message.author;
  const userB = message.mentions.users.first();

  if (!userB || userB.bot) return message.reply("❌ Tag 1 người chơi thật để giao dịch: `ktrade @user`");

  // gửi lời mời xác nhận công khai
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`trade_accept_${userA.id}_${userB.id}`).setLabel("✅ Đồng ý").setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`trade_decline_${userA.id}_${userB.id}`).setLabel("❌ Từ chối").setStyle(ButtonStyle.Danger));

  const invite = await message.channel.send({
    content: `<@${userB.id}>`,
    embeds: [new EmbedBuilder().setColor("#FFD93D").setTitle("⚠️ Lời mời giao dịch Pokemon / Kcoin").setDescription(`**${userA.username}** muốn giao dịch với bạn.\nNhấn ✅ để bắt đầu hoặc ❌ để từ chối.`)],
    components: [row],
  });

  const collector = invite.createMessageComponentCollector({ time: 15 * 60 * 1000 });

  collector.on("collect", async (i) => {
    const [prefix, action, aId, bId] = i.customId.split("_");
    if (prefix !== "trade" || aId !== userA.id || bId !== userB.id) return;

    if (i.user.id !== userB.id)
      return i.reply({
        ephemeral: true,
        content: "⚠️ Chỉ người được mời mới có thể bấm nút này.",
      });

    if (action === "decline") {
      collector.stop("declined");
      return i.update({
        embeds: [new EmbedBuilder().setColor("#FF5555").setTitle("❌ Lời mời bị từ chối").setDescription(`${userB.username} đã từ chối giao dịch.`)],
        components: [],
      });
    }

    if (action === "accept") {
      collector.stop("accepted");
      await i.update({
        embeds: [new EmbedBuilder().setColor("#66FF99").setTitle("✅ Lời mời được chấp nhận").setDescription(`Giao dịch giữa **${userA.username}** và **${userB.username}** bắt đầu!`)],
        components: [],
      });
      startTradeUI(message, userA, userB);
    }
  });

  collector.on("end", async (_, reason) => {
    if (reason !== "accepted" && reason !== "declined") {
      const expired = EmbedBuilder.from(invite.embeds[0]).setFooter({ text: "⏰ Lời mời giao dịch đã hết hạn." });
      await invite.edit({ embeds: [expired], components: [] }).catch(() => {});
    }
  });
};

// =============== MAIN TRADE UI ===============
async function startTradeUI(message, userA, userB) {
  const state = {
    A: { pkms: [], coins: 0, confirmed: false },
    B: { pkms: [], coins: 0, confirmed: false },
  };

  const embed = new EmbedBuilder()
    .setColor("#00B2FF")
    .setTitle("🤝 GIAO DỊCH POKÉMON / KCOIN")
    .setDescription(`**${userA}** ↔ **${userB}**\nCả hai cần **✅ Xác nhận** để hoàn tất giao dịch.`)
    .addFields({ name: `🎒 ${userA.username}`, value: "_Chưa chọn_", inline: true }, { name: `🎒 ${userB.username}`, value: "_Chưa chọn_", inline: true }, { name: "Trạng thái", value: "⏳ Chưa ai xác nhận", inline: false });

  const rowA = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("pick_A").setLabel(`🧩 Chọn Pokémon (${userA.username})`).setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId("coin_A").setLabel("💰 Kcoin (A)").setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId("confirm_A").setLabel("✅ Xác nhận (A)").setStyle(ButtonStyle.Success));

  const rowB = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("pick_B").setLabel(`🧩 Chọn Pokémon (${userB.username})`).setStyle(ButtonStyle.Primary), new ButtonBuilder().setCustomId("coin_B").setLabel("💰 Kcoin (B)").setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId("confirm_B").setLabel("✅ Xác nhận (B)").setStyle(ButtonStyle.Success));

  const cancelRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("cancel_trade").setLabel("❌ Hủy").setStyle(ButtonStyle.Danger));

  const tradeMsg = await message.channel.send({
    embeds: [embed],
    components: [rowA, rowB, cancelRow],
  });

  const collector = tradeMsg.createMessageComponentCollector({
    time: 10 * 60 * 1000,
    idle: 5 * 60 * 1000,
  });

  collector.on("collect", async (i) => {
    if (![userA.id, userB.id].includes(i.user.id)) return i.reply({ ephemeral: true, content: "⚠️ Đây không phải giao dịch của bạn." });

    const side = i.customId.endsWith("_A") ? "A" : i.customId.endsWith("_B") ? "B" : null;
    if ((side === "A" && i.user.id !== userA.id) || (side === "B" && i.user.id !== userB.id)) return i.reply({ ephemeral: true, content: "⚠️ Bạn không thể thao tác phần của người khác." });

    if (i.customId === "cancel_trade") {
      collector.stop("cancel");
      const cancelEmbed = EmbedBuilder.from(embed).setFooter({ text: "❌ Giao dịch đã bị hủy." });
      return tradeMsg.edit({
        embeds: [cancelEmbed],
        components: [],
      });
    }

    if (i.customId.startsWith("pick_")) return openPickPokemon(i, side, { user: side === "A" ? userA : userB, state, tradeMsg, embed, userA, userB });

    if (i.customId.startsWith("coin_")) return openCoinFlow(i, side, { user: side === "A" ? userA : userB, state, tradeMsg, embed, userA, userB });

    if (i.customId.startsWith("confirm_")) {
      state[side].confirmed = true;
      await i.reply({ ephemeral: true, content: "✅ Bạn đã xác nhận. Chờ đối phương..." });
      await refreshEmbed(tradeMsg, embed, userA, userB, state);

      if (state.A.confirmed && state.B.confirmed) {
        const err = await validateBoth(userA, userB, state);
        if (err) {
          await tradeMsg.reply(`❌ ${err}`);
          state.A.confirmed = false;
          state.B.confirmed = false;
          await refreshEmbed(tradeMsg, embed, userA, userB, state);
          return;
        }

        await commitTrade(userA, userB, state);
        const summary = buildSummaryEmbed(userA, userB, state);
        await tradeMsg.edit({ embeds: [summary], components: [] });
        collector.stop("done");
      }
    }
  });

  collector.on("end", async (_, reason) => {
    if (reason !== "done" && reason !== "cancel") {
      const ended = EmbedBuilder.from(embed).setFooter({ text: "⏰ Giao dịch đã hết thời gian." });
      await tradeMsg.edit({ embeds: [ended], components: [] }).catch(() => {});
    }
  });
}

// =============== OPEN PICK POKEMON ===============
async function openPickPokemon(i, side, context) {
  const { user, state, tradeMsg, embed, userA, userB } = context;

  try {
    await i.deferReply({ flags: 64 });

    // Fetch user's Pokemon
    const [rows] = await pool.query("SELECT id, pokemon_name, rarity FROM pokemon_inventory WHERE user_id = ? LIMIT 50", [user.id]);

    if (rows.length === 0) {
      return i.editReply("❌ Bạn không có Pokémon nào để giao dịch.");
    }

    // Create select menu
    const options = rows.slice(0, 25).map((row) => ({
      label: `${row.pokemon_name} (${row.rarity.toUpperCase()})`,
      value: String(row.id),
    }));

    const selectMenu = new StringSelectMenuBuilder().setCustomId(`select_pkm_${side}_${Date.now()}`).setPlaceholder("Chọn Pokémon để giao dịch...").addOptions(options);

    const selectRow = new ActionRowBuilder().addComponents(selectMenu);

    const selectMsg = await i.editReply({
      content: "Chọn Pokémon bạn muốn giao dịch:",
      components: [selectRow],
    });

    const selectCollector = selectMsg.createMessageComponentCollector({
      time: 2 * 60 * 1000,
      max: 1,
    });

    selectCollector.on("collect", async (selectI) => {
      if (selectI.user.id !== user.id) {
        return selectI.reply({ flags: 64, content: "⚠️ Chỉ người chủ giao dịch mới có thể chọn." });
      }

      const pkm_id = selectI.values[0];
      const selected = rows.find((r) => String(r.id) === pkm_id);

      state[side].pkms.push(pkm_id);
      await selectI.reply({ flags: 64, content: `✅ Thêm Pokémon ${selected.pokemon_name} (${selected.rarity.toUpperCase()})` });
      await refreshEmbed(tradeMsg, embed, userA, userB, state);
    });

    selectCollector.on("end", () => {});
  } catch (error) {
    console.error("❌ Lỗi openPickPokemon:", error);
    await i.editReply("❌ Có lỗi xảy ra.").catch(() => {});
  }
}

// =============== OPEN COIN FLOW ===============
async function openCoinFlow(i, side, context) {
  const { user, state, tradeMsg, embed, userA, userB } = context;

  try {
    await i.showModal(
      new ModalBuilder()
        .setCustomId(`coin_modal_${side}_${Date.now()}`)
        .setTitle(`💰 Nhập Kcoin (${user.username})`)
        .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("coin_amount").setLabel("Số Kcoin (phải là số nguyên dương)").setStyle(TextInputStyle.Short).setRequired(true)))
    );

    const modalI = await i.awaitModalSubmit({ filter: (m) => m.user.id === user.id, time: 5 * 60 * 1000 });

    if (modalI.user.id !== user.id) return;

    const coinAmount = parseInt(modalI.fields.getTextInputValue("coin_amount"), 10);

    if (isNaN(coinAmount) || coinAmount <= 0) {
      return modalI.reply({ flags: 64, content: "❌ Vui lòng nhập một số nguyên dương." });
    }

    const [[{ money }]] = await pool.query("SELECT money FROM users WHERE user_id = ?", [user.id]);

    if (money < coinAmount) {
      return modalI.reply({ flags: 64, content: `❌ Bạn chỉ có ${money} Kcoin, không đủ ${coinAmount}.` });
    }

    state[side].coins = coinAmount;
    await modalI.reply({ flags: 64, content: `✅ Đã thêm ${coinAmount} Kcoin vào giao dịch.` });
    await refreshEmbed(tradeMsg, embed, userA, userB, state);
  } catch (error) {
    console.error("❌ Lỗi openCoinFlow:", error);
    await i.reply({ flags: 64, content: "❌ Có lỗi xảy ra." }).catch(() => {});
  }
}

// =============== REFRESH EMBED ===============
async function refreshEmbed(tradeMsg, embed, userA, userB, state) {
  try {
    const descA = state.A.pkms.length > 0 || state.A.coins > 0 ? `Pokemon: ${state.A.pkms.length} | Kcoin: ${state.A.coins}` : "_Chưa chọn_";
    const descB = state.B.pkms.length > 0 || state.B.coins > 0 ? `Pokemon: ${state.B.pkms.length} | Kcoin: ${state.B.coins}` : "_Chưa chọn_";

    const status = state.A.confirmed && state.B.confirmed ? "✅ Cả hai đã xác nhận (Đang xử lý...)" : state.A.confirmed ? "⏳ A xác nhận, chờ B..." : state.B.confirmed ? "⏳ B xác nhận, chờ A..." : "⏳ Chưa ai xác nhận";

    const updated = EmbedBuilder.from(embed).setFields({ name: `🎒 ${userA.username}`, value: descA, inline: true }, { name: `🎒 ${userB.username}`, value: descB, inline: true }, { name: "Trạng thái", value: status, inline: false });

    await tradeMsg.edit({ embeds: [updated] }).catch(() => {});
  } catch (error) {
    console.error("❌ Lỗi refreshEmbed:", error);
  }
}

// =============== VALIDATE BOTH ===============
async function validateBoth(userA, userB, state) {
  try {
    // Validate A
    if (state.A.coins > 0) {
      const [[{ money: moneyA }]] = await pool.query("SELECT money FROM users WHERE user_id = ?", [userA.id]);
      if (moneyA < state.A.coins) return `${userA.username} không đủ ${state.A.coins} Kcoin.`;
    }

    for (const pkm_id of state.A.pkms) {
      const [[check]] = await pool.query("SELECT id FROM pokemon_inventory WHERE id = ? AND user_id = ?", [pkm_id, userA.id]);
      if (!check) return `${userA.username} không sở hữu Pokémon được chọn.`;
    }

    // Validate B
    if (state.B.coins > 0) {
      const [[{ money: moneyB }]] = await pool.query("SELECT money FROM users WHERE user_id = ?", [userB.id]);
      if (moneyB < state.B.coins) return `${userB.username} không đủ ${state.B.coins} Kcoin.`;
    }

    for (const pkm_id of state.B.pkms) {
      const [[check]] = await pool.query("SELECT id FROM pokemon_inventory WHERE id = ? AND user_id = ?", [pkm_id, userB.id]);
      if (!check) return `${userB.username} không sở hữu Pokémon được chọn.`;
    }

    return null;
  } catch (error) {
    console.error("❌ Lỗi validateBoth:", error);
    return "❌ Có lỗi kiểm tra dữ liệu.";
  }
}

// =============== COMMIT TRADE ===============
async function commitTrade(userA, userB, state) {
  try {
    // Transfer Pokemon from A to B
    if (state.A.pkms.length > 0) {
      const ids = state.A.pkms.map(() => "id = ?").join(" OR ");
      await pool.query(`UPDATE pokemon_inventory SET user_id = ? WHERE (${ids}) AND user_id = ?`, [userB.id, ...state.A.pkms, userA.id]);
    }

    // Transfer Pokemon from B to A
    if (state.B.pkms.length > 0) {
      const ids = state.B.pkms.map(() => "id = ?").join(" OR ");
      await pool.query(`UPDATE pokemon_inventory SET user_id = ? WHERE (${ids}) AND user_id = ?`, [userA.id, ...state.B.pkms, userB.id]);
    }

    // Transfer Coins from A to B
    if (state.A.coins > 0) {
      await pool.query("UPDATE users SET money = money - ? WHERE user_id = ?", [state.A.coins, userA.id]);
      await pool.query("UPDATE users SET money = money + ? WHERE user_id = ?", [state.A.coins, userB.id]);
    }

    // Transfer Coins from B to A
    if (state.B.coins > 0) {
      await pool.query("UPDATE users SET money = money - ? WHERE user_id = ?", [state.B.coins, userB.id]);
      await pool.query("UPDATE users SET money = money + ? WHERE user_id = ?", [state.B.coins, userA.id]);
    }

    console.log(`✅ Giao dịch hoàn thành: ${userA.username} <-> ${userB.username}`);
  } catch (error) {
    console.error("❌ Lỗi commitTrade:", error);
    throw error;
  }
}

// =============== BUILD SUMMARY EMBED ===============
function buildSummaryEmbed(userA, userB, state) {
  const summary = new EmbedBuilder()
    .setColor("#66FF99")
    .setTitle("✅ GIAO DỊCH THÀNH CÔNG")
    .setDescription(`**${userA.username}** ↔ **${userB.username}**`)
    .addFields({ name: `📦 ${userA.username} nhận được`, value: `Pokemon: ${state.B.pkms.length} | Kcoin: ${state.B.coins}`, inline: true }, { name: `📦 ${userB.username} nhận được`, value: `Pokemon: ${state.A.pkms.length} | Kcoin: ${state.A.coins}`, inline: true })
    .setFooter({ text: "Giao dịch đã được hoàn tất." });

  return summary;
}
