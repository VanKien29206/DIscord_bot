const { EmbedBuilder } = require("discord.js");
const pool = require("../../db");

module.exports.config = {
  name: "pokeinfo",
  aliases: ["pinfo", "pkinfo", "pokemon"],
  title: "Thong tin Pokemon",
  description: "Xem thong tin Pokemon trong bo du lieu da dong bo.",
  usages: "kpokeinfo <ten pokemon>",
  hasPermission: 0,
  coolDowns: 3,
};

module.exports.run = async ({ message, args }) => {
  const query = (args || []).join(" ").trim().toLowerCase();

  if (!query) {
    return message.reply("Dung: `kpokeinfo <ten pokemon>`\nVi du: `kpokeinfo pikachu`");
  }

  try {
    const [rows] = await pool.query(
      `SELECT
         pc.pokemon_name,
         pc.display_name,
         pc.type_1,
         pc.type_2,
         pc.rarity,
         pc.height,
         pc.weight,
         pc.base_experience,
         pc.capture_rate,
         pc.info,
         pc.image_url,
         COALESCE(pm.name, pc.map_name) AS map_name
       FROM pokemon_catalog pc
       LEFT JOIN pokemon_maps pm ON pm.name = pc.map_name
       WHERE pc.pokemon_name = ? OR LOWER(pc.display_name) = ?
       LIMIT 1`,
      [query, query]
    );

    if (!rows.length) {
      const [fallback] = await pool.query(
        `SELECT
           display_name,
           pokemon_name,
           image_url,
           rarity,
           type_1,
           type_2,
           map_name
         FROM pokemon_catalog
         WHERE pokemon_name LIKE ? OR display_name LIKE ?
         ORDER BY pokemon_name
         LIMIT 10`,
        [`%${query}%`, `%${query}%`]
      );

      if (!fallback.length) {
        return message.reply("Khong tim thay Pokemon nay trong database. Ban hay chay script sync truoc.");
      }

      const suggest = fallback.map((p) => `- ${p.display_name} (${p.pokemon_name})`).join("\n");
      return message.reply(`Khong tim thay ket qua chinh xac. Goi y:\n${suggest}`);
    }

    const p = rows[0];
    const types = [p.type_1, p.type_2].filter(Boolean).join(", ") || "Unknown";

    const embed = new EmbedBuilder()
      .setColor("#4FC3F7")
      .setTitle(`Pokedex: ${p.display_name}`)
      .setDescription(p.info || "Chua co mo ta.")
      .addFields(
        { name: "Ten he thong", value: p.pokemon_name, inline: true },
        { name: "Do hiem", value: String(p.rarity || "common").toUpperCase(), inline: true },
        { name: "Map", value: p.map_name || "Unknown", inline: true },
        { name: "He", value: types, inline: true },
        { name: "Capture rate", value: String(p.capture_rate || 0), inline: true },
        { name: "Base EXP", value: String(p.base_experience || 0), inline: true },
        { name: "Chieu cao", value: `${p.height || 0}`, inline: true },
        { name: "Can nang", value: `${p.weight || 0}`, inline: true }
      )
      .setFooter({ text: "Du lieu boi PokeAPI - synced local" });

    if (p.image_url) embed.setThumbnail(p.image_url);

    return message.channel.send({ embeds: [embed] });
  } catch (err) {
    console.error("pokeinfo error:", err);
    return message.reply("Co loi khi doc du lieu Pokemon. Ban hay chay script sync hoac kiem tra DB.");
  }
};
