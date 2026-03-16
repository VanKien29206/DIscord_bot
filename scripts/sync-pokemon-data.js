require("dotenv").config();
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const axios = require("axios");
const pool = require("../db");

const ROOT_DIR = path.resolve(__dirname, "..");
const POKEMON_IMAGE_DIR = path.join(ROOT_DIR, "assets", "image", "pokemon");

const DEFAULT_MAPS = [
  {
    name: "Viridian Forest",
    description: "Khu rừng xanh mát, nhiều Pokemon hệ cỏ và côn trùng.",
    image_url: "https://dummyimage.com/1280x720/2f7d32/ffffff.png&text=Viridian+Forest",
    active: true,
  },
  {
    name: "Cerulean Coast",
    description: "Bờ biển rộng lớn với nhiều Pokemon hệ nước.",
    image_url: "https://dummyimage.com/1280x720/1f6aa8/ffffff.png&text=Cerulean+Coast",
    active: true,
  },
  {
    name: "Cinnabar Volcano",
    description: "Núi lửa nóng bỏng, nơi xuất hiện Pokemon hệ lửa và đá.",
    image_url: "https://dummyimage.com/1280x720/8b2f1f/ffffff.png&text=Cinnabar+Volcano",
    active: true,
  },
  {
    name: "Lavender Night",
    description: "Vùng đất huyền bí của Pokemon hệ ma và bóng tối.",
    image_url: "https://dummyimage.com/1280x720/42306b/ffffff.png&text=Lavender+Night",
    active: true,
  },
];

const TYPE_MAP = {
  grass: "Viridian Forest",
  bug: "Viridian Forest",
  normal: "Viridian Forest",
  flying: "Viridian Forest",

  water: "Cerulean Coast",
  ice: "Cerulean Coast",
  electric: "Cerulean Coast",

  fire: "Cinnabar Volcano",
  rock: "Cinnabar Volcano",
  ground: "Cinnabar Volcano",
  steel: "Cinnabar Volcano",
  dragon: "Cinnabar Volcano",

  ghost: "Lavender Night",
  dark: "Lavender Night",
  psychic: "Lavender Night",
  poison: "Lavender Night",
  fighting: "Lavender Night",
  fairy: "Lavender Night",
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function titleCase(str) {
  return String(str || "")
    .split("-")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}

function normalizeText(s) {
  return String(s || "").replace(/[\n\f\r]+/g, " ").replace(/\s+/g, " ").trim();
}

function getRarity(captureRate) {
  if (captureRate <= 10) return "mythical";
  if (captureRate <= 25) return "legendary";
  if (captureRate <= 60) return "epic";
  if (captureRate <= 120) return "rare";
  if (captureRate <= 190) return "uncommon";
  return "common";
}

function rarityWeight(rarity) {
  switch (rarity) {
    case "mythical":
      return 2;
    case "legendary":
      return 4;
    case "epic":
      return 8;
    case "rare":
      return 14;
    case "uncommon":
      return 24;
    default:
      return 36;
  }
}

function rarityEmoji(rarity) {
  switch (rarity) {
    case "mythical":
      return "✨";
    case "legendary":
      return "🔴";
    case "epic":
      return "🟠";
    case "rare":
      return "🟣";
    case "uncommon":
      return "🔵";
    default:
      return "🟢";
  }
}

async function fetchJson(url) {
  const { data } = await axios.get(url, {
    timeout: 25000,
    headers: {
      "User-Agent": "DiscordPokemonBot/1.0",
      Accept: "application/json",
    },
  });
  return data;
}

async function downloadImage(url, outputPath) {
  if (!url) return false;
  if (fs.existsSync(outputPath)) return false;

  const response = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: 30000,
    headers: { "User-Agent": "DiscordPokemonBot/1.0" },
  });

  await fsp.mkdir(path.dirname(outputPath), { recursive: true });
  await fsp.writeFile(outputPath, response.data);
  return true;
}

async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pokemon_maps (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      description TEXT,
      image_url TEXT,
      active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_pokemon_maps_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS map_pokemons (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      map_id INT NOT NULL,
      pokemon_name VARCHAR(100) NOT NULL,
      rarity VARCHAR(20) DEFAULT 'common',
      base_catch_rate DOUBLE DEFAULT 25,
      weight DOUBLE DEFAULT 10,
      image_url TEXT,
      emoji VARCHAR(32),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_map_pokemon (map_id, pokemon_name),
      INDEX idx_map_pokemons_name (pokemon_name),
      CONSTRAINT fk_map_pokemons_map_id
        FOREIGN KEY (map_id) REFERENCES pokemon_maps(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pokemon_catalog (
      id INT AUTO_INCREMENT PRIMARY KEY,
      pokemon_name VARCHAR(100) NOT NULL,
      display_name VARCHAR(120) NOT NULL,
      emoji VARCHAR(64),
      type_1 VARCHAR(32),
      type_2 VARCHAR(32),
      rarity VARCHAR(20) DEFAULT 'common',
      height INT DEFAULT 0,
      weight INT DEFAULT 0,
      base_experience INT DEFAULT 0,
      capture_rate INT DEFAULT 120,
      info TEXT,
      image_url TEXT,
      local_image_path VARCHAR(255),
      map_name VARCHAR(100),
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_pokemon_catalog_name (pokemon_name),
      INDEX idx_pokemon_catalog_map (map_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pokemon_inventory (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(50) NOT NULL,
      pokemon_name VARCHAR(100) NOT NULL,
      rarity VARCHAR(20) DEFAULT 'common',
      map_id INT,
      caught_at BIGINT,
      image_url TEXT,
      INDEX idx_pokemon_inventory_user (user_id),
      INDEX idx_pokemon_inventory_name (pokemon_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pokedex_user (
      user_id VARCHAR(50) NOT NULL,
      pokemon_name VARCHAR(100) NOT NULL,
      count INT DEFAULT 0,
      first_caught_at BIGINT,
      PRIMARY KEY (user_id, pokemon_name),
      INDEX idx_pokedex_user_name (pokemon_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_items (
      user_id VARCHAR(50) NOT NULL,
      item_name VARCHAR(100) NOT NULL,
      quantity INT DEFAULT 0,
      PRIMARY KEY (user_id, item_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      description TEXT,
      price INT NOT NULL DEFAULT 0,
      emoji VARCHAR(32),
      UNIQUE KEY uq_items_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS market_listings (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      seller_id VARCHAR(50) NOT NULL,
      item_name VARCHAR(150) NOT NULL,
      price INT NOT NULL DEFAULT 0,
      quantity INT NOT NULL DEFAULT 1,
      sold TINYINT(1) DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_market_listings_sold (sold),
      INDEX idx_market_listings_seller (seller_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS collection_rewards (
      id INT AUTO_INCREMENT PRIMARY KEY,
      set_name VARCHAR(150) NOT NULL,
      requirement_type VARCHAR(30) NOT NULL,
      requirement_value TEXT NOT NULL,
      reward_type VARCHAR(30) NOT NULL,
      reward_value VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS collection_claims (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id VARCHAR(50) NOT NULL,
      reward_id INT NOT NULL,
      claimed_at BIGINT NOT NULL,
      UNIQUE KEY uq_collection_claims (user_id, reward_id),
      INDEX idx_collection_claims_reward (reward_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
}

async function reconcileLegacySchema() {
  // Legacy database may miss this column; map/hunt commands depend on it.
  try {
    await pool.query("ALTER TABLE users ADD COLUMN current_map INT NULL AFTER daily_cooldown");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }

  // New source of Pokemon emoji is pokemon_catalog.emoji.
  try {
    await pool.query("ALTER TABLE pokemon_catalog ADD COLUMN emoji VARCHAR(64) NULL AFTER display_name");
  } catch (err) {
    if (err.code !== "ER_DUP_FIELDNAME") throw err;
  }

  // One-time backfill from legacy map_pokemons.emoji for convenience.
  await pool.query(
    `UPDATE pokemon_catalog pc
     LEFT JOIN (
       SELECT pokemon_name, MAX(emoji) AS emoji
       FROM map_pokemons
       GROUP BY pokemon_name
     ) mp ON mp.pokemon_name = pc.pokemon_name
     SET pc.emoji = mp.emoji
     WHERE (pc.emoji IS NULL OR pc.emoji = '')
       AND mp.emoji IS NOT NULL
       AND mp.emoji <> ''`
  );

  // Keep only one row per map name before adding unique constraint.
  await pool.query(
    `DELETE pm
     FROM pokemon_maps pm
     JOIN (
       SELECT name, MIN(id) AS keep_id
       FROM pokemon_maps
       GROUP BY name
     ) k ON k.name = pm.name
     WHERE pm.id <> k.keep_id`
  );

  // Normalize map_id references and deduplicate encounter rows.
  await pool.query(
    `UPDATE map_pokemons mp
     JOIN pokemon_maps pm ON pm.id = mp.map_id
     JOIN (
       SELECT name, MIN(id) AS keep_id
       FROM pokemon_maps
       GROUP BY name
     ) k ON k.name = pm.name
     SET mp.map_id = k.keep_id`
  );

  await pool.query(
    `DELETE mp1
     FROM map_pokemons mp1
     JOIN map_pokemons mp2
       ON mp1.map_id = mp2.map_id
      AND mp1.pokemon_name = mp2.pokemon_name
      AND mp1.id > mp2.id`
  );

  // Add missing unique constraints for long-term consistency.
  try {
    await pool.query("ALTER TABLE pokemon_maps ADD UNIQUE KEY uq_pokemon_maps_name (name)");
  } catch (err) {
    if (err.code !== "ER_DUP_KEYNAME" && err.code !== "ER_TOO_LONG_KEY") throw err;
  }

  try {
    await pool.query("ALTER TABLE map_pokemons ADD UNIQUE KEY uq_map_pokemon (map_id, pokemon_name)");
  } catch (err) {
    if (err.code !== "ER_DUP_KEYNAME" && err.code !== "ER_TOO_LONG_KEY") throw err;
  }

  // Default all users to a valid map if current_map is null.
  const [maps] = await pool.query("SELECT id FROM pokemon_maps ORDER BY id LIMIT 1");
  if (maps.length > 0) {
    await pool.query("UPDATE users SET current_map = ? WHERE current_map IS NULL", [maps[0].id]);
  }
}

async function seedMaps() {
  for (const m of DEFAULT_MAPS) {
    await pool.query(
      `INSERT INTO pokemon_maps (name, description, image_url, active)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         description = VALUES(description),
         image_url = VALUES(image_url),
         active = VALUES(active)`,
      [m.name, m.description, m.image_url, !!m.active]
    );
  }

  const [rows] = await pool.query("SELECT id, name FROM pokemon_maps");
  const byName = new Map(rows.map((r) => [r.name, r.id]));
  return byName;
}

async function seedItems() {
  const items = [
    ["Poke Ball", "Bong co ban de bat Pokemon", 2000, "⚪"],
    ["Great Ball", "Tang ti le bat Pokemon", 6000, "🔵"],
    ["Ultra Ball", "Ti le bat cao nhat", 12000, "🔴"],
  ];

  for (const [name, description, price, emoji] of items) {
    await pool.query(
      `INSERT INTO items (name, description, price, emoji)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         description = VALUES(description),
         price = VALUES(price),
         emoji = VALUES(emoji)`,
      [name, description, price, emoji]
    );
  }
}

async function seedCollectionRewards() {
  const [rows] = await pool.query("SELECT COUNT(*) AS total FROM collection_rewards");
  if (Number(rows[0]?.total || 0) > 0) return;

  const rewards = [
    ["Bo suu tap 25", "count", "25", "kcoin", "30000"],
    ["Bo suu tap 75", "count", "75", "item", "Great Ball:5"],
    ["Bo suu tap 120", "count", "120", "item", "Ultra Ball:8"],
  ];

  for (const r of rewards) {
    await pool.query(
      `INSERT INTO collection_rewards
      (set_name, requirement_type, requirement_value, reward_type, reward_value)
      VALUES (?, ?, ?, ?, ?)`,
      r
    );
  }
}

function pickMapName(primaryType) {
  return TYPE_MAP[primaryType] || "Viridian Forest";
}

async function upsertMapPokemon(row) {
  const [exists] = await pool.query("SELECT id FROM map_pokemons WHERE map_id = ? AND pokemon_name = ? LIMIT 1", [row.map_id, row.pokemon_name]);
  if (exists.length > 0) {
    await pool.query(
      `UPDATE map_pokemons
       SET rarity = ?, base_catch_rate = ?, weight = ?, image_url = ?, emoji = ?
       WHERE id = ?`,
      [row.rarity, row.base_catch_rate, row.weight, row.image_url, row.emoji, exists[0].id]
    );
    return;
  }

  await pool.query(
    `INSERT INTO map_pokemons
     (map_id, pokemon_name, rarity, base_catch_rate, weight, image_url, emoji)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [row.map_id, row.pokemon_name, row.rarity, row.base_catch_rate, row.weight, row.image_url, row.emoji]
  );
}

async function upsertPokemonCatalog(row) {
  await pool.query(
    `INSERT INTO pokemon_catalog
      (pokemon_name, display_name, type_1, type_2, rarity, height, weight, base_experience, capture_rate, info, image_url, local_image_path, map_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
      display_name = VALUES(display_name),
      type_1 = VALUES(type_1),
      type_2 = VALUES(type_2),
      rarity = VALUES(rarity),
      height = VALUES(height),
      weight = VALUES(weight),
      base_experience = VALUES(base_experience),
      capture_rate = VALUES(capture_rate),
      info = VALUES(info),
      image_url = VALUES(image_url),
      local_image_path = VALUES(local_image_path),
      map_name = VALUES(map_name)`,
    [
      row.pokemon_name,
      row.display_name,
      row.type_1,
      row.type_2,
      row.rarity,
      row.height,
      row.weight,
      row.base_experience,
      row.capture_rate,
      row.info,
      row.image_url,
      row.local_image_path,
      row.map_name,
    ]
  );
}

async function syncPokemonData({ limit, offset }) {
  const list = await fetchJson(`https://pokeapi.co/api/v2/pokemon?limit=${limit}&offset=${offset}`);
  const entries = Array.isArray(list.results) ? list.results : [];

  const mapByName = await seedMaps();
  let downloaded = 0;

  for (let i = 0; i < entries.length; i++) {
    const basic = entries[i];

    try {
      const pokemon = await fetchJson(basic.url);
      const species = await fetchJson(pokemon.species.url);

      const types = Array.isArray(pokemon.types)
        ? pokemon.types.sort((a, b) => a.slot - b.slot).map((x) => x.type.name)
        : [];

      const primaryType = types[0] || "normal";
      const mapName = pickMapName(primaryType);
      const mapId = mapByName.get(mapName) || [...mapByName.values()][0];

      const captureRate = Number(species.capture_rate || 120);
      const rarity = getRarity(captureRate);
      const baseCatchRate = Math.max(4, Math.min(90, Math.round((captureRate / 255) * 100)));

      const flavor = (species.flavor_text_entries || []).find((x) => x.language?.name === "en");
      const genus = (species.genera || []).find((x) => x.language?.name === "en");
      const info = normalizeText(`${genus?.genus || "Pokemon"}. ${flavor?.flavor_text || "No description."}`);

      const artwork =
        pokemon?.sprites?.other?.["official-artwork"]?.front_default ||
        pokemon?.sprites?.other?.dream_world?.front_default ||
        pokemon?.sprites?.front_default ||
        null;

      const localRelative = path.join("assets", "image", "pokemon", `${String(pokemon.id).padStart(3, "0")}-${pokemon.name}.png`).replace(/\\/g, "/");
      const localAbsolute = path.join(ROOT_DIR, localRelative);

      if (artwork) {
        const ok = await downloadImage(artwork, localAbsolute);
        if (ok) downloaded++;
      }

      const displayName = titleCase(pokemon.name);

      await upsertPokemonCatalog({
        pokemon_name: pokemon.name,
        display_name: displayName,
        type_1: types[0] || null,
        type_2: types[1] || null,
        rarity,
        height: Number(pokemon.height || 0),
        weight: Number(pokemon.weight || 0),
        base_experience: Number(pokemon.base_experience || 0),
        capture_rate: captureRate,
        info,
        image_url: artwork,
        local_image_path: localRelative,
        map_name: mapName,
      });

      await upsertMapPokemon({
        map_id: mapId,
        pokemon_name: pokemon.name,
        rarity,
        base_catch_rate: baseCatchRate,
        weight: rarityWeight(rarity),
        image_url: artwork,
        emoji: rarityEmoji(rarity),
      });

      if ((i + 1) % 15 === 0) {
        console.log(`Da dong bo ${i + 1}/${entries.length} Pokemon...`);
      }

      await sleep(120);
    } catch (err) {
      console.error(`Loi dong bo ${basic.name}:`, err.message || err);
    }
  }

  return { total: entries.length, downloaded };
}

async function main() {
  const limitArg = Number(process.argv[2] || 151);
  const offsetArg = Number(process.argv[3] || 0);
  const limit = Number.isFinite(limitArg) && limitArg > 0 ? Math.floor(limitArg) : 151;
  const offset = Number.isFinite(offsetArg) && offsetArg >= 0 ? Math.floor(offsetArg) : 0;

  try {
    console.log("Dang khoi tao schema Pokemon...");
    await ensureSchema();
    await reconcileLegacySchema();
    await fsp.mkdir(POKEMON_IMAGE_DIR, { recursive: true });

    console.log("Dang seed map, item va reward...");
    await seedMaps();
    await seedItems();
    await seedCollectionRewards();

    console.log(`Dang lay du lieu Pokemon (limit=${limit}, offset=${offset})...`);
    const result = await syncPokemonData({ limit, offset });

    console.log("Hoan tat dong bo Pokemon!");
    console.log(`Tong Pokemon da xu ly: ${result.total}`);
    console.log(`Anh vua tai moi: ${result.downloaded}`);
  } catch (err) {
    console.error("Sync that bai:", err);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
  }
}

main();
