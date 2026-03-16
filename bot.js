const { Client, Collection, GatewayIntentBits } = require("discord.js");
const fs = require("fs");
const path = require("path");
require("dotenv").config();
const pool = require("./db");
const giveawayCommand = require("./commands/giveaway");

// ========== XỬ LÝ LỖIKHI CHẠY ==========
process.on("unhandledRejection", (reason, promise) => {
  const isVoiceError = reason?.code === "ABORT_ERR" || 
                       reason?.message?.includes("aborted") ||
                       reason?.message?.includes("Voice");
  
  if (isVoiceError) {
    console.warn("[Voice Retry] ⚠️ Kết nối thoại bị timeout - sẽ thử lại khi người dùng gọi lệnh tiếp theo");
    return;
  }
  console.error("❌ Unhandled Promise Rejection:", reason);
});

process.on("uncaughtException", (error) => {
  const isVoiceError = error?.code === "ABORT_ERR" || 
                       error?.message?.includes("Voice");
  
  if (isVoiceError) {
    console.warn("[Voice Retry] ⚠️ Lỗi kết nối thoại - phục hồi tự động");
    return;
  }
  console.error("❌ Uncaught Exception:", error);
});

// ========== KHỞI TẠO CLIENT ==========
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.GuildVoiceStates],
});

client.commands = new Collection();

// ========== TẢI LỆNH ==========
function loadCommands(directory) {
  console.log(`📁 Đang tải lệnh từ: ${directory}`);
  const items = fs.readdirSync(directory, { withFileTypes: true });

  for (const item of items) {
    const fullPath = path.join(directory, item.name);
    if (item.isDirectory()) {
      if (item.name === "utils" && directory === "./commands") continue;
      loadCommands(fullPath);
    } else if (item.isFile() && item.name.endsWith(".js")) {
      try {
        const command = require(`./${fullPath}`);
        if (!command.config || !command.config.name) {
          console.warn(`⚠️ Lệnh ${item.name} thiếu config.name`);
          continue;
        }
        client.commands.set(command.config.name.toLowerCase(), command);
        if (command.config.aliases) {
          command.config.aliases.forEach((alias) => {
            client.commands.set(alias.toLowerCase(), command);
          });
        }
        console.log(`Đã tải lệnh: ${command.config.name}`);
      } catch (error) {
        console.error(`<a:X_:1434079206513447004> Lỗi khi tải lệnh ${item.name}:`, error);
      }
    }
  }
}

loadCommands("./commands");

// ========== SỰ KIỆN READY ==========
client.on("clientReady", async () => {
  console.log(`🤖 Đăng nhập thành công: ${client.user.tag}`);
  console.log(`📦 Đã tải ${client.commands.size} lệnh.`);
  client.user.setActivity("khelp", { type: "WATCHING" });

  let dbReady = false;
  try {
    dbReady = await pool.waitForReady({ retries: 8, intervalMs: 2000 });
    if (!dbReady) {
      console.error("<a:X_:1434079206513447004> MySQL chưa sẵn sàng sau nhiều lần thử, bỏ qua bước dọn game và load giveaway.");
    } else {
      console.log("Kết nối MySQL thành công!");
      await pool.query("DELETE FROM tx_games WHERE is_starting = TRUE OR (is_game_running = TRUE AND time_left <= 0)");
      console.log("🧹 Dọn sạch các game tài xỉu cũ thành công.");
    }
  } catch (err) {
    console.error("<a:X_:1434079206513447004> Lỗi MySQL hoặc khi dọn game:", err);
  }

  if (dbReady) {
    try {
      await giveawayCommand.loadActiveGiveaways(client);
      console.log("🎉 Đã tải lại các giveaway đang hoạt động");
    } catch (err) {
      console.error("⚠️ Lỗi khi tải lại giveaway:", err);
    }
  }
});

// ========== XỬ LÝ TIN NHẮN ==========
client.on("messageCreate", async (message) => {
  if (message.author.bot) return;

  // --- Kiểm tra cấm ---
  try {
    const [rows] = await pool.query("SELECT * FROM bans WHERE user_id = ? AND end_time > ?", [message.author.id, Date.now()]);
    if (rows.length > 0) {
      const remaining = Math.ceil((rows[0].end_time - Date.now()) / (1000 * 60 * 60 * 24));
      return message.reply(`<a:X_:1434079206513447004> Bạn đang bị cấm sử dụng bot!\n⏰ Còn lại: ${remaining} ngày\n📋 Lý do: ${rows[0].reason}`);
    }
  } catch (err) {
    if (pool.isRetryableError && pool.isRetryableError(err)) {
      console.warn("⚠️ Không kiểm tra được ban do MySQL tạm thời chưa sẵn sàng.");
    } else {
      console.error("Lỗi kiểm tra bans:", err);
    }
  }

  const content = message.content.trim();
  const lower = content.toLowerCase();

  // --- Phản hồi vui ---
  if (lower.includes("ăn xin")) {
    return message.reply("Không làm mà đòi có ăn à! ib admin <@869900274800660512> để ăn đấm nhé <:gionhoaini:1359436539691663492>");
  }

  // --- Không phải lệnh ---
  if (!lower.startsWith("k")) {
    const questCommand = client.commands.get("quest");
    if (questCommand && questCommand.handleMessage) {
      try {
        await questCommand.handleMessage(message.author.id, message.content, message.channel);
      } catch (err) {
        console.error("Lỗi handleMessage (quest):", err);
      }
    }
    return;
  }

  // --- Xử lý lệnh ---
  let commandName = content.trim().split(/ +/).shift().toLowerCase();
  if (commandName.startsWith("k")) commandName = commandName.slice(1);
  const commandArgs = content.trim().split(/ +/).slice(1);

  let command = client.commands.get(commandName) || client.commands.get("k" + commandName);

  if (!command) {
    command = Array.from(client.commands.values()).find((cmd) => cmd.config?.aliases?.map((a) => a.toLowerCase()).includes(commandName));
  }

  if (!command && commandName.startsWith("k")) {
    command = client.commands.get("k");
    if (!command || !command.config.aliases.includes(commandName)) command = null;
  }

  if (!command) return;

  try {
    await command.run({ client, message, args: commandArgs, commandName });

    const questCommand = client.commands.get("quest");
    if (questCommand && questCommand.handleCommand) {
      try {
        await questCommand.handleCommand(message.author.id, commandName, message.channel);
      } catch (err) {
        console.error("Lỗi handleCommand (quest):", err);
      }
    }
  } catch (err) {
    console.error(`<a:X_:1434079206513447004> Lỗi khi chạy lệnh ${commandName}:`, err);
    await message.reply(`⚠️ Có lỗi xảy ra khi thực thi lệnh **${commandName}**!`);
  }
});

// ========== INTERACTIONS (Select menu, Button, Modal) ==========
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isButton() && !interaction.isStringSelectMenu() && !interaction.isModalSubmit()) return;

  const commandName = interaction.customId.split("_")[0];
  let command = client.commands.get(commandName);

  if (!command) {
    command = Array.from(client.commands.values()).find((cmd) => typeof cmd.handleInteraction === "function");
  }

  if (!command) {
    console.log(`⚠️ Không tìm thấy lệnh cho interaction: ${interaction.customId}`);
    return;
  }

  try {
    if (interaction.isStringSelectMenu() && typeof command.handleInteraction === "function") {
      await command.handleInteraction(interaction);
    } else if (interaction.isModalSubmit() && typeof command.handleModalSubmit === "function") {
      await command.handleModalSubmit(interaction);
    } else if (interaction.isButton() && typeof command.handleInteraction === "function") {
      await command.handleInteraction(interaction);
    }
  } catch (err) {}
});

// ========== REACTION (Giveaway) ==========
client.on("messageReactionAdd", async (reaction, user) => {
  if (user.bot) return;
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.partial) await reaction.message.fetch();
  } catch (err) {
    console.error("Lỗi fetch reaction:", err);
    return;
  }

  const commandName = reaction.message.interaction?.commandName || reaction.message.components[0]?.components[0]?.customId?.split("_")[0] || (reaction.message.embeds[0]?.footer?.text?.includes("Giveaway") ? "ga" : null);

  let command = client.commands.get(commandName);
  if (command && typeof command.handleReaction === "function") {
    try {
      await command.handleReaction(reaction, user, client);
    } catch (err) {
      console.error(`Lỗi handleReaction (${commandName}):`, err);
    }
  } else {
    const fallback = client.commands.get("ga");
    if (fallback && fallback.handleReaction) {
      try {
        await fallback.handleReaction(reaction, user, client);
      } catch (err) {
        console.error("Lỗi handleReaction fallback (ga):", err);
      }
    }
  }
});

// ========== LỖI TOÀN CỤC ==========
client.on("error", (err) => console.error("Lỗi client:", err));
process.on("unhandledRejection", (reason, promise) => {
  console.error("💥 Unhandled Rejection:", reason);
});

// ========== KHỞI ĐỘNG BOT ==========
client
  .login(process.env.BOT_TOKEN)
  .then(() => console.log("🚀 Bot đang hoạt động!"))
  .catch((err) => console.error("<a:X_:1434079206513447004> Lỗi đăng nhập bot:", err));
