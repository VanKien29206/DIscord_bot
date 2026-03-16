const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder } = require("discord.js");
const pool = require("../../db");

module.exports.config = {
  name: "map",
  title: "Chọn bản đồ săn Pokemon",
  description: "Hiển thị danh sách map, chọn map và vào khu săn.",
  usages: "kmap",
  hasPermission: 0,
  coolDowns: 5,
};

module.exports.run = async ({ message }) => {
  const [maps] = await pool.query(
    `SELECT pm.*, COUNT(mp.id) AS pokemon_count
     FROM pokemon_maps pm
     LEFT JOIN map_pokemons mp ON mp.map_id = pm.id
     WHERE pm.active = TRUE
     GROUP BY pm.id
     ORDER BY pm.id`
  );
  if (maps.length === 0) return message.reply("❌ Chưa có map nào.");

  const options = maps.map((m) => ({
    label: m.name,
    description: `Pokemon: ${m.pokemon_count || 0} | ${(m.description || "").slice(0, 72)}`,
    value: String(m.id),
  }));

  const menu = new StringSelectMenuBuilder().setCustomId("select_map").setPlaceholder("🗺️ Chọn map để vào khu săn").addOptions(options);

  const row = new ActionRowBuilder().addComponents(menu);

  const embed = new EmbedBuilder().setTitle("🗺️ DANH SÁCH MAP").setDescription("Chọn một map bên dưới để bắt đầu săn!").setColor("#00B2FF");

  const msg = await message.channel.send({ embeds: [embed], components: [row] });

  const collector = msg.createMessageComponentCollector({ time: 15 * 60 * 1000 });
  collector.on("collect", async (interaction) => {
    if (interaction.user.id !== message.author.id) {
      return interaction.reply({ content: "⛔ Chỉ người dùng lệnh mới chọn map.", ephemeral: true });
    }
    const mapId = parseInt(interaction.values[0]);
    const [[map]] = await pool.query(
      `SELECT pm.*, COUNT(mp.id) AS pokemon_count
       FROM pokemon_maps pm
       LEFT JOIN map_pokemons mp ON mp.map_id = pm.id
       WHERE pm.id = ?
       GROUP BY pm.id`,
      [mapId]
    );
    if (!map) return interaction.reply({ content: "❌ Map không tồn tại.", ephemeral: true });

    const enterEmbed = new EmbedBuilder()
      .setTitle(`📍 Bạn đã đến: ${map.name}`)
      .setDescription(`${map.description || "Hãy dùng `khunt` để bắt đầu!"}\n\n🧩 Pokemon trong map: **${map.pokemon_count || 0}**`)
      .setImage(map.image_url || null)
      .setColor("#00FF9C");

    await interaction.reply({ embeds: [enterEmbed], ephemeral: false });
    await pool.query("UPDATE users SET current_map = ? WHERE user_id = ?", [mapId, message.author.id]);
  });

  collector.on("end", async () => {
    try {
      await msg.edit({ components: [] });
    } catch {}
  });
};
