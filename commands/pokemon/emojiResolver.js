function isUnicodeEmoji(text) {
  return /\p{Extended_Pictographic}/u.test(String(text || ""));
}

function parseCustomEmojiTag(raw) {
  const m = String(raw || "").match(/^<(a?):([a-zA-Z0-9_]+):(\d+)>$/);
  if (!m) return null;
  return { id: m[3], name: m[2], animated: m[1] === "a" };
}

function resolveDbEmoji(rawEmoji) {
  const text = String(rawEmoji || "").trim();
  if (!text) return null;

  const parsed = parseCustomEmojiTag(text);
  if (parsed) {
    return {
      display: text,
      component: { id: parsed.id, name: parsed.name, animated: parsed.animated },
    };
  }

  if (isUnicodeEmoji(text)) {
    return {
      display: text,
      component: text,
    };
  }

  return null;
}

function safeDisplayEmoji(rawDisplay) {
  const text = String(rawDisplay || "").trim();
  if (!text || text.includes("�")) return "🐾";
  return text;
}

async function resolvePokemonEmoji(guild, pokemonName, fallbackEmoji, localImagePath, client) {
  const dbEmoji = resolveDbEmoji(fallbackEmoji);
  if (dbEmoji) return dbEmoji;

  return { display: "🐾", component: "🐾" };
}

module.exports = {
  resolveDbEmoji,
  resolvePokemonEmoji,
  safeDisplayEmoji,
};
