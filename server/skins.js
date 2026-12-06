// Minecraft skins: one per account, shown in game to everyone who plays.
// The game looks a player up by their offline-mode UUID (the account name is
// the player name), so the row stores that UUID next to the PNG.
// "Copy from a Java username" reads the public profile (through PlayerDB, see
// javaProfile); it never asks for, or handles, a Microsoft sign-in.
import { NAME_RE, fail, json, limit, text } from "./util.js";

export const MAX_SKIN_BYTES = 24 * 1024;
const MAX_REMOTE_BYTES = 64 * 1024;
export const SKIN_MODELS = new Set(["classic", "slim"]);
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const hexOf = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function base64ToBytes(b64) {
  if (typeof b64 !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null;
  try { return Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)); } catch { return null; }
}

/**
 * Checks the PNG's chunk layout and that it is skin-sized (64x64, or the old
 * 64x32). `strict` is for stored skins, which the page re-encodes as plain
 * 8-bit RGB(A); Mojang's own files may use any valid colour type.
 */
export function checkSkinPng(bytes, strict = true) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 57) return null;
  if (!PNG_SIG.every((b, i) => bytes[i] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8, ihdr = null, idat = false, end = false;
  while (at + 12 <= bytes.length) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (len > bytes.length - at - 12) return null;
    if (!ihdr) {
      if (type !== "IHDR" || len !== 13) return null;
      ihdr = {
        width: view.getUint32(at + 8), height: view.getUint32(at + 12),
        depth: bytes[at + 16], color: bytes[at + 17], extra: bytes[at + 18] | bytes[at + 19] | (bytes[at + 20] > 1 ? 1 : 0),
      };
    } else if (type === "IDAT") idat = true;
    at += 12 + len;
    if (type === "IEND") { end = true; break; }
  }
  if (!ihdr || !idat || !end || at !== bytes.length || ihdr.extra) return null;
  if (ihdr.width !== 64 || (ihdr.height !== 64 && ihdr.height !== 32)) return null;
  if (strict && (ihdr.depth !== 8 || (ihdr.color !== 6 && ihdr.color !== 2))) return null;
  return { width: ihdr.width, height: ihdr.height };
}

/** Vanilla's offline-mode UUID for a player name, as 32 hex digits. */
export async function offlineUuid(name) {
  const hash = new Uint8Array(await crypto.subtle.digest("MD5", new TextEncoder().encode(`OfflinePlayer:${name}`)));
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return hexOf(hash);
}

const skinOut = (row) => (row ? { model: row.model, hash: row.hash, png: row.png } : null);

/** GET /api/skin/u/<uuid>: which skin a player wears, for the game. */
export async function skinForUuid(db, uuid) {
  const rows = (await db.prepare(
    "SELECT s.model, s.hash, u.name FROM skins s JOIN users u ON u.id = s.user_id "
    + "WHERE s.uuid = ? AND u.banned = 0 AND u.disabled = 0").bind(uuid).all()).results;
  // A renamed account plays under a new UUID; its old row must not match.
  for (const row of rows) if (await offlineUuid(row.name) === uuid) return { model: row.model, hash: row.hash };
  return null;
}

/** GET /api/skin/t/<sha256>: the PNG itself (content-addressed, so cached forever). */
export async function skinPng(db, hash) {
  const row = await db.prepare("SELECT png FROM skins WHERE hash = ? LIMIT 1").bind(hash).first();
  return row ? base64ToBytes(row.png) : null;
}

// Mojang's API answers 403 to every request from Cloudflare's servers (all of
// api.mojang.com, api.minecraftservices.com and sessionserver, checked 2026-11-01),
// so the name goes through PlayerDB. It hands back Mojang's own textures property;
// the skin file itself still comes from textures.minecraft.net, which does answer.
async function javaProfile(name) {
  const res = await fetch(`https://playerdb.co/api/player/minecraft/${encodeURIComponent(name)}`, {
    headers: { accept: "application/json", "user-agent": "MC-Web (mcweb-8ek.pages.dev)" },
    signal: AbortSignal.timeout(8000),
  });
  const out = await res.json().catch(() => null);
  if (out?.code === "minecraft.invalid_username") return null;
  if (!res.ok || !out?.success || !out.data?.player) throw new Error(`PlayerDB ${res.status} ${out?.code || ""}`);
  const p = out.data.player;
  return { id: String(p.raw_id || "").toLowerCase(), name: p.username, properties: p.properties };
}

/** The public skin of a Java Edition account, by username. */
async function javaSkin(name) {
  const profile = await javaProfile(name);
  if (!profile) return { error: `No Java Edition player is called ${name}.` };
  if (!/^[0-9a-f]{32}$/.test(profile.id)) throw new Error("bad profile id");
  const prop = profile.properties?.find?.((p) => p?.name === "textures");
  let skin = null;
  try { skin = JSON.parse(atob(String(prop?.value || ""))).textures?.SKIN; } catch {}
  if (!skin?.url) return { error: `${profile.name || name} uses a default skin, so there's nothing to copy.` };
  const url = new URL(String(skin.url));
  if (url.hostname !== "textures.minecraft.net" || !/^\/texture\/[0-9a-f]{20,80}$/.test(url.pathname)) throw new Error("unexpected skin host");
  url.protocol = "https:";
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_REMOTE_BYTES || !checkSkinPng(bytes, false)) return { error: "That skin file couldn't be read." };
  return {
    name: String(profile.name || name),
    model: skin.metadata?.model === "slim" ? "slim" : "classic",
    png: bytesToBase64(bytes),
  };
}

export const skinRoutes = {
  async skin(c) {
    const row = await c.db.prepare("SELECT model, hash, png FROM skins WHERE user_id = ?").bind(c.user.id).first();
    return json({ skin: skinOut(row) });
  },

  async "skin-set"(c, body) {
    const model = text(body.model, 10);
    if (!SKIN_MODELS.has(model)) return fail("Pick Classic or Slim arms.");
    const bytes = base64ToBytes(body.png);
    if (!bytes || bytes.length > MAX_SKIN_BYTES) return fail("That skin file is too big or isn't a PNG.");
    const size = checkSkinPng(bytes);
    if (!size) return fail("Skins are 64×64 PNG images (or the older 64×32).");
    if (!(await limit(c, `skin:${c.user.id}`, 30, 3_600_000))) return fail("You've changed your skin a lot. Try again in a bit.", 429);
    const hash = hexOf(await crypto.subtle.digest("SHA-256", bytes));
    const png = bytesToBase64(bytes);
    // Old 64x32 skins have no slim layout.
    const finalModel = size.height === 32 ? "classic" : model;
    await c.db.prepare("INSERT OR REPLACE INTO skins (user_id, uuid, hash, model, png, updated) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(c.user.id, await offlineUuid(c.user.name), hash, finalModel, png, c.now).run();
    return json({ skin: { model: finalModel, hash, png } });
  },

  async "skin-clear"(c) {
    await c.db.prepare("DELETE FROM skins WHERE user_id = ?").bind(c.user.id).run();
    return json({ skin: null });
  },

  async "skin-java"(c, body) {
    const name = text(body.name, 16);
    if (!NAME_RE.test(name)) return fail("Java usernames are 3-16 letters, digits or underscores.");
    if (!(await limit(c, `skinjava:${c.user.id}`, 10, 600_000))) return fail("Too many lookups. Try again in a few minutes.", 429);
    try {
      const out = await javaSkin(name);
      return out.error ? fail(out.error, 404) : json(out);
    } catch (e) {
      console.error("java skin lookup", e?.message || e);
      return fail("Couldn't reach Minecraft's skin servers. Try again later.", 502);
    }
  },
};
