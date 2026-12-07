// Name tags: little labels admins make and give to people, shown by their
// name across the website (chat, member lists, friends, profiles). Website
// only: games never see them. The tag list (looks) is the settings row
// NAMETAGS_KEY; who wears which is the name_tags table (friends/migrate-29.sql).
// Boot (server/games.js) sends both to every page: site.nametags.
import { adminPerms } from "./auth.js";
import { audit, fail, json, putSetting, setting } from "./util.js";

export const NAMETAGS_KEY = "nametags";
const MAX_TAGS = 60;
const MAX_MEMBERS = 2000; // per tag
const MAX_IMG = 24_000; // characters of a data: URL (a 64 px picture is a few KB)
const ID_RE = /^[a-z0-9]{1,16}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const IMG_RE = /^data:image\/(?:png|webp|gif|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
export const STYLES = ["filled", "soft", "outline", "plain"];

const str = (v, max) => String(v ?? "").trim().slice(0, max);
/** One tag's looks, checked: { id, text, color, bg, style, icon, img, desc, bold, glow } or an error string. */
function cleanTag(t) {
  if (!t || typeof t !== "object") return "A tag is missing.";
  const id = String(t.id || "");
  if (!ID_RE.test(id)) return "A tag has a bad id.";
  const text = str(t.text, 32);
  const icon = str(t.icon, 16); // an emoji or a couple of letters
  const img = t.img ? String(t.img) : "";
  if (!text && !icon && !img) return "Each tag needs text, an emoji or a picture.";
  if (img && (img.length > MAX_IMG || !IMG_RE.test(img))) return `The picture on "${text || id}" is too big or isn't an image. Use a small PNG, WebP, GIF or JPEG.`;
  const color = COLOR_RE.test(t.color) ? t.color.toLowerCase() : "#ffffff";
  const bg = COLOR_RE.test(t.bg) ? t.bg.toLowerCase() : "#5865f2";
  const style = STYLES.includes(t.style) ? t.style : "filled";
  return { id, text, color, bg, style, icon, img, desc: str(t.desc, 140), bold: !!t.bold, glow: !!t.glow };
}

export const parseTags = (v) => {
  try { const t = JSON.parse(v || "[]"); return Array.isArray(t) ? t : []; } catch { return []; }
};

/** Boot's step: who wears which tag, by name. */
export const nametagWhoStep = (db) => db.prepare("SELECT n.tag_id AS t, u.name FROM name_tags n JOIN users u ON u.id = n.user_id ORDER BY n.rowid");
/** site.nametags from the settings row and that step's rows. */
export function nametagsFrom(v, rows) {
  const tags = parseTags(v);
  if (!tags.length) return null;
  const known = new Set(tags.map((t) => t.id));
  const who = {};
  for (const r of rows) if (known.has(r.t)) (who[r.name.toLowerCase()] ||= []).push(r.t);
  return { tags, who };
}

async function allowed(c) {
  const perms = await adminPerms(c.db, c.user);
  return perms === null || perms.includes("name_tags") ? null : fail("You don't have permission to do that.", 403);
}

export const nametagRoutes = {
  /** Admin > Name tags: every tag with who wears it. */
  async admin_nametags(c) {
    const deny = await allowed(c);
    if (deny) return deny;
    const [v, rows, everyone] = await Promise.all([setting(c.db, NAMETAGS_KEY), nametagWhoStep(c.db).all(),
      c.db.prepare("SELECT name FROM users WHERE disabled = 0 OR disabled IS NULL ORDER BY name COLLATE NOCASE LIMIT 5000").all()]);
    const members = {};
    for (const r of rows.results) (members[r.t] ||= []).push(r.name);
    // people: every account name, for the add box's suggestions and its spelling check.
    return json({ tags: parseTags(v).map((t) => ({ ...t, members: members[t.id] || [] })), styles: STYLES, people: everyone.results.map((r) => r.name) });
  },

  /** { tags: [{ id, text, color, bg, style, icon, img, desc, bold, glow, members: [names] }] }: the whole list, replaced. */
  async admin_nametags_save(c, body) {
    const deny = await allowed(c);
    if (deny) return deny;
    if (!Array.isArray(body.tags) || body.tags.length > MAX_TAGS) return fail(`Make at most ${MAX_TAGS} tags.`);
    const tags = [];
    const pairs = [];
    const names = new Set();
    const typed = new Map(); // (lowercase -> as the admin wrote it, for the error)
    for (const raw of body.tags) {
      const t = cleanTag(raw);
      if (typeof t === "string") return fail(t);
      if (tags.some((x) => x.id === t.id)) return fail("Two tags have the same id.");
      tags.push(t);
      const members = Array.isArray(raw.members) ? raw.members : [];
      if (members.length > MAX_MEMBERS) return fail(`A tag can go on at most ${MAX_MEMBERS} people.`);
      for (const n of members) {
        const name = str(n, 256).toLowerCase();
        if (!name) continue;
        typed.set(name, str(n, 256));
        names.add(name);
        pairs.push([t.id, name]);
      }
    }
    // Names -> account ids (case doesn't matter); a name that isn't anyone stops the save.
    const found = names.size ? (await c.db.prepare("SELECT id, name FROM users WHERE lower(name) IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify([...names])).all()).results : [];
    const idOf = new Map(found.map((r) => [r.name.toLowerCase(), r.id]));
    const missing = [...names].filter((n) => !idOf.has(n)).map((n) => typed.get(n));
    if (missing.length) return fail(`No account is called ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` (and ${missing.length - 5} more)` : ""}.`);
    const rows = [...new Set(pairs.map(([t, n]) => `${t}\u0000${idOf.get(n)}`))].map((k) => { const [t, id] = k.split("\u0000"); return [t, Number(id)]; });
    const text = JSON.stringify(tags);
    if (text.length > 900_000) return fail("The tags are too big all together. Use smaller pictures.");
    await c.db.batch([
      c.db.prepare("DELETE FROM name_tags"),
      ...(rows.length ? [c.db.prepare("INSERT INTO name_tags (tag_id, user_id) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)").bind(JSON.stringify(rows))] : []),
    ]);
    await putSetting(c, NAMETAGS_KEY, tags.length ? text : null);
    await audit(c, "admin.name_tags", "setting", NAMETAGS_KEY, { tags: tags.length, given: rows.length });
    c.notes.push({ ids: "all", event: { t: "site" } });
    return json({ ok: true });
  },
};
