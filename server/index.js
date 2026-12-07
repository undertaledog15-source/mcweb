// Launcher API router (Cloudflare Pages Function at /api/*, D1 binding DB,
// Durable Object binding RT for live pushes and voice signalling).
//
// Writes are POST JSON. Browsers authenticate with the HttpOnly session
// cookie; every POST must also carry "X-Launcher: 1" (a header a cross-site
// form or image can't send) and, when the browser says where it came from,
// a same-origin Origin / Sec-Fetch-Site.
import { adminRoutes } from "./admin.js";
import { adminXRoutes, testRoutes } from "./adminx.js";
import { featureRoutes, publicFeatureRoutes } from "./features.js";
import { inviteRoutes, publicInviteRoutes } from "./invites.js";
import { noticeRoutes } from "./notices.js";
import { publicStatusRoutes } from "./status.js";
import { nametagRoutes } from "./nametags.js";
import { embedRoutes } from "./embeds.js";
import { accountBlock, authRoutes, authed, sessionCookie, sessionRoutes } from "./auth.js";
import { feedbackRoutes } from "./feedback.js";
import { gameGate, gameRoutes } from "./games.js";
import { mcRoutes } from "./mcserver.js";
import { hzRoutes } from "./hzserver.js";
import { hostingRoutes, publicHostingRoutes } from "./hosting.js";
import { balatroModRoutes } from "./balatromods.js";
import { yargSongRoutes } from "./yargsongs.js";
import { sequelRoutes } from "./sequel.js";
import { meter, meteredDb } from "./meter.js";
import { patchNoteRoutes } from "./patchnotes.js";
import { searchRoutes } from "./search.js";
import { serverRoutes } from "./servers.js";
import { skinForUuid, skinPng, skinRoutes } from "./skins.js";
import { statRoutes } from "./stats.js";
import { streamingRoutes } from "./streaming.js";
import { presence, socialRoutes } from "./social.js";
import { timeRoutes } from "./times.js";
import { turnRoutes } from "./turn.js";
import { avatarTag, fail, json, sha256 } from "./util.js";
import { voiceRoutes } from "./voice.js";
import { huntRoutes } from "./hunt.js";
import { jackboxRoutes } from "./jackbox.js";
import { casinoRoutes } from "./casino.js";
import { wispSocket } from "./wisp.js";
import { robloxBeat, robloxPassRoutes } from "./roblox-pass.js";

const PUBLIC = { ...authRoutes, ...publicFeatureRoutes, ...publicInviteRoutes, ...publicStatusRoutes, ...publicHostingRoutes };
const PRIVATE = { ...balatroModRoutes, ...yargSongRoutes, ...sessionRoutes, ...gameRoutes, ...patchNoteRoutes, ...skinRoutes, ...socialRoutes, ...serverRoutes, ...searchRoutes, ...statRoutes, ...timeRoutes, ...voiceRoutes, ...turnRoutes, ...adminRoutes, ...nametagRoutes, ...embedRoutes, ...feedbackRoutes, ...mcRoutes, ...hzRoutes, ...sequelRoutes, ...streamingRoutes, ...featureRoutes, ...inviteRoutes, ...noticeRoutes, ...adminXRoutes, ...testRoutes, ...hostingRoutes, ...huntRoutes, ...jackboxRoutes, ...casinoRoutes, ...robloxPassRoutes };
const WHILE_SUSPENDED = new Set(["logout", "boot"]);

const hub = (env) => env.RT.get(env.RT.idFromName("hub"));
// Every open tab heartbeats at least every few minutes (even a throttled background
// tab), so nobody quiet for this long has a live connection to push to.
const PUSH_WINDOW_MS = 15 * 60_000;
/**
 * Live pushes for this request, sent to the hub as one call, to the people who
 * could be connected only. Each hub call is a billed Durable Object request, so
 * one whose people are all offline is skipped (a cheap D1 lookup instead).
 */
async function sendNotes(env, notes, self, now) {
  const ids = [...new Set(notes.flatMap((n) => (Array.isArray(n.ids) ? n.ids : [])))].filter((id) => id !== self && Number.isInteger(id));
  const on = new Set([self]);
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const rows = (await env.DB.prepare(`SELECT id FROM users WHERE id IN (${part.map(() => "?").join(",")}) AND last_seen > ?`).bind(...part, now - PUSH_WINDOW_MS).all()).results;
    for (const r of rows) on.add(r.id);
  }
  const live = notes.map((n) => (Array.isArray(n.ids) ? { ...n, ids: n.ids.filter((id) => on.has(id)) } : n)).filter((n) => !Array.isArray(n.ids) || n.ids.length);
  if (live.length) await hub(env).fetch("https://hub/notify", { method: "POST", body: JSON.stringify(live) });
}

function sameOrigin(request) {
  const own = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin && origin !== own) return false;
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

async function context(request, env) {
  const ip = request.headers.get("cf-connecting-ip") || "";
  // (the rows each request reads and writes, for the Usage page's player list: meter.js)
  const tally = { read: 0, written: 0 };
  return {
    db: meteredDb(env.DB, tally), tally, env, request, now: Date.now(), notes: [], cookies: [], user: null, tokenHash: null,
    ip: ip ? (await sha256("launcher-ip:" + ip)).slice(0, 16) : "",
  };
}

// Books a signed-in request to its player (meter.js).
function count(c, waitUntil) {
  const due = meter(c.env.DB, c.user?.id, c.now, c.tally);
  if (due) waitUntil(due);
}

function finish(c, res) {
  if (!c.cookies.length) return res;
  const out = new Response(res.body, res);
  for (const cookie of c.cookies) out.headers.append("set-cookie", cookie);
  return out;
}

export async function onRequest({ request, env, params, waitUntil }) {
  const route = Array.isArray(params.path) ? params.path.join("/") : String(params.path || "");
  if (!env.DB) return fail("The launcher isn't set up on this server.", 503);

  if (request.method === "GET" && /^img\/[0-9a-f]{32}$/.test(route)) {
    const row = await env.DB.prepare("SELECT data FROM images WHERE id = ?").bind(route.slice(4)).first();
    if (!row) return new Response("not found", { status: 404 });
    const [, type, b64] = row.data.match(/^data:(image\/\w+);base64,(.*)$/);
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    return new Response(bytes, {
      headers: { "content-type": type, "cache-control": "private, max-age=604800, immutable", "x-content-type-options": "nosniff" },
    });
  }

  // A profile picture by its link (util.js avatarUrl): sent once, then cached until it changes.
  if (request.method === "GET" && /^av\/[A-Za-z0-9_]{3,16}\/[0-9a-f]{28}$/.test(route)) {
    const [, name, tag] = route.split("/");
    const row = await env.DB.prepare("SELECT avatar FROM users WHERE name = ?").bind(name).first();
    const m = row?.avatar && avatarTag(row.avatar) === tag && row.avatar.match(/^data:(image\/\w+);base64,(.*)$/);
    if (!m) return new Response("not found", { status: 404, headers: { "cache-control": "no-store" } });
    const bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
    return new Response(bytes, {
      headers: { "content-type": m[1], "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" },
    });
  }

  // Skins, for the game: which skin a player wears (signed-in only), and the PNG by its hash.
  if (request.method === "GET" && /^skin\/u\/[0-9a-f]{32}$/.test(route)) {
    if (!sameOrigin(request)) return fail("Wrong origin.", 403);
    const c = await context(request, env);
    const auth = await authed(c);
    if (!auth || accountBlock(auth.user, c.now)) return fail("Signed out.", 401);
    const skin = await skinForUuid(env.DB, route.slice(7));
    return skin ? json(skin) : fail("No skin.", 404);
  }
  if (request.method === "GET" && /^skin\/t\/[0-9a-f]{64}$/.test(route)) {
    const bytes = await skinPng(env.DB, route.slice(7));
    if (!bytes) return new Response("not found", { status: 404 });
    return new Response(bytes, {
      headers: { "content-type": "image/png", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" },
    });
  }

  if (request.method === "GET" && route === "relay") {
    if (request.headers.get("upgrade") !== "websocket" || !env.RT) return fail("WebSocket only.", 426);
    const id = new URL(request.url).searchParams.get("id") || "";
    // ("mcweb-hz-" ids are Horizon's friends' worlds: only server/hzfriends.js hands those out, to signed-in accounts)
    if (!/^mcweb-[A-Za-z0-9-]{4,40}$/.test(id) || id.startsWith("mcweb-hz-")) return fail("Bad id.", 400);
    return hub(env).fetch("https://hub/relay?id=" + encodeURIComponent(id), { headers: request.headers });
  }

  if (request.method === "GET" && route === "ws") {
    if (request.headers.get("upgrade") !== "websocket" || !env.RT) return fail("WebSocket only.", 426);
    if (!sameOrigin(request)) return fail("Wrong origin.", 403);
    const c = await context(request, env);
    // Old clients sent their key in the subprotocol ("k.<key>").
    const proto = (request.headers.get("sec-websocket-protocol") || "").split(",")[0].trim();
    const auth = await authed(c, proto.startsWith("k.") ? proto.slice(2) : undefined);
    if (!auth || accountBlock(auth.user, c.now)) return fail("Signed out.", 401);
    c.user = auth.user;
    count(c, waitUntil);
    const headers = new Headers(request.headers);
    headers.set("x-uid", String(auth.user.id));
    return hub(env).fetch("https://hub/ws", { headers });
  }

  // The Roblox page's encrypted tunnel (server/wisp.js): only for accounts that may open that page.
  if (request.method === "GET" && route === "wisp") {
    if (request.headers.get("upgrade") !== "websocket") return fail("WebSocket only.", 426);
    if (!sameOrigin(request)) return fail("Wrong origin.", 403);
    const c = await context(request, env);
    const auth = await authed(c);
    if (!auth || accountBlock(auth.user, c.now)) return fail("Signed out.", 401);
    if (!(await gameGate(c.db, auth.user, "/games/roblox/")).ok) return fail("Not allowed.", 403);
    c.user = auth.user;
    count(c, waitUntil);
    return wispSocket();
  }

  // The Roblox lobby's presence beat (server/roblox-pass.js): signed by its pass, sent by the lobby's worker.
  if (request.method === "POST" && route === "roblox_beat") {
    let body;
    try { body = JSON.parse((await request.text()).slice(0, 2000)); } catch { body = {}; }
    const c = await context(request, env);
    c.presence = (u) => presence(u, c.now);
    try {
      return finish(c, await robloxBeat(c, body && typeof body === "object" ? body : {}));
    } catch (e) {
      console.error("api error", route, e?.stack || e);
      return finish(c, fail("Something went wrong on the server. Try again.", 500));
    } finally {
      count(c, waitUntil);
    }
  }

  if (request.method !== "POST") return fail("POST only.", 405);
  const isPublic = Object.hasOwn(PUBLIC, route);
  const handler = isPublic ? PUBLIC[route] : Object.hasOwn(PRIVATE, route) ? PRIVATE[route] : null;
  if (!handler) return fail("Not found.", 404);
  const legacyBearer = (request.headers.get("authorization") || "").startsWith("Bearer ");
  if (!sameOrigin(request) || (request.headers.get("x-launcher") !== "1" && !legacyBearer)) return fail("Request blocked.", 403);
  let body;
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  if (!body || typeof body !== "object") body = {};
  const c = await context(request, env);
  c.presence = (u) => presence(u, c.now);
  try {
    if (!isPublic) {
      const auth = await authed(c);
      if (!auth) return finish(c, fail("Signed out. Log in again.", 401, { signedOut: true }));
      Object.assign(c, auth);
      const block = accountBlock(c.user, c.now);
      if (block?.gone) {
        c.cookies.push(sessionCookie(null));
        return finish(c, fail(block.error, 401, { signedOut: true, ...block }));
      }
      if (block && !WHILE_SUSPENDED.has(route)) return finish(c, fail(block.error, 403, block));
      if (block && route === "boot") return finish(c, fail(block.error, 403, block));
    }
    const res = await handler(c, body);
    if (c.notes.length && env.RT) waitUntil(sendNotes(env, c.notes, c.user?.id, c.now).catch(() => {}));
    return finish(c, res);
  } catch (e) {
    console.error("api error", route, e?.stack || e);
    return finish(c, fail("Something went wrong on the server. Try again.", 500));
  } finally {
    count(c, waitUntil);
  }
}
