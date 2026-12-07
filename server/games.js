// Game registry: which games exist, where they launch from, and who may play.
// A launch path is always a same-origin "/games/<slug>/" path set by an admin;
// nothing from a request is ever used as a redirect target.
import { adminPerms, prefsOf } from "./auth.js";
import { END_KEY, endFrom } from "./mcserver.js";
import { HZ_END_KEY } from "./hzserver.js";
import { nametagWhoStep, nametagsFrom } from "./nametags.js";
import { streamingAccess } from "./streaming.js";
import { SECRET_GAMES, huntBoot, huntFinishers } from "./hunt.js";
import { HEAD_ADMIN_ID, avatarUrl, displayNamesFrom, displayNamesStep, gameName, json } from "./util.js";

export const GAME_ID_RE = /^[a-z0-9-]{2,32}$/;
export const GAME_PATH_RE = /^\/games\/[a-z0-9-]{2,32}\/$/;
export const GAME_STATES = new Set(["live", "soon", "hidden"]);
// A coming-soon game with an unlock time (games.unlocks, ms) goes live by
// itself then; until then the launcher counts down to it.
export const stateOf = (g, now = Date.now()) => (g.state === "soon" && g.unlocks && g.unlocks <= now ? "live" : g.state);
// Admins (the head admin, or anyone with an admin grant) can play coming-soon
// games early, to test them before they unlock.
export const isAdmin = (perms) => perms === null || perms.length > 0;

/** early: this account may open coming-soon games (an admin). */
export async function gamesFor(db, userId, early = false) {
  return gamesFrom(await db.batch(gameSteps(db, userId)), early);
}
/** gamesFor's queries, so a route can put them in its own batch (boot); gamesFrom reads their results. */
const gameSteps = (db, userId) => [
  db.prepare("SELECT * FROM games ORDER BY sort, name"),
  db.prepare("SELECT game_id, allowed FROM game_access WHERE user_id = ?").bind(userId),
  db.prepare("SELECT game_id, build, title, reinstall FROM patch_notes WHERE reinstall IN (1, 2, 3)"),
];
function gamesFrom([games, access, builds], early) {
  const override = Object.fromEntries(access.results.map((r) => [r.game_id, !!r.allowed]));
  // The newest build that needs a new game file: an older install shows Update Needed.
  // The newest optional one (patch_notes.reinstall 2, or 3 when it is recommended): an
  // older install is told an update is available, and keeps playing.
  const needs = {};
  const optional = {};
  for (const r of builds.results) {
    if (r.reinstall === 1) needs[r.game_id] = Math.max(needs[r.game_id] || 0, r.build);
    else if (r.build > (optional[r.game_id]?.build || 0)) optional[r.game_id] = { build: r.build, title: r.title, recommended: r.reinstall === 3 };
  }
  const now = Date.now();
  return games.results
    .filter((g) => g.state !== "hidden")
    // (the secret hunt's prize, server/hunt.js: only in the library of players who finished it, and admins)
    .filter((g) => !SECRET_GAMES.has(g.id) || override[g.id] === true || early)
    .map((g) => {
      const allowed = override[g.id] ?? !!g.open_to_all;
      const state = stateOf(g, now);
      return {
        id: g.id, name: g.name, tagline: g.tagline, art: g.art || null, state, tag: g.tag || null, rebuild: !!g.rebuild,
        tags: g.tags ? g.tags.split(",") : [], fixing: !!g.fixing, fixNote: g.fixing ? g.fix_note || null : null,
        unlocks: state === "soon" && g.unlocks ? g.unlocks : null,
        allowed, path: (state === "live" || (early && state === "soon")) && allowed ? g.path : null, gameFileBuild: needs[g.id] || 0,
        optionalUpdate: optional[g.id]?.build > (needs[g.id] || 0) ? optional[g.id] : null,
      };
    });
}

/** The game a /games/... page belongs to, and whether this user may open it. */
export async function gameGate(db, user, pathname) {
  const slug = (pathname.match(/^\/games\/([a-z0-9-]{2,32})(\/|$)/) || [])[1];
  if (!slug) return { ok: false };
  const row = await db.prepare("SELECT g.*, a.allowed AS access_allowed FROM games g "
    + "LEFT JOIN game_access a ON a.game_id = g.id AND a.user_id = ? WHERE g.path = ?").bind(user.id, `/games/${slug}/`).first();
  if (!row) return { ok: false, game: null };
  const { access_allowed: allowed, ...game } = row;
  if (stateOf(game) !== "live" && !(game.state === "soon" && isAdmin(await adminPerms(db, user)))) return { ok: false, game };
  return { ok: allowed != null ? !!allowed : !!game.open_to_all, game };
}

export const gameRoutes = {
  /** Everything the launcher needs right after sign-in. */
  async boot(c) {
    const { db, user } = c;
    // One round trip after sign-in: the games, the site settings and (when it
    // isn't the head admin, who has every permission) the admin grants.
    const head = user.id === HEAD_ADMIN_ID;
    const bootData = db.batch([
      ...gameSteps(db, user.id),
      db.prepare("SELECT k, v FROM settings WHERE k IN ('banner', 'downloads_url', 'backups_url', 'update_url', 'gif_klipy', 'gif_giphy', 'nametags', 'mcserver.url', 'mcserver.seen', 'hzserver.url', 'hzserver.seen', ?, ?) OR k LIKE 'banner:%'").bind(END_KEY, HZ_END_KEY),
      // (Feedback: how many of your submissions an admin has answered since you last looked)
      db.prepare("SELECT COUNT(*) AS n FROM feedback WHERE user_id = ? AND player_unread = 1").bind(user.id),
      ...(head ? [] : [db.prepare("SELECT perm FROM admin_grants WHERE user_id = ?").bind(user.id)]),
      displayNamesStep(db),
      nametagWhoStep(db), // (who wears which name tag: server/nametags.js; always last)
    ]);
    const [out, vx, vxFinish] = await Promise.all([bootData, huntBoot(db, user.id), huntFinishers(db)]);
    const perms = head ? null : out[5].results.map((r) => r.perm); // as adminPerms gives them
    const feedbackUnread = out[4].results[0]?.n || 0;
    const set = Object.fromEntries(out[3].results.map((r) => [r.k, r.v]));
    const games = gamesFrom(out, isAdmin(perms));
    const nametags = nametagsFrom(set.nametags, out[out.length - 1].results);
    const serverUp = (s, key) => !!s[`${key}.url`] && Date.now() - Number(s[`${key}.seen`] || 0) < 3 * 60_000;
    const [banner, downloads, backups, update] = [set.banner, set.downloads_url, set.backups_url, set.update_url];
    const hzEnd = endFrom(set[HZ_END_KEY] ?? null); // (the Horizon Server's End, server/hzserver.js)
    // A game's own banner (Admin > Site), shown on that game's page instead of the main one.
    const gameBanners = Object.fromEntries(games.filter((g) => set[`banner:${g.id}`]).map((g) => [g.id, set[`banner:${g.id}`]]));
    return json({
      me: { id: user.id, name: user.name, gameName: gameName(user), avatar: avatarUrl(user.name, user.avatar), created: user.created, status: user.status, displayName: user.display_name || null, test: !!user.test_of },
      head: user.id === HEAD_ADMIN_ID,
      admin: perms === null ? "all" : perms,
      streaming: await streamingAccess(c),
      prefs: prefsOf(user),
      feedbackUnread,
      // The secret hunt (server/hunt.js): null for anyone who hasn't entered the code.
      vx,
      games,
      now: Date.now(), // the server's clock, for unlock countdowns
      // update: where "Update Needed" links (launcher/builds.js); the Downloads link when unset.
      // mcEnd: always null now (the MC-Web Server's End banner was removed 2026-11-13; the pages hide it).
      // gifs: the chat's GIF search keys (Admin > Site), which the browser uses directly.
      // hzEnd: whether the End is open on the Horizon Server (server/hzserver.js), for the Horizon pages.
      site: { vxFinish, banner: banner || null, gameBanners, downloads: downloads || null, backups: backups || null, update: update || downloads || null, mcEnd: null, hzEnd,
        gifs: { klipy: set.gif_klipy || null, giphy: set.gif_giphy || null },
        // nametags: the admin-made name tags and who wears them (server/nametags.js)
        nametags,
        // displayNames: {lowercase username: display name} (server/social.js; core.js S.shown)
        displayNames: displayNamesFrom(out[out.length - 2].results),
        // servers: which game's own server checked in during the last 3 minutes (server/mcserver.js, hzserver.js)
        servers: { minecraft: serverUp(set, "mcserver"), horizon: serverUp(set, "hzserver") } },
    });
  },

  async games(c) {
    return json({ games: await gamesFor(c.db, c.user.id) });
  },
};
