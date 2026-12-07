// Website administration. The head admin is users.id 1 (never matched by
// name) and holds every permission. Other admins hold only what the head admin
// granted them. Nobody can act on the head admin, and only the head admin can
// act on other admins. Admins never see message contents.
import { folderRef } from "./balatromods.js";
import { weeklyDigest } from "./adminx.js";
import { INVITE_RE, RECOVERY_TTL, adminPerms, inviteCode, lookOf } from "./auth.js";
import { GAME_ID_RE, GAME_PATH_RE, GAME_STATES } from "./games.js";
import { credit, wallet } from "./chips.js";
import { removeTime } from "./times.js";
import { pruneUsage } from "./meter.js";
import { activeSlots, billingDay, looks, playerHours, playerUsage, signups, siteUsage } from "./usage.js";
import {
  DAY, HEAD_ADMIN_ID, NAME_RE, audit, avatarUrl, fail, int, json, putSetting, pwHash, randomKey, setting, sha256, text, userById, userByName,
} from "./util.js";

export const ADMIN_PERMS = {
  view_accounts: "See the account list and account details",
  suspend: "Suspend and unsuspend accounts",
  ban: "Ban and unban accounts",
  revoke_sessions: "Log accounts out everywhere",
  recovery: "Make password recovery codes",
  rename: "Rename accounts",
  disable: "Disable and restore accounts",
  game_access: "Change which games an account can play",
  game_registry: "Add and edit games in the library",
  patch_notes: "Write and edit games' patch notes",
  servers: "See and delete social servers",
  leaderboards: "Remove entries from game leaderboards",
  banner: "Set the announcement banner everyone sees",
  site_settings: "Change the Downloads link",
  view_audit: "Read the audit log",
  view_usage: "See the site's Cloudflare usage and what's left this month",
  feedback: "Read and answer players' feedback and support requests",
  horizon: "Edit the Horizon Server's Sequel: border tiers, tribute, rewards, buffs and events",
  name_tags: "Make name tags and give them to people (shown by their name on the website)",
  invite_codes: "Make one-time sign-up codes (each lets one person make an account)",
};
// The sign-up phrase and admin grants are the head admin's alone.

const isHead = (c) => c.user.id === HEAD_ADMIN_ID;
const needs = (perm) => async (c) => {
  const perms = await adminPerms(c.db, c.user);
  if (perms === null || perms.includes(perm)) return null;
  return fail("You don't have permission to do that.", 403);
};
const headOnly = (c) => (isHead(c) ? null : fail("Only the head admin can do that.", 403));

async function isAdmin(db, id) {
  return id === HEAD_ADMIN_ID || !!(await db.prepare("SELECT 1 FROM admin_grants WHERE user_id = ?").bind(id).first());
}
/** Loads the target account and checks the caller may act on it. */
async function target(c, body) {
  const t = await userById(c.db, body.id);
  if (!t) return { error: fail("No such account.", 404) };
  if (t.id === HEAD_ADMIN_ID) return { error: fail("Nobody can change the head admin's account here.", 403) };
  if (t.id === c.user.id) return { error: fail("Use your own settings for your account.", 403) };
  if (!isHead(c) && await isAdmin(c.db, t.id)) return { error: fail("Only the head admin can act on another admin.", 403) };
  return { t };
}
const kickOut = (c, id) => c.notes.push({ ids: [id], event: { t: "signedout" } });

function accountRow(u, now, admins) {
  return {
    id: u.id, name: u.name, avatar: avatarUrl(u.name, u.avatar), created: u.created, lastSeen: u.last_seen || null,
    online: !u.left_site && now - u.last_seen < 120_000,
    banned: !!u.banned, disabled: !!u.disabled, suspendedUntil: u.suspended_until > now ? u.suspended_until : null,
    reason: u.mod_reason || null, admin: u.id === HEAD_ADMIN_ID ? "head" : admins.has(u.id) ? "admin" : null,
  };
}

const routes = {
  async grant_chips(c, body) {
    const deny = headOnly(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    if (t.disabled || t.banned) return fail("This account cannot receive chips.", 400);
    const { amount } = body;
    if (!Number.isSafeInteger(amount) || amount < 1) {
      return fail("Enter a positive whole number within the supported chip range.", 400);
    }
    await wallet(c.db, t.id, c.now);
    const result = await credit(c.db, t.id, amount, "casino", "admin_grant", c.now, Number.MAX_SAFE_INTEGER);
    if (!result.ok) return fail("That grant would exceed the supported wallet balance.", 409);
    return json({ chips: result.chips });
  },
  async overview(c) {
    const { db, now } = c;
    // The counts and the caller's permissions at the same time (adminPerms asks nothing of the head admin).
    const [perms, [users, online, servers, sessions]] = await Promise.all([adminPerms(db, c.user), db.batch([
      db.prepare("SELECT COUNT(*) AS n FROM users WHERE disabled = 0"),
      db.prepare("SELECT COUNT(*) AS n FROM users WHERE left_site = 0 AND last_seen > ?").bind(now - 120_000),
      db.prepare("SELECT COUNT(*) AS n FROM servers"),
      db.prepare("SELECT COUNT(*) AS n FROM sessions"),
    ])]);
    await weeklyDigest(c);
    return json({
      head: isHead(c), perms: perms === null ? Object.keys(ADMIN_PERMS) : perms, permInfo: ADMIN_PERMS,
      counts: { users: users.results[0].n, online: online.results[0].n, servers: servers.results[0].n, sessions: sessions.results[0].n },
    });
  },

  async users(c, body) {
    const deny = await needs("view_accounts")(c);
    if (deny) return deny;
    const { db, now } = c;
    const q = text(body.q, 16).replace(/[%_]/g, "");
    const like = `%${q}%`;
    // Filters run in the database so they cover every account, not just one page; pages go by id (after = last id seen).
    const VIEWS = {
      all: ["1 = 1", []],
      online: ["left_site = 0 AND last_seen > ?", [now - 120_000]],
      admins: ["(id = ? OR id IN (SELECT user_id FROM admin_grants))", [HEAD_ADMIN_ID]],
      held: ["(banned = 1 OR disabled = 1 OR suspended_until > ?)", [now]],
    };
    const view = Object.hasOwn(VIEWS, body.view) ? body.view : "all";
    const after = Math.max(0, Math.floor(Number(body.after)) || 0);
    // 100 per page; a refresh after a change asks for everything already shown (limit), up to 2000.
    const PAGE = Math.min(2000, Math.max(100, Math.floor(Number(body.limit)) || 0));
    const [w, b] = VIEWS[view];
    const [page, ...rest] = await db.batch([
      db.prepare(`SELECT * FROM users WHERE name LIKE ? AND ${w} AND id > ? ORDER BY id LIMIT ?`).bind(like, ...b, after, PAGE + 1),
      ...Object.values(VIEWS).map(([vw, vb]) => db.prepare(`SELECT COUNT(*) AS n FROM users WHERE name LIKE ? AND ${vw}`).bind(like, ...vb)),
      db.prepare("SELECT DISTINCT user_id FROM admin_grants"),
    ]);
    const admins = new Set(rest.pop().results.map((r) => r.user_id));
    const counts = Object.fromEntries(Object.keys(VIEWS).map((k, i) => [k, rest[i].results[0].n]));
    const rows = page.results.slice(0, PAGE);
    return json({ users: rows.map((u) => accountRow(u, now, admins)), more: page.results.length > PAGE, counts, view });
  },

  async user(c, body) {
    const deny = await needs("view_accounts")(c);
    if (deny) return deny;
    const { db } = c;
    const u = await userById(db, body.id);
    if (!u) return fail("No such account.", 404);
    const [sessions, access, grants, owned, joined, friends] = await db.batch([
      db.prepare("SELECT created, last_used, agent FROM sessions WHERE user_id = ? ORDER BY last_used DESC").bind(u.id),
      db.prepare("SELECT game_id, allowed FROM game_access WHERE user_id = ?").bind(u.id),
      db.prepare("SELECT perm FROM admin_grants WHERE user_id = ?").bind(u.id),
      db.prepare("SELECT id, name FROM servers WHERE owner = ?").bind(u.id),
      db.prepare("SELECT COUNT(*) AS n FROM server_members WHERE user_id = ?").bind(u.id),
      db.prepare("SELECT COUNT(*) AS n FROM friends WHERE a = ?").bind(u.id),
    ]);
    const admins = new Set(grants.results.length ? [u.id] : []);
    return json({
      user: accountRow(u, c.now, admins),
      sessions: sessions.results.map((s) => ({ created: s.created, lastUsed: s.last_used || s.created, agent: s.agent || "Unknown browser" })),
      access: Object.fromEntries(access.results.map((r) => [r.game_id, !!r.allowed])),
      grants: u.id === HEAD_ADMIN_ID ? Object.keys(ADMIN_PERMS) : grants.results.map((r) => r.perm),
      servers: { owned: owned.results, joined: joined.results[0].n },
      friends: friends.results[0].n,
      look: lookOf(u),
    });
  },

  // Admin > Usage's Themes and layouts: who uses one theme or layout (a count clicked there).
  async look_users(c, body) {
    const deny = await needs("view_usage")(c);
    if (deny) return deny;
    const kind = body.kind === "layout" || body.kind === "layoutPoll" ? body.kind : "palette";
    const id = text(body.id, 24);
    // ("_none": the accounts that never picked one; "week" / "active": seen in the last 7 / 30 days)
    const since = body.who === "week" ? 7 : body.who === "active" ? 30 : 0;
    const { results } = await c.db.prepare(`SELECT id, name, avatar, last_seen FROM users WHERE disabled = 0 AND json_valid(COALESCE(prefs, '{}')) `
      + `AND COALESCE(json_extract(prefs, '$.${kind}'), '_none') = ? ${since ? "AND last_seen > ? " : ""}ORDER BY last_seen DESC LIMIT 500`)
      .bind(id, ...(since ? [c.now - since * 86_400_000] : [])).all();
    return json({ users: results.map((u) => ({ id: u.id, name: u.name, avatar: avatarUrl(u.name, u.avatar), lastSeen: u.last_seen || null })), capped: results.length === 500 });
  },

  async suspend(c, body) {
    const deny = await needs("suspend")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    const days = Number(body.days);
    const until = body.lift ? null : Number.isFinite(days) && days > 0 && days <= 365 ? c.now + Math.round(days * DAY) : -1;
    if (until === -1) return fail("Pick a length from 1 to 365 days.");
    await c.db.prepare("UPDATE users SET suspended_until = ?, mod_reason = ? WHERE id = ?").bind(until, until ? text(body.reason, 200) || null : null, t.id).run();
    if (until) kickOut(c, t.id);
    await audit(c, until ? "admin.suspend" : "admin.unsuspend", "user", t.id, until ? { until, reason: text(body.reason, 200) } : null);
    return json({ ok: true });
  },

  async ban(c, body) {
    const deny = await needs("ban")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    const ban = body.ban !== false;
    const steps = [c.db.prepare("UPDATE users SET banned = ?, mod_reason = ? WHERE id = ?").bind(ban ? 1 : 0, ban ? text(body.reason, 200) || null : null, t.id)];
    if (ban) steps.push(c.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(t.id));
    await c.db.batch(steps);
    if (ban) kickOut(c, t.id);
    await audit(c, ban ? "admin.ban" : "admin.unban", "user", t.id, ban ? { reason: text(body.reason, 200) } : null);
    return json({ ok: true });
  },

  async revoke(c, body) {
    const deny = await needs("revoke_sessions")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    const res = await c.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(t.id).run();
    kickOut(c, t.id);
    await audit(c, "admin.revoke_sessions", "user", t.id, { count: res.meta?.changes || 0 });
    return json({ ok: true });
  },

  async recovery(c, body) {
    const deny = await needs("recovery")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    // 20 characters from a 32-letter alphabet without look-alikes: 100 bits.
    const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    const token = [...bytes].map((b) => ABC[b & 31]).join("");
    await c.db.batch([
      c.db.prepare("UPDATE recovery SET used = ? WHERE user_id = ? AND used IS NULL").bind(c.now, t.id),
      c.db.prepare("INSERT INTO recovery (token_hash, user_id, created, expires, by) VALUES (?, ?, ?, ?, ?)")
        .bind(await sha256(token), t.id, c.now, c.now + RECOVERY_TTL, c.user.id),
    ]);
    await audit(c, "admin.recovery_code", "user", t.id);
    return json({ code: token.match(/.{4}/g).join("-"), expires: c.now + RECOVERY_TTL });
  },

  async rename(c, body) {
    const deny = await needs("rename")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    // Any characters, any length (the user, 2026-11-15); only empty is refused.
    const name = String(body.name ?? "").trim();
    if (!name) return fail("Type a name.");
    const clash = await userByName(c.db, name);
    if (clash && clash.id !== t.id) return fail("That username is taken.", 409);
    await c.db.batch([
      c.db.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, t.id),
      c.db.prepare("UPDATE played SET host = ? WHERE host = ?").bind(name, t.name),
      c.db.prepare("UPDATE users SET playing_with = ? WHERE playing_with = ?").bind(name, t.name),
    ]);
    kickOut(c, t.id);
    await audit(c, "admin.rename", "user", t.id, { from: t.name, to: name });
    return json({ ok: true });
  },

  async disable(c, body) {
    const deny = await needs("disable")(c);
    if (deny) return deny;
    const { t, error } = await target(c, body);
    if (error) return error;
    const off = body.disabled !== false;
    const steps = [c.db.prepare("UPDATE users SET disabled = ? WHERE id = ?").bind(off ? 1 : 0, t.id)];
    if (off) steps.push(c.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(t.id));
    await c.db.batch(steps);
    if (off) kickOut(c, t.id);
    await audit(c, off ? "admin.disable" : "admin.restore", "user", t.id);
    return json({ ok: true });
  },

  async game_access(c, body) {
    const deny = await needs("game_access")(c);
    if (deny) return deny;
    const t = await userById(c.db, body.id);
    if (!t) return fail("No such account.", 404);
    if (t.id !== c.user.id && t.id === HEAD_ADMIN_ID) return fail("Nobody can change the head admin's account here.", 403);
    if (!isHead(c) && t.id !== c.user.id && await isAdmin(c.db, t.id)) return fail("Only the head admin can act on another admin.", 403);
    const game = String(body.game || "");
    if (!(await c.db.prepare("SELECT 1 FROM games WHERE id = ?").bind(game).first())) return fail("No such game.", 404);
    if (body.allowed === null) await c.db.prepare("DELETE FROM game_access WHERE user_id = ? AND game_id = ?").bind(t.id, game).run();
    else await c.db.prepare("INSERT OR REPLACE INTO game_access (user_id, game_id, allowed) VALUES (?, ?, ?)").bind(t.id, game, body.allowed ? 1 : 0).run();
    await audit(c, "admin.game_access", "user", t.id, { game, allowed: body.allowed ?? "default" });
    return json({ ok: true });
  },

  async games(c) {
    const deny = await needs("game_registry")(c);
    if (deny) return deny;
    return json({ games: (await c.db.prepare("SELECT * FROM games ORDER BY sort, name").all()).results });
  },

  async game_save(c, body) {
    const deny = await needs("game_registry")(c);
    if (deny) return deny;
    const id = String(body.id || "");
    if (!GAME_ID_RE.test(id)) return fail("Game ids are 2-32 lowercase letters, numbers or dashes.");
    const name = text(body.name, 40);
    if (!name) return fail("Give the game a name.");
    const state = GAME_STATES.has(body.state) ? body.state : "soon";
    const path = body.path ? String(body.path) : null;
    if (path && !GAME_PATH_RE.test(path)) return fail("The launch path must look like /games/name/.");
    if (state === "live" && !path) return fail("A live game needs a launch path.");
    // An art id (the game's pictures, e.g. "terraria") or a plain colour.
    const art = /^([a-z0-9-]{2,32}|#[0-9a-f]{6})$/.test(String(body.art || "")) ? body.art : null;
    // A short label beside the name ("Testing", "New"...); empty = none.
    const tag = text(body.tag, 20) || null;
    // A rebuild: the game's code was written again for the browser.
    const rebuild = body.rebuild === true ? 1 : 0;
    // When a coming-soon game goes live by itself (ms); none = an admin sets it live.
    const unlocks = state === "soon" && Number.isSafeInteger(body.unlocks) && body.unlocks > 0 ? body.unlocks : null;
    if (unlocks && !path) return fail("A game that unlocks by itself needs a launch path.");
    const existing = await c.db.prepare("SELECT created, tags, fixing, fix_note FROM games WHERE id = ?").bind(id).first();
    // Filter tags (comma list) and "Being fixed"; left as they were when not sent.
    const tags = Array.isArray(body.tags) ? [...new Set(body.tags.map((t) => String(t).trim().toLowerCase()).filter((t) => /^[a-z0-9-]{1,20}$/.test(t)))].slice(0, 12).join(",") || null : existing?.tags || null;
    const fixing = typeof body.fixing === "boolean" ? (body.fixing ? 1 : 0) : existing?.fixing || 0;
    const fixNote = "fixNote" in body ? text(body.fixNote, 200) || null : existing?.fix_note || null;
    await c.db.prepare("INSERT OR REPLACE INTO games (id, name, tagline, path, art, state, open_to_all, sort, created, tag, rebuild, unlocks, tags, fixing, fix_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, name, text(body.tagline, 120), path, art, state, body.openToAll === false ? 0 : 1, int(body.sort), existing?.created || c.now, tag, rebuild, unlocks, tags, fixing, fixNote).run();
    await audit(c, existing ? "admin.game_edit" : "admin.game_add", "game", id, { name, state, path, tag, rebuild, unlocks, tags, fixing: !!fixing });
    if (!!existing?.fixing !== !!fixing) c.notes.push({ ids: "all", event: { t: "site" } });
    return routes.games(c);
  },

  async game_delete(c, body) {
    const deny = await needs("game_registry")(c);
    if (deny) return deny;
    const id = String(body.id || "");
    await c.db.batch([
      c.db.prepare("DELETE FROM games WHERE id = ?").bind(id),
      c.db.prepare("DELETE FROM game_access WHERE game_id = ?").bind(id),
    ]);
    await audit(c, "admin.game_delete", "game", id);
    return routes.games(c);
  },

  async servers(c) {
    const deny = await needs("servers")(c);
    if (deny) return deny;
    const rows = (await c.db.prepare(
      "SELECT s.id, s.name, s.created, s.general, u.name AS owner, (SELECT COUNT(*) FROM server_members m WHERE m.server_id = s.id) AS members FROM servers s LEFT JOIN users u ON u.id = s.owner ORDER BY s.id",
    ).all()).results;
    return json({ servers: rows });
  },

  async server_delete(c, body) {
    const deny = await needs("servers")(c);
    if (deny) return deny;
    const s = await c.db.prepare("SELECT * FROM servers WHERE id = ?").bind(int(body.id)).first();
    if (!s) return fail("No such server.", 404);
    if (s.general) return fail("The General Server can't be deleted.", 403);
    const members = (await c.db.prepare("SELECT user_id FROM server_members WHERE server_id = ?").bind(s.id).all()).results.map((r) => r.user_id);
    await deleteServer(c.db, s.id);
    c.notes.push({ ids: members, event: { t: "sync" } });
    await audit(c, "admin.server_delete", "server", s.id, { name: s.name, members: members.length });
    return json({ ok: true });
  },

  async settings(c) {
    const perms = await adminPerms(c.db, c.user);
    if (perms !== null && !perms.includes("site_settings") && !perms.includes("banner") && !perms.includes("invite_codes")) return fail("You don't have permission to do that.", 403);
    const [banner, downloads, backups, update, phrase, perGame, klipy, giphy] = await Promise.all([setting(c.db, "banner"), setting(c.db, "downloads_url"), setting(c.db, "backups_url"), setting(c.db, "update_url"), setting(c.db, "signup_phrase"),
      c.db.prepare("SELECT k, v FROM settings WHERE k LIKE 'banner:%'").all(), setting(c.db, "gif_klipy"), setting(c.db, "gif_giphy")]);
    const gameBanners = Object.fromEntries(perGame.results.map((r) => [r.k.slice(7), r.v]));
    // (only for those who can change it: players never get the song folder's link)
    const songsFolder = perms === null || perms.includes("site_settings") ? (await setting(c.db, "yarg_songs_folder")) || "" : "";
    return json({ songsFolder, banner: banner || "", gameBanners, downloads: downloads || "", backups: backups || "", update: update || "", phraseSet: !!phrase, gifKeys: perms === null || perms.includes("site_settings") ? { klipy: klipy || "", giphy: giphy || "" } : { klipy: "", giphy: "" } });
  },

  async settings_save(c, body) {
    // Both links go to the site's own Google Drive files.
    const DRIVE = /^https:\/\/drive\.google\.com\/[A-Za-z0-9_\-./?=&%#]+$/;
    const HTTPS = /^https:\/\/[^\s]+$/;
    if ("downloads" in body) {
      const deny = await needs("site_settings")(c);
      if (deny) return deny;
      const url = text(body.downloads, 500);
      if (url && !DRIVE.test(url)) return fail("The Downloads link must be a https://drive.google.com/ address.");
      await putSetting(c, "downloads_url", url || null);
      await audit(c, "admin.downloads_url", "setting", "downloads_url", { url: url || null });
    }
    if ("backups" in body) {
      const deny = await needs("site_settings")(c);
      if (deny) return deny;
      const url = text(body.backups, 500);
      if (url && !HTTPS.test(url)) return fail("The Backups link must start with https://.");
      await putSetting(c, "backups_url", url || null);
      await audit(c, "admin.backups_url", "setting", "backups_url", { url: url || null });
    }
    // Where "Update Needed" sends players for a new game file.
    if ("update" in body) {
      const deny = await needs("site_settings")(c);
      if (deny) return deny;
      const url = text(body.update, 500);
      if (url && !DRIVE.test(url)) return fail("The Update link must be a https://drive.google.com/ address.");
      await putSetting(c, "update_url", url || null);
      await audit(c, "admin.update_url", "setting", "update_url", { url: url || null });
    }
    // YARG's song library (server/yargsongs.js). Players never see this link.
    if ("songsFolder" in body) {
      const deny = await needs("site_settings")(c);
      if (deny) return deny;
      const url = text(body.songsFolder, 500);
      if (url && !(url.startsWith("https://drive.google.com/") && folderRef(url))) return fail("Paste a Google Drive folder link. It has /folders/ in it.");
      await putSetting(c, "yarg_songs_folder", url || null);
      await audit(c, "admin.yarg_songs_folder", "setting", "yarg_songs_folder", { set: !!url });
    }
    // The chat's GIF search keys (web/social/gifs.js). Players' browsers call
    // KLIPY and GIPHY with them directly, as both require, so they aren't secret.
    if ("gifKeys" in body) {
      const deny = await needs("site_settings")(c);
      if (deny) return deny;
      for (const name of ["klipy", "giphy"]) {
        if (!(name in (body.gifKeys || {}))) continue;
        const key = String(body.gifKeys[name] || "").trim();
        if (key && !/^[A-Za-z0-9_.-]{8,200}$/.test(key)) return fail(`That doesn't look like a ${name === "klipy" ? "KLIPY" : "GIPHY"} API key.`);
        await putSetting(c, `gif_${name}`, key || null);
        await audit(c, "admin.gif_key", "setting", `gif_${name}`, { set: !!key });
      }
      c.notes.push({ ids: "all", event: { t: "site" } });
    }
    if ("banner" in body) {
      const deny = await needs("banner")(c);
      if (deny) return deny;
      const banner = text(body.banner, 300).replace(/[\r\n]+/g, " ");
      await putSetting(c, "banner", banner || null);
      await audit(c, "admin.banner", "setting", "banner", { text: banner || null });
      c.notes.push({ ids: "all", event: { t: "site" } });
    }
    // A game's own banner: on that game's page it shows instead of the main one.
    if ("gameBanner" in body) {
      const deny = await needs("banner")(c);
      if (deny) return deny;
      const game = text(body.gameBanner?.game, 40);
      if (!game || !(await c.db.prepare("SELECT 1 FROM games WHERE id = ?").bind(game).first())) return fail("That game doesn't exist.");
      const banner = text(body.gameBanner?.text, 300).replace(/[\r\n]+/g, " ");
      await putSetting(c, `banner:${game}`, banner || null);
      await audit(c, "admin.game_banner", "game", game, { text: banner || null });
      c.notes.push({ ids: "all", event: { t: "site" } });
    }
    if ("phrase" in body) {
      const deny = headOnly(c);
      if (deny) return deny;
      const phrase = String(body.phrase || "").trim().toLowerCase();
      if (phrase && (phrase.length < 6 || phrase.length > 100)) return fail("The secret phrase needs 6 to 100 characters.");
      const salt = randomKey().slice(0, 32);
      await putSetting(c, "signup_phrase", phrase ? `${salt}:${await pwHash(phrase, salt)}` : null);
      await audit(c, phrase ? "admin.signup_phrase_set" : "admin.signup_closed", "setting", "signup_phrase");
    }
    return routes.settings(c);
  },

  // ---- one-time invite codes (the invite_codes permission): each lets one account sign up ----
  async invites(c) {
    const deny = await needs("invite_codes")(c);
    if (deny) return deny;
    const rows = (await c.db.prepare("SELECT i.*, u.name AS used_name FROM invite_codes i LEFT JOIN users u ON u.id = i.used_by ORDER BY (i.used_at IS NOT NULL), i.created DESC LIMIT 500").all()).results;
    return json({ invites: rows.map((r) => ({ code: r.code, note: r.note || "", created: r.created, usedAt: r.used_at || null, usedBy: r.used_by ? { id: r.used_by, name: r.used_name || `#${r.used_by}` } : null })) });
  },

  async invite_create(c, body) {
    const deny = await needs("invite_codes")(c);
    if (deny) return deny;
    // count > 1: that many random codes at once (up to 50), all with the same note; each still works once.
    const count = Math.min(50, Math.max(1, Math.floor(Number(body.count)) || 1));
    if (count > 1) {
      const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const rand = () => { const r = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => ALPHA[b % ALPHA.length]).join(""); return `${r.slice(0, 4)}-${r.slice(4)}`; };
      const made = new Set();
      while (made.size < count) made.add(rand());
      const note = text(body.note, 60) || null;
      await c.db.batch([...made].map((code) => c.db.prepare("INSERT OR IGNORE INTO invite_codes (code, note, created, created_by) VALUES (?, ?, ?, ?)").bind(code, note, c.now, c.user.id)));
      await audit(c, "admin.invite_create", "invite", `${count} codes`, { note, codes: [...made] });
      const out = await (await routes.invites(c)).json();
      return json({ ...out, made: [...made].filter((code) => out.invites.some((i) => i.code === code)) });
    }
    const code = inviteCode(body.code);
    if (!INVITE_RE.test(code)) return fail("Codes are 4-32 letters, numbers or dashes.");
    try {
      await c.db.prepare("INSERT INTO invite_codes (code, note, created, created_by) VALUES (?, ?, ?, ?)").bind(code, text(body.note, 60) || null, c.now, c.user.id).run();
    } catch {
      return fail("That code already exists. Pick another.", 409);
    }
    await audit(c, "admin.invite_create", "invite", code, { note: text(body.note, 60) || null });
    return routes.invites(c);
  },

  // Change an unused code's text or note.
  async invite_edit(c, body) {
    const deny = await needs("invite_codes")(c);
    if (deny) return deny;
    const was = inviteCode(body.code), code = inviteCode(body.newCode ?? body.code);
    if (!INVITE_RE.test(code)) return fail("Codes are 4-32 letters, numbers or dashes.");
    let res;
    try {
      res = await c.db.prepare("UPDATE invite_codes SET code = ?, note = ? WHERE code = ? AND used_at IS NULL").bind(code, text(body.note, 60) || null, was).run();
    } catch {
      return fail("That code already exists. Pick another.", 409);
    }
    if (!res.meta?.changes) return fail("That code was used or deleted already.", 409);
    await audit(c, "admin.invite_edit", "invite", code, was !== code ? { was } : null);
    return routes.invites(c);
  },

  async invite_delete(c, body) {
    const deny = await needs("invite_codes")(c);
    if (deny) return deny;
    const code = inviteCode(body.code);
    await c.db.prepare("DELETE FROM invite_codes WHERE code = ?").bind(code).run();
    await audit(c, "admin.invite_delete", "invite", code);
    return routes.invites(c);
  },

  async admins(c) {
    const deny = headOnly(c);
    if (deny) return deny;
    const rows = (await c.db.prepare("SELECT g.user_id, g.perm, u.name FROM admin_grants g JOIN users u ON u.id = g.user_id ORDER BY u.name").all()).results;
    const by = new Map();
    for (const r of rows) {
      if (!by.has(r.user_id)) by.set(r.user_id, { id: r.user_id, name: r.name, perms: [] });
      by.get(r.user_id).perms.push(r.perm);
    }
    return json({ admins: [...by.values()], permInfo: ADMIN_PERMS });
  },

  async grants(c, body) {
    const deny = headOnly(c);
    if (deny) return deny;
    const t = await userById(c.db, body.id);
    if (!t) return fail("No such account.", 404);
    if (t.id === HEAD_ADMIN_ID) return fail("The head admin already has everything.", 400);
    if (t.banned || t.disabled) return fail("Banned or disabled accounts can't be admins.");
    const perms = [...new Set((Array.isArray(body.perms) ? body.perms : []).filter((p) => Object.hasOwn(ADMIN_PERMS, p)))];
    const before = (await c.db.prepare("SELECT perm FROM admin_grants WHERE user_id = ?").bind(t.id).all()).results.map((r) => r.perm);
    await c.db.batch([
      c.db.prepare("DELETE FROM admin_grants WHERE user_id = ?").bind(t.id),
      ...perms.map((p) => c.db.prepare("INSERT INTO admin_grants (user_id, perm, granted_by, created) VALUES (?, ?, ?, ?)").bind(t.id, p, c.user.id, c.now)),
    ]);
    c.notes.push({ ids: [t.id], event: { t: "boot" } });
    await audit(c, "admin.grants", "user", t.id, { before, after: perms });
    return routes.admins(c);
  },

  async times_remove(c, body) {
    const deny = await needs("leaderboards")(c);
    return deny || removeTime(c, body);
  },

  // body.billingDay (head admin): the day of the month the Workers Paid plan renews
  async usage(c, body) {
    const deny = await needs("view_usage")(c);
    if (deny) return deny;
    if (!c.env.RT) return fail("The hub isn't set up on this site.", 503);
    if ("billingDay" in body) {
      if (!isHead(c)) return fail("Only the head admin can do that.", 403);
      const day = int(body.billingDay);
      if (day < 1 || day > 28) return fail("Pick a day from 1 to 28.");
      if (day !== await billingDay(c.db)) {
        await putSetting(c, "billing_day", day);
        await audit(c, "admin.billing_day", "setting", "billing_day", { day });
      }
    }
    // (the player list doesn't need Cloudflare's numbers, so it shows even when they fail)
    await pruneUsage(c.db, c.now);
    const [out, players, hours, joins, look, active] = await Promise.all([siteUsage(c, !!body.refresh), playerUsage(c), playerHours(c), signups(c, body.tz), looks(c), activeSlots(c)]);
    return json(out.error ? { cfError: out.error, players, hours, signups: joins, looks: look, active } : { ...out, players, hours, signups: joins, looks: look, active });
  },

  async audit(c, body) {
    const deny = await needs("view_audit")(c);
    if (deny) return deny;
    const before = int(body.before) || Number.MAX_SAFE_INTEGER;
    const rows = (await c.db.prepare(
      "SELECT a.*, u.name AS actor_name FROM audit a LEFT JOIN users u ON u.id = a.actor WHERE a.id < ? ORDER BY a.id DESC LIMIT 100",
    ).bind(before).all()).results;
    const ids = [...new Set(rows.filter((r) => r.target_type === "user").map((r) => Number(r.target_id)))];
    const names = ids.length ? Object.fromEntries((await c.db.prepare("SELECT id, name FROM users WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(ids)).all()).results.map((r) => [r.id, r.name])) : {};
    return json({
      entries: rows.map((r) => ({
        id: r.id, at: r.at, actor: r.actor_name || (r.actor ? `#${r.actor}` : "—"), action: r.action,
        target: r.target_type === "user" ? names[Number(r.target_id)] || `#${r.target_id}` : r.target_id ? `${r.target_type} ${r.target_id}` : "",
        detail: r.detail ? JSON.parse(r.detail) : null,
      })),
    });
  },
};

export async function deleteServer(db, id) {
  await db.batch([
    db.prepare("DELETE FROM reactions WHERE msg_id IN (SELECT id FROM messages WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?))").bind(id),
    db.prepare("DELETE FROM mentions WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?)").bind(id),
    db.prepare("DELETE FROM channel_reads WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?)").bind(id),
    db.prepare("DELETE FROM messages WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?)").bind(id),
    db.prepare("DELETE FROM overwrites WHERE channel_id IN (SELECT id FROM channels WHERE server_id = ?)").bind(id),
    db.prepare("DELETE FROM channels WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM member_roles WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM roles WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM server_members WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM server_bans WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM server_invites WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM server_audit WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM invite_links WHERE server_id = ?").bind(id),
    db.prepare("DELETE FROM servers WHERE id = ?").bind(id),
  ]);
}

/** Admin routes are reachable only by accounts with at least one grant. */
export const adminRoutes = Object.fromEntries(Object.entries(routes).map(([name, fn]) => [`admin_${name}`, async (c, body) => {
  const perms = await adminPerms(c.db, c.user);
  if (perms !== null && !perms.length) return fail("Not found.", 404);
  return fn(c, body);
}]));
