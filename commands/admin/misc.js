const { EmbedBuilder, PermissionsBitField, ChannelType } = require("discord.js");
const pool = require("../../db");

module.exports.config = {
  name: "setad",
  aliases: ["ksetad", "rmad", "listad", "qr", "kban", "kunban"],
  title: "Quản trị Admin",
  description: "Cấp/gỡ quyền admin và cấm chat của người dùng.",
  usages: "ksetad @user | rmad @user | klistad | kqr | kban [#kênh] @user | kunban @user",
  hasPermission: 1,
  coolDowns: 3,
};

module.exports.run = async ({ client, message, args, commandName }) => {
  const ownerId = "869900274800660512";
  const cmd = commandName.toLowerCase();
  const target = message.mentions.members.first();
  const channel = message.mentions.channels.first() || null;

  // ===== DANH SÁCH ADMIN =====
  if (cmd === "klistad" || cmd === "listad") {
    const [rows] = await pool.query("SELECT name, user_id FROM users WHERE admin = 1");
    const list = rows.length ? rows.map((r) => `👑 <@${r.user_id}> (${r.name})`).join("\n") : "Không có admin nào!";
    const embed = new EmbedBuilder().setColor(0xffcc00).setTitle("📜 Danh sách Admin hiện tại").setDescription(list).setTimestamp();
    return message.channel.send({ embeds: [embed] });
  }

  // ===== LỆNH QR =====
  if (cmd === "kqr" || cmd === "qr") {
    if (message.author.id !== ownerId) return;
    const embed = new EmbedBuilder()
      .setColor(0x00ffff)
      .setTitle("ATM")
      .setDescription("**<:tcb:1433686231639920710> Ngân hàng:** Techcombank\n" + "**<a:nubank88:1433687069800009778> Số tài khoản:** 2920699999999\n" + "**<a:yecomefatjoin:1433687074686636144> Chủ TK:** Nguyễn Văn Kiên")
      .setThumbnail("https://cdn.discordapp.com/attachments/1343168316704817222/1433683455094296658/IMG_20251031_120552.jpg")
      .setTimestamp();
    return message.channel.send({ embeds: [embed] });
  }

  // ===== CHỈ OWNER / ADMIN =====
  if (["ksetad", "rmad"].includes(cmd) && message.author.id !== ownerId && !message.member.permissions.has(PermissionsBitField.Flags.Administrator)) return message.reply("🚫 Bạn không có quyền dùng lệnh này!");

  // ===== CẤP ADMIN =====
  if (cmd === "ksetad" || cmd === "setad") {
    if (!target) return message.reply("<a:X_:1434079206513447004> Tag người cần cấp quyền!");
    await pool.query(
      `INSERT INTO users (user_id, name, money, admin, daily_cooldown)
       VALUES (?, ?, 0, 1, 0)
       ON DUPLICATE KEY UPDATE admin = 1, name = VALUES(name)`,
      [target.id, target.user.username]
    );

    const embed = new EmbedBuilder().setColor(0x00ff99).setTitle(`<a:emojidolucas:1365195750388273179> Đã cấp quyền Admin cho **${target.user.username}**`).setDescription(`Người dùng <@${target.id}> hiện đã là Admin.`).setTimestamp();
    return message.channel.send({ embeds: [embed] });
  }

  // ===== GỠ ADMIN =====
  if (cmd === "krmad" || cmd === "rmad") {
    if (!target) return message.reply("<a:X_:1434079206513447004> Tag người cần gỡ quyền!");
    await pool.query("UPDATE users SET admin = 0 WHERE user_id = ?", [target.id]);
    const embed = new EmbedBuilder().setColor(0xff6600).setTitle(`🧹 Đã gỡ quyền Admin của **${target.user.username}**`).setDescription(`Người dùng <@${target.id}> hiện KHÔNG còn là Admin.`).setTimestamp();
    return message.channel.send({ embeds: [embed] });
  }

  // ===== CHỈ ADMIN MỚI ĐƯỢC BAN =====
  if (cmd === "kban" || cmd === "kunban") {
    const [rows] = await pool.query("SELECT admin FROM users WHERE user_id = ?", [message.author.id]);
    if (!rows.length || rows[0].admin !== 1) return message.reply("🚫 Chỉ admin mới được phép sử dụng lệnh này!");
  }

  // ===== BAN CHAT =====
  if (cmd === "kban" || cmd === "ban") {
    if (!target) return message.reply("<a:X_:1434079206513447004> Tag người cần ban!");

    if (channel) {
      if (channel.type !== ChannelType.GuildText) return message.reply("❌ Kênh không hợp lệ!");
      await channel.permissionOverwrites.edit(target.id, { SendMessages: false }).catch(() => {});
      return message.reply(`🔇 Đã cấm **${target.user.username}** gửi tin nhắn tại ${channel}!`);
    }

    message.guild.channels.cache
      .filter((ch) => ch.type === ChannelType.GuildText && ch.permissionOverwrites)
      .forEach((ch) => {
        ch.permissionOverwrites.edit(target.id, { SendMessages: false }).catch(() => {});
      });

    return message.reply(`🚫 Đã cấm **${target.user.username}** gửi tin nhắn!`);
  }

  // ===== GỠ BAN =====
  if (cmd === "kunban" || cmd === "unban") {
    if (!target) return message.reply("<a:X_:1434079206513447004> Tag người cần gỡ ban!");

    message.guild.channels.cache
      .filter((ch) => ch.type === ChannelType.GuildText && ch.permissionOverwrites)
      .forEach((ch) => {
        ch.permissionOverwrites.delete(target.id).catch(() => {});
      });

    return message.reply(`<a:emojidolucas:1365195750388273179> Đã gỡ cấm gửi tin nhắn cho **${target.user.username}**!`);
  }

  // ===== THÊM POKÉMON =====
  if (cmd === "kaddpoke" || cmd === "addpoke") {
    const [rows] = await pool.query("SELECT admin FROM users WHERE user_id = ?", [message.author.id]);
    if (!rows.length || rows[0].admin !== 1) return message.reply("🚫 Chỉ admin mới được phép thêm Pokémon!");

    if (args.length < 6 && !message.attachments.size) return message.reply("❌ Thiếu tham số!\nCú pháp: `kaddpoke [map_id] [tên] [hiếm] [tỉ_lệ_bắt] [trọng_số] [emoji]` (kèm ảnh)");

    const [mapId, name, rarity, rateStr, weightStr, emoji] = args;
    const base_catch_rate = parseFloat(rateStr);
    const weight = parseFloat(weightStr);

    if (isNaN(mapId) || isNaN(base_catch_rate) || isNaN(weight)) return message.reply("⚠️ Tham số không hợp lệ!");

    let imageUrl = null;
    if (message.attachments.size > 0) {
      const attachment = message.attachments.first();
      if (attachment.contentType?.startsWith("image/")) {
        imageUrl = attachment.url;
      } else {
        return message.reply("❌ File không phải ảnh!");
      }
    }

    await pool.query(
      `INSERT INTO map_pokemons
      (map_id, pokemon_name, rarity, base_catch_rate, weight, image_url, emoji)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [mapId, name, rarity, base_catch_rate, weight, imageUrl, emoji]
    );

    const embed = new EmbedBuilder()
      .setColor(0x00ff88)
      .setTitle("✅ Đã thêm Pokémon mới!")
      .setDescription(`${emoji || "🐾"} **${name}**\nĐộ hiếm: ${rarity}\nTỉ lệ bắt: ${base_catch_rate}\nTrọng số: ${weight}\nMap ID: ${mapId}`)
      .setThumbnail(imageUrl)
      .setFooter({ text: `Thêm bởi ${message.author.username}` })
      .setTimestamp();

    return message.channel.send({ embeds: [embed] });
  }

  return message.reply("⚙️ Lệnh không hợp lệ!");
};
