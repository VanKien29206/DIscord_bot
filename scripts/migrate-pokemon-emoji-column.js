const db = require("../db");

async function main() {
  try {
    await db.query("ALTER TABLE pokemon_catalog ADD COLUMN emoji VARCHAR(64) NULL AFTER display_name");
    console.log("Added column pokemon_catalog.emoji");
  } catch (err) {
    if (err && err.code === "ER_DUP_FIELDNAME") {
      console.log("Column pokemon_catalog.emoji already exists");
    } else {
      throw err;
    }
  }

  await db.query(`
    UPDATE pokemon_catalog pc
    LEFT JOIN (
      SELECT pokemon_name, MAX(emoji) AS emoji
      FROM map_pokemons
      GROUP BY pokemon_name
    ) mp ON mp.pokemon_name = pc.pokemon_name
    SET pc.emoji = mp.emoji
    WHERE (pc.emoji IS NULL OR pc.emoji = '')
      AND mp.emoji IS NOT NULL
      AND mp.emoji <> ''
  `);

  console.log("Backfilled pokemon_catalog.emoji from map_pokemons.emoji where empty");
}

main()
  .then(() => {
    console.log("pokemon_catalog emoji migration done");
    process.exit(0);
  })
  .catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });
