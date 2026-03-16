const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, TextInputBuilder, ModalBuilder, TextInputStyle } = require("discord.js");
const pool = require("../db");

module.exports = {
  config: {
    name: "tx",
    title: "Game thần số học",
    description: "Chơi game tài xỉu",
    usages: "Chat ktx tại các kênh chat và đặt cược",
    hasPermission: 0,
  },

  async run({ client, message, args }) {
    const channelId = message.channel.id;

    const [gameRows] = await pool.query("SELECT * FROM tx_games WHERE channel_id = ?", [channelId]);
    const existingGame = gameRows[0];

    if (existingGame?.is_game_running) {
      if (existingGame.is_starting) {
        return message.reply("❌ Game đang chạy, vui lòng chờ kết quả!");
      }

      // Disable embed cũ
      if (existingGame.menu_message_id) {
        const oldMsg = await message.channel.messages.fetch(existingGame.menu_message_id).catch(() => null);
        if (oldMsg?.components?.[0]) {
          try {
            await oldMsg.edit({
              embeds: oldMsg.embeds,
              components: [createDisabledRow(oldMsg.components[0])],
            });
          } catch {}
        }
      }

      const bets = parseBets(existingGame.taixiu_bets);
      const embed = buildGameEmbed(bets, `⏳ **Thời gian còn lại: ${existingGame.time_left} giây**`);
      const row = buildBetButtons(channelId, existingGame.time_left <= 10);

      const sentMessage = await message.channel.send({
        content: "❌ Đang có một game tài xỉu chạy trong kênh này! Dùng embed dưới để tham gia:",
        embeds: [embed],
        components: [row],
      });

      // Chỉ cập nhật menu_message_id, KHÔNG đổi game_creator_id
      await pool.query("UPDATE tx_games SET menu_message_id = ? WHERE channel_id = ?", [sentMessage.id, channelId]);
      return;
    }

    // ===== TẠO GAME MỚI =====
    const embed = buildGameEmbed({}, "⏳ **Thời gian còn lại: 45 giây**");
    const row = buildBetButtons(channelId, false);
    const sentMessage = await message.channel.send({ embeds: [embed], components: [row] });

    await pool.query(
      `INSERT INTO tx_games (channel_id, is_game_running, is_starting, time_left, game_creator_id, taixiu_bets, menu_message_id)
       VALUES (?, TRUE, FALSE, 45, ?, '{}', ?)
       ON DUPLICATE KEY UPDATE is_game_running = TRUE, is_starting = FALSE, time_left = 45,
         game_creator_id = ?, taixiu_bets = '{}', menu_message_id = ?`,
      [channelId, message.author.id, sentMessage.id, message.author.id, sentMessage.id]
    );

    let timeLeft = 45;

    const countdownInterval = setInterval(async () => {
      try {
        timeLeft = Math.max(0, timeLeft - 5);
        await pool.query("UPDATE tx_games SET time_left = ? WHERE channel_id = ?", [timeLeft, channelId]);

        const [rows] = await pool.query(
          "SELECT is_starting, taixiu_bets, menu_message_id FROM tx_games WHERE channel_id = ?",
          [channelId]
        );

        if (!rows?.[0] || rows[0].is_starting) {
          clearInterval(countdownInterval);
          return;
        }

        const { taixiu_bets, menu_message_id } = rows[0];
        const bets = parseBets(taixiu_bets);
        const menuMsg = menu_message_id
          ? await message.channel.messages.fetch(menu_message_id).catch(() => null)
          : null;

        if (timeLeft <= 0) {
          clearInterval(countdownInterval);
          await pool.query("UPDATE tx_games SET is_starting = TRUE WHERE channel_id = ?", [channelId]);

          if (!menuMsg?.embeds?.[0]) {
            await pool.query("DELETE FROM tx_games WHERE channel_id = ?", [channelId]);
            await message.channel.send("❌ Lỗi hệ thống, game tài xỉu bị hủy!").catch(() => {});
            return;
          }

          await menuMsg.edit({
            embeds: [buildGameEmbed(bets, "⏳ **Đã bắt đầu game!**")],
            components: [createDisabledRow(menuMsg.components[0])],
          });
          await startGame(message.channel, client, channelId);
        } else if (menuMsg?.embeds?.[0]) {
          await menuMsg.edit({
            embeds: [buildGameEmbed(bets, `⏳ **Thời gian còn lại: ${timeLeft} giây**`)],
            components: [buildBetButtons(channelId, timeLeft <= 10)],
          });
        }
      } catch (error) {
        console.error(`Lỗi countdown kênh ${channelId}:`, error);
      }
    }, 5000);
  },

  async handleInteraction(interaction) {
    if (!interaction.isButton()) return;

    const customId = interaction.customId;
    if (!customId.startsWith("tx_")) return;

    const parts = customId.split("_");
    const choice = parts[1];
    const channelId = parts[2];

    const [gameRows] = await pool.query("SELECT * FROM tx_games WHERE channel_id = ?", [channelId]);
    const gameState = gameRows[0];

    if (!gameState) {
      return interaction.reply({ content: "❌ Không có game tài xỉu nào đang chạy!", ephemeral: true });
    }

    if (choice === "start") {
      if (!gameState.is_game_running) {
        return interaction.reply({ content: "❌ Không có game tài xỉu nào đang chạy!", ephemeral: true });
      }

      if (interaction.user.id !== gameState.game_creator_id) {
        return interaction.reply({ content: "❌ Chỉ người tạo game mới có thể bấm nút Start!", ephemeral: true });
      }

      if (gameState.time_left <= 10) {
        return interaction.reply({ content: "❌ Đã quá muộn để bấm Start! Game sẽ tự động chạy khi hết thời gian.", ephemeral: true });
      }

      try {
        await interaction.deferUpdate();
        await pool.query("UPDATE tx_games SET time_left = 0, is_starting = TRUE WHERE channel_id = ?", [channelId]);

        const menuMsg = gameState.menu_message_id
          ? await interaction.channel.messages.fetch(gameState.menu_message_id).catch(() => null)
          : null;

        if (!menuMsg?.embeds?.[0]) {
          await pool.query("DELETE FROM tx_games WHERE channel_id = ?", [channelId]);
          return interaction.followUp({ content: "❌ Lỗi hệ thống, game bị hủy!", ephemeral: true });
        }

        const bets = parseBets(gameState.taixiu_bets);
        await menuMsg.edit({
          embeds: [buildGameEmbed(bets, "⏳ **Đã bắt đầu game!**")],
          components: [createDisabledRow(menuMsg.components[0])],
        });
        await startGame(interaction.channel, interaction.client, channelId);
      } catch (error) {
        console.error(`Lỗi Start kênh ${channelId}:`, error);
        await pool.query("DELETE FROM tx_games WHERE channel_id = ?", [channelId]);
        await interaction.followUp({ content: "❌ Lỗi hệ thống khi bắt đầu game!", ephemeral: true }).catch(() => {});
      }
      return;
    }

    // Mở modal đặt cược
    const modal = new ModalBuilder()
      .setCustomId(`tx_bet_${choice}_${interaction.user.id}_${channelId}`)
      .setTitle(`ĐẶT CƯỢC - ${choice.toUpperCase()}`);

    const moneyInput = new TextInputBuilder()
      .setCustomId("bet_amount")
      .setLabel("SỐ TIỀN CƯỢC")
      .setStyle(TextInputStyle.Short)
      .setPlaceholder("Nhập số tiền (tối đa 1,000,000)")
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(moneyInput));
    await interaction.showModal(modal);
  },

  async handleModalSubmit(interaction) {
    if (!interaction.isModalSubmit()) return;
    if (!interaction.customId.startsWith("tx_bet_")) return;

    const parts = interaction.customId.split("_");
    // tx_bet_choice_userId_channelId
    const choice = parts[2];
    const channelId = parts[4];
    const userId = interaction.user.id;

    const [gameRows] = await pool.query("SELECT * FROM tx_games WHERE channel_id = ?", [channelId]);
    const gameState = gameRows[0];

    if (!gameState || !gameState.is_game_running || gameState.time_left <= 5 || gameState.is_starting) {
      return interaction.reply({
        content: "❌ Đã quá muộn để đặt cược! Game đã kết thúc, sắp kết thúc, hoặc đã bắt đầu.",
        ephemeral: true,
      });
    }

    const betAmount = parseInt(interaction.fields.getTextInputValue("bet_amount"));

    if (isNaN(betAmount) || betAmount <= 0) {
      return interaction.reply({
        content: "❌ Số tiền cược không hợp lệ! Vui lòng nhập số lớn hơn 0.",
        ephemeral: true,
      });
    }

    if (betAmount > 1000000) {
      return interaction.reply({
        content: "❌ Số tiền cược vượt quá giới hạn tối đa 1,000,000 <:kcoin:1364986184119353456>!",
        ephemeral: true,
      });
    }

    try {
      // Đảm bảo user tồn tại
      await pool.query(
        `INSERT INTO users (user_id, name, money, admin, daily_cooldown)
         VALUES (?, ?, 0, FALSE, 0)
         ON DUPLICATE KEY UPDATE name = VALUES(name)`,
        [userId, interaction.user.username]
      );

      const [userRows] = await pool.query("SELECT money FROM users WHERE user_id = ?", [userId]);
      const currentBalance = userRows[0]?.money || 0;

      if (currentBalance < betAmount) {
        return interaction.reply({
          content: `❌ Bạn không đủ tiền để đặt cược! Số dư hiện tại: **${currentBalance.toLocaleString("vi-VN")}** <:kcoin:1364986184119353456>`,
          ephemeral: true,
        });
      }

      // Trừ tiền + cập nhật cược
      await pool.query("UPDATE users SET money = money - ? WHERE user_id = ?", [betAmount, userId]);

      const taixiuBets = parseBets(gameState.taixiu_bets);
      if (!taixiuBets[userId]) {
        taixiuBets[userId] = { tai: 0, xiu: 0, chan: 0, le: 0 };
      }
      taixiuBets[userId][choice] += betAmount;

      await pool.query("UPDATE tx_games SET taixiu_bets = ? WHERE channel_id = ?", [JSON.stringify(taixiuBets), channelId]);

      // Quest progress
      const questCommand = interaction.client.commands.get("quest");
      if (questCommand?.updateQuestProgress) {
        await questCommand.updateQuestProgress(userId, 18, 1, interaction.channel);
      }

      // Cập nhật embed hiện tại
      if (gameState.menu_message_id) {
        const menuMsg = await interaction.channel.messages.fetch(gameState.menu_message_id).catch(() => null);
        if (menuMsg?.embeds?.[0]) {
          const embed = buildGameEmbed(taixiuBets, `⏳ **Thời gian còn lại: ${gameState.time_left} giây**`);
          await menuMsg.edit({ embeds: [embed] }).catch(() => {});
        }
      }

      const [updatedUser] = await pool.query("SELECT money FROM users WHERE user_id = ?", [userId]);
      const remainingBalance = updatedUser[0]?.money || 0;
      await interaction.reply({
        content: `Bạn đã đặt cược **${betAmount.toLocaleString("vi-VN")}** vào cửa **${choice.toUpperCase()}**! Số dư còn lại: **${remainingBalance.toLocaleString("vi-VN")}** <:kcoin:1364986184119353456>`,
        ephemeral: true,
      });
    } catch (error) {
      console.error(`Lỗi xử lý cược kênh ${channelId}:`, error);
      return interaction.reply({ content: "❌ Có lỗi xảy ra khi xử lý cược!", ephemeral: true });
    }
  },
};

// ========== HELPER FUNCTIONS ==========

function parseBets(raw) {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try { return JSON.parse(raw); } catch { return {}; }
}

function getTotalBet(bets, door) {
  return Object.values(bets).reduce((sum, b) => sum + (b[door] || 0), 0);
}

function buildGameEmbed(bets, timeText) {
  return new EmbedBuilder()
    .setTitle("<a:dado63:1365195761305915502> TÀI XỈU - ĐẶT CƯỢC <a:dado63:1365195761305915502>")
    .setDescription(
      "💰 **Tổng tiền cược hiện tại:**\n" +
      `**Tài**: ${getTotalBet(bets, "tai").toLocaleString("vi-VN")} <:kcoin:1364986184119353456>\n` +
      `**Xỉu**: ${getTotalBet(bets, "xiu").toLocaleString("vi-VN")} <:kcoin:1364986184119353456>\n` +
      `**Chẵn**: ${getTotalBet(bets, "chan").toLocaleString("vi-VN")} <:kcoin:1364986184119353456>\n` +
      `**Lẻ**: ${getTotalBet(bets, "le").toLocaleString("vi-VN")} <:kcoin:1364986184119353456>\n\n` +
      "**3 số giống nhau: Nhận lại x3 tiền cược!**\n" +
      timeText
    )
    .setColor("#FFD700")
    .setTimestamp();
}

function buildBetButtons(channelId, disableStart) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`tx_tai_${channelId}`).setLabel("Tài").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`tx_xiu_${channelId}`).setLabel("Xỉu").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`tx_chan_${channelId}`).setLabel("Chẵn").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`tx_le_${channelId}`).setLabel("Lẻ").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tx_start_${channelId}`).setLabel("Start").setStyle(ButtonStyle.Primary).setDisabled(disableStart),
  );
}

function createDisabledRow(componentRow) {
  return new ActionRowBuilder().addComponents(
    componentRow.components.map((btn) =>
      new ButtonBuilder().setCustomId(btn.customId).setLabel(btn.label).setStyle(btn.style).setDisabled(true)
    )
  );
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startGame(channel, client, channelId) {
  const [gameRows] = await pool.query("SELECT taixiu_bets FROM tx_games WHERE channel_id = ?", [channelId]);
  const taixiuBets = parseBets(gameRows[0]?.taixiu_bets);

  if (!gameRows[0] || Object.keys(taixiuBets).length === 0) {
    await channel.send("❌ Chưa có ai đặt cược để bắt đầu game!");
    await pool.query("DELETE FROM tx_games WHERE channel_id = ?", [channelId]);
    return;
  }

  const diceEmoji = client.emojis.cache.find((e) => e.name === "dicegif") || "🎲";
  const rollingMsg = await channel.send(`${diceEmoji} ${diceEmoji} ${diceEmoji}`);

  const dice1 = Math.floor(Math.random() * 6) + 1;
  const dice2 = Math.floor(Math.random() * 6) + 1;
  const dice3 = Math.floor(Math.random() * 6) + 1;
  const total = dice1 + dice2 + dice3;

  const DE = {
    1: "<:tx1:1365193553587736576>",
    2: "<:tx2:1365193567701569547>",
    3: "<:tx3:1365193579227779173>",
    4: "<:tx4:1365193591512764487>",
    5: "<:tx5:1365193603281846433>",
    6: "<:tx6:1365193616020082688>",
  };

  // Animation xúc xắc (await thay vì nested setTimeout)
  await delay(2000);
  await rollingMsg.edit(`${DE[dice1]} ${diceEmoji} ${diceEmoji}`).catch(() => {});
  await delay(1000);
  await rollingMsg.edit(`${DE[dice1]} ${DE[dice2]} ${diceEmoji}`).catch(() => {});
  await delay(1000);
  await rollingMsg.edit(`${DE[dice1]} ${DE[dice2]} ${DE[dice3]}`).catch(() => {});
  await delay(1000);

  const isTai = total >= 11 && total <= 17;
  const isXiu = total >= 4 && total <= 10;
  const isChan = total % 2 === 0;
  const isLe = total % 2 !== 0;
  const isBao = dice1 === dice2 && dice2 === dice3;

  const resultEmbed = new EmbedBuilder()
    .setTitle("<a:dado63:1365195761305915502> KẾT QUẢ TÀI XỈU <a:dado63:1365195761305915502>")
    .setDescription(
      `**Xúc xắc**: ${dice1} + ${dice2} + ${dice3} = ${total}\n` +
      `**Kết quả**: ${isBao ? "Nổ hũ" : `${isTai ? "Tài" : "Xỉu"} | ${isChan ? "Chẵn" : "Lẻ"}`}\n\n`
    )
    .setColor(isBao ? "#FFD700" : isTai ? "#00FF00" : "#FF0000")
    .setTimestamp();

  const winners = { tai: [], xiu: [], chan: [], le: [] };
  const baoWinners = [];

  for (const [uId, bets] of Object.entries(taixiuBets)) {
    const totalBet = (bets.tai || 0) + (bets.xiu || 0) + (bets.chan || 0) + (bets.le || 0);
    let totalWin = 0;

    if (isBao) {
      totalWin = totalBet * 3;
      baoWinners.push(`<@${uId}> (${totalBet.toLocaleString()} <:kcoin:1364986184119353456>)`);
    } else {
      if (bets.tai > 0 && isTai) {
        totalWin += bets.tai * 2;
        winners.tai.push(`<@${uId}> (${bets.tai.toLocaleString()} <:kcoin:1364986184119353456>)`);
      }
      if (bets.xiu > 0 && isXiu) {
        totalWin += bets.xiu * 2;
        winners.xiu.push(`<@${uId}> (${bets.xiu.toLocaleString()} <:kcoin:1364986184119353456>)`);
      }
      if (bets.chan > 0 && isChan) {
        totalWin += bets.chan * 2;
        winners.chan.push(`<@${uId}> (${bets.chan.toLocaleString()} <:kcoin:1364986184119353456>)`);
      }
      if (bets.le > 0 && isLe) {
        totalWin += bets.le * 2;
        winners.le.push(`<@${uId}> (${bets.le.toLocaleString()} <:kcoin:1364986184119353456>)`);
      }
    }

    if (totalWin > 0) {
      await pool.query("UPDATE users SET money = money + ? WHERE user_id = ?", [totalWin, uId]);
    }

    await pool.query(
      "INSERT INTO tx_history (user_id, total_net) VALUES (?, ?) ON DUPLICATE KEY UPDATE total_net = total_net + ?",
      [uId, totalWin, totalWin]
    );

    if (totalWin > 0) {
      const questCommand = client.commands.get("quest");
      if (questCommand?.updateQuestProgress) {
        await questCommand.updateQuestProgress(uId, 11, totalWin, channel);
      }
    }
  }

  const TACH = "Tạch <a:sad:1365195709388951603>";

  if (isBao) {
    resultEmbed.addFields({
      name: "🏆 Người nhận thưởng (Nổ hũ)",
      value: baoWinners.length > 0 ? baoWinners.join(", ") : TACH,
    });
  } else {
    resultEmbed.addFields({
      name: "🏆 Người thắng",
      value:
        `**Tài**: ${winners.tai.length > 0 ? winners.tai.join(", ") : TACH}\n` +
        `**Xỉu**: ${winners.xiu.length > 0 ? winners.xiu.join(", ") : TACH}\n` +
        `**Chẵn**: ${winners.chan.length > 0 ? winners.chan.join(", ") : TACH}\n` +
        `**Lẻ**: ${winners.le.length > 0 ? winners.le.join(", ") : TACH}`,
    });
  }

  await channel.send({ embeds: [resultEmbed] });
  await pool.query("DELETE FROM tx_games WHERE channel_id = ?", [channelId]);
}
