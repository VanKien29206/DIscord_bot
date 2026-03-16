const db = require("../db");

async function main() {
  try {
    await db.query("START TRANSACTION");

    const [delCatalog] = await db.query("DELETE FROM pokemon_catalog WHERE emoji IS NULL OR TRIM(emoji) = ''");
    const [delMap] = await db.query(
      `DELETE mp
       FROM map_pokemons mp
       LEFT JOIN pokemon_catalog pc ON pc.pokemon_name = mp.pokemon_name
       WHERE pc.emoji IS NULL OR TRIM(pc.emoji) = ''`
    );

    await db.query("COMMIT");

    const [[leftCatalog]] = await db.query("SELECT COUNT(*) AS c FROM pokemon_catalog WHERE emoji IS NULL OR TRIM(emoji) = ''");
    const [[leftMap]] = await db.query(
      `SELECT COUNT(*) AS c
       FROM map_pokemons mp
       LEFT JOIN pokemon_catalog pc ON pc.pokemon_name = mp.pokemon_name
       WHERE pc.emoji IS NULL OR TRIM(pc.emoji) = ''`
    );

    console.log(`DELETE_CATALOG=${delCatalog?.affectedRows ?? 0}`);
    console.log(`DELETE_MAP=${delMap?.affectedRows ?? 0}`);
    console.log(`LEFT_CATALOG_NO_EMOJI=${leftCatalog.c}`);
    console.log(`LEFT_MAP_NO_EMOJI=${leftMap.c}`);
  } catch (err) {
    try {
      await db.query("ROLLBACK");
    } catch {}
    throw err;
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
