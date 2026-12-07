// Accounts and sessions. A session is a random 32-byte key; only its SHA-256
// is stored. Browsers hold it in an HttpOnly cookie. Older clients sent it as
// a Bearer header from localStorage; such a request still works once and gets
// the cookie set, so nobody is logged out by the move.
import {
  DAY, HEAD_ADMIN_ID, NAME_RE, audit, fail, json, limit, pwHash, pwOk, randomKey, sameHex, setting, sha256, text, usedUp, userByName,
} from "./util.js";

export const COOKIE = "__Host-lsid";
const SESSION_IDLE_MS = 60 * DAY;
const COOKIE_MAX_AGE = 60 * 86_400;
const RECOVERY_MS = 30 * 60_000;

export const sessionCookie = (key) => key
  ? `${COOKIE}=${key}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`
  : `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

export function cookieKey(request) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const [k, v] = part.trim().split("=");
    if (k === COOKIE && /^[0-9a-f]{64}$/.test(v || "")) return v;
  }
  return "";
}

function agentOf(request) {
  const ua = request.headers.get("user-agent") || "";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /CrOS/.test(ua) ? "ChromeOS" : /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android"
    : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** Why an account can't be used right now, or null. */
export function accountBlock(user, now) {
  if (user.disabled) return { error: "This account has been disabled.", gone: true };
  if (user.banned) return { error: "This account has been banned." + (user.mod_reason ? ` Reason: ${user.mod_reason}` : ""), gone: true };
  if (user.suspended_until && user.suspended_until > now) {
    return { error: `This account is suspended until ${new Date(user.suspended_until).toUTCString()}.`
      + (user.mod_reason ? ` Reason: ${user.mod_reason}` : ""), suspended: user.suspended_until };
  }
  return null;
}

/** Finds the signed-in user from the cookie, a legacy Bearer key, or `rawKey`. */
export async function authed(c, rawKey) {
  const header = c.request.headers.get("authorization") || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const key = rawKey ?? (cookieKey(c.request) || bearer);
  if (!/^[0-9a-f]{64}$/.test(key)) return null;
  const tokenHash = await sha256(key);
  // The session and its user in one query: every API call and game page starts here.
  const row = await c.db.prepare("SELECT s.created AS s_created, s.last_used AS s_last_used, s.user_id AS s_user_id, u.* "
    + "FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?").bind(tokenHash).first();
  let user;
  if (row) {
    const { s_created: created, s_last_used: used, s_user_id: userId, ...fields } = row;
    const lastUsed = used || created;
    if (c.now - lastUsed > SESSION_IDLE_MS) {
      await c.db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
      return null;
    }
    user = fields.id === userId ? fields : null;
    if (user && c.now - lastUsed > 3_600_000) {
      await c.db.prepare("UPDATE sessions SET last_used = ?, agent = ? WHERE token_hash = ?").bind(c.now, agentOf(c.request), tokenHash).run();
    }
  } else {
    // Accounts from before sessions existed kept one key on the user row.
    user = await c.db.prepare("SELECT * FROM users WHERE token_hash = ?").bind(tokenHash).first();
    if (user) {
      await c.db.prepare("INSERT OR IGNORE INTO sessions (token_hash, user_id, created, last_used, agent) VALUES (?, ?, ?, ?, ?)")
        .bind(tokenHash, user.id, c.now, c.now, agentOf(c.request)).run();
    }
  }
  if (!user) return null;
  if (key !== cookieKey(c.request) && rawKey == null) c.cookies.push(sessionCookie(key));
  return { user, tokenHash };
}

export async function newSession(c, userId) {
  const key = randomKey();
  await c.db.prepare("INSERT INTO sessions (token_hash, user_id, created, last_used, agent) VALUES (?, ?, ?, ?, ?)")
    .bind(await sha256(key), userId, c.now, c.now, agentOf(c.request)).run();
  c.cookies.push(sessionCookie(key));
}

export async function adminPerms(db, user) {
  if (user.id === HEAD_ADMIN_ID) return null; // null = everything
  return (await db.prepare("SELECT perm FROM admin_grants WHERE user_id = ?").bind(user.id).all()).results.map((r) => r.perm);
}

// ---- preferences ----
const PREF_SHAPE = {
  theme: ["dark", "light", "system"],
  // The colour theme (web/launcher/themes.css); separate from dark / light above. Batch B and C ids join this list.
  palette: ["deepblue", "aurora", "midnight", "sunset", "ocean", "ember", "forest", "rose", "mono", "accent", "starfield", "nebula", "horizon", "bokeh", "timeofday"],
  // Accent Match's colour (#rrggbb).
  accent: /^#[0-9a-fA-F]{6}$/,
  // The animated backgrounds move (false: a still frame).
  bgMotion: "bool",
  // The library home's layout: the normal one, or a console-style "row" or "tiles" (web/launcher/console.js).
  layout: ["classic", "row", "tiles"],
  // The main layout picked in the layout poll (web/launcher/tour.js poll); counted on Admin › Usage.
  layoutPoll: ["classic", "row", "tiles"],
  hotkey: /^[A-Za-z0-9]{1,24}$/,
  afk: [0, 5, 10, 15, 30],
  sounds: "bool",
  desktop: "bool",
  dmToasts: "bool",
  mentionsOnly: "bool",
  compact: "bool",
  ptt: "bool",
  pttKey: /^[A-Za-z0-9]{1,24}$/,
  voiceGate: "bool",
  // The server rail's order, dragged by the user: server ids, top first.
  serverOrder: /^(?:\d{1,10}(?:,\d{1,10}){0,199})?$/,
  // The site tour seen (web/launcher/tour.js TOUR_VERSION).
  tour: /^\d{1,3}$/,
  // The console layouts' own menu sounds (web/launcher/uisound.js): off unless turned on.
  uiSounds: "bool",
  // Your profile's showcase, shown to whoever opens it (social.js profile): the game whose art
  // is the cover, and a game pinned at the front. "" = the most played (cover) / none (pin).
  cover: /^(?:[a-z0-9_-]{1,32})?$/,
  pin: /^(?:[a-z0-9_-]{1,32})?$/,
  // Games hidden from my library ("id,id"), announcements dismissed (ids), when the bell was
  // last read (ms, for site notices and game updates), push kinds turned off, and people whose
  // server messages are hidden (one name per line).
  hidden: /^[a-z0-9,-]{0,1500}$/,
  seenNews: /^[\d,]{0,600}$/,
  bellAt: /^\d{0,16}$/,
  pushOff: /^[a-z,]{0,60}$/,
  muted: /^[^\x00-\x09\x0b-\x1f]{0,3000}$/,
  // Game pages: remapped keys ("game:From>To,From>To;game2:..."), the corner FPS readout, and
  // Getting Over It's speedrun overlay with its best time (ms).
  remaps: /^[A-Za-z0-9>,;:-]{0,3000}$/,
  fps: "bool",
  speedrun: "bool",
  srBest: /^\d{0,10}$/,
  // How the library lists games (launcher.js LIB_SORTS): Classic's side list and the consoles' library.
  libSort: /^(?:az|recent|mine|site|week)$/,
};
export function cleanPrefs(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  if (input.quickLink === "") out.quickLink = "";
  else if (typeof input.quickLink === "string" && input.quickLink.length <= 2048) {
    try {
      const url = new URL(input.quickLink);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2048) {
        out.quickLink = url.href;
      }
    } catch { /* Ignore malformed links like other invalid preferences. */ }
  }
  for (const [k, rule] of Object.entries(PREF_SHAPE)) {
    const v = input[k];
    if (v === undefined) continue;
    if (rule === "bool" ? typeof v === "boolean" : Array.isArray(rule) ? rule.includes(v) : typeof v === "string" && rule.test(v)) out[k] = v;
  }
  return out;
}
export const prefsOf = (user) => { try { return cleanPrefs(JSON.parse(user.prefs || "{}")); } catch { return {}; } };
/** How an account has the site set up (admin account pages): no pick yet = the default. */
export const lookOf = (user) => {
  const p = prefsOf(user);
  return { palette: p.palette || "deepblue", layout: p.layout || "classic", mode: p.theme || "dark", accent: p.palette === "accent" ? p.accent || null : null };
};

async function phraseOk(db, phrase) {
  const stored = await setting(db, "signup_phrase");
  if (!stored) return null;
  const [salt, hash] = stored.split(":");
  return sameHex(await pwHash(String(phrase || "").trim().toLowerCase(), salt), hash);
}

// One-time invite codes (migrate-34): letters, numbers and dashes, any case.
export const INVITE_RE = /^[A-Z0-9-]{4,32}$/;
export const inviteCode = (v) => String(v || "").trim().toUpperCase().replace(/\s+/g, "");
const openInvites = async (db) => !!(await db.prepare("SELECT 1 FROM invite_codes WHERE used_at IS NULL LIMIT 1").first());

async function ipLimit(c, what, max, windowMs) {
  return limit(c, `${what}:${c.ip || "none"}`, max, windowMs);
}

export const authRoutes = {
  /** Public: what the sign-in page needs. The banner is only for signed-in players (boot). */
  async site(c) {
    const [downloads, backups, phrase, invites] = await Promise.all([setting(c.db, "downloads_url"), setting(c.db, "backups_url"), setting(c.db, "signup_phrase"), openInvites(c.db)]);
    // Open = a phrase is set, or an unused invite code exists (the form then asks for either).
    return json({ downloads: downloads || null, backups: backups || null, signupOpen: !!phrase || invites, phraseOpen: !!phrase });
  },

  /** Public: is this username free? (the sign-up form asks while it's typed; limited per address) */
  async name_free(c, body) {
    const name = text(body.name, 32);
    if (!NAME_RE.test(name)) return json({ ok: false, why: "invalid" });
    if (!(await ipLimit(c, "namefree", 120, 600_000))) return fail("Too many checks. Try again in a few minutes.", 429);
    return json({ ok: true, free: !(await userByName(c.db, name)) });
  },

  // No limit on how many accounts are made or how many phrases are tried
  // (the user removed the one-hour lockout, 2026-11-12).
  // The phrase box also takes a one-time invite code, which works even while the phrase is off.
  async register(c, body) {
    const name = text(body.name, 32);
    if (!NAME_RE.test(name)) return fail("Usernames are 3-16 letters, numbers or underscores.");
    // (TEST_<n> names are the admin's test accounts: server/adminx.js)
    if (/^test_\d+$/i.test(name)) return fail("That username is taken.", 409);
    if (!pwOk(body.password)) return fail("Passwords need at least 6 characters.");
    if (await userByName(c.db, name)) return fail("That username is taken.", 409);
    const ok = await phraseOk(c.db, body.phrase);
    let invite = null;
    if (!ok) {
      const code = inviteCode(body.phrase);
      // Claim the code first (only one sign-up can), and give it back if the account can't be made.
      if (INVITE_RE.test(code)) {
        const claim = await c.db.prepare("UPDATE invite_codes SET used_at = ? WHERE code = ? AND used_at IS NULL").bind(c.now, code).run();
        if (claim.meta?.changes) invite = code;
      }
      if (!invite) {
        if (INVITE_RE.test(code) && (await c.db.prepare("SELECT 1 FROM invite_codes WHERE code = ?").bind(code).first())) return fail("That invite code was already used.", 403);
        if (ok === null && !(await openInvites(c.db))) return fail("Sign-up is closed right now.", 403);
        return fail(ok === null ? "That invite code isn't right, or it was already used." : "That secret phrase or invite code isn't right.", 403);
      }
    }
    const salt = randomKey().slice(0, 32);
    try {
      await c.db.prepare("INSERT INTO users (name, token_hash, pw_hash, pw_salt, status, last_seen, created) VALUES (?, ?, ?, ?, 'online', ?, ?)")
        .bind(name, await sha256(randomKey()), await pwHash(body.password, salt), salt, c.now, c.now).run();
    } catch {
      if (invite) await c.db.prepare("UPDATE invite_codes SET used_at = NULL WHERE code = ? AND used_by IS NULL").bind(invite).run();
      return fail("That username is taken.", 409);
    }
    c.user = await userByName(c.db, name);
    await c.db.batch([
      c.db.prepare("INSERT OR IGNORE INTO server_members (server_id, user_id, joined) SELECT id, ?, ? FROM servers WHERE general = 1").bind(c.user.id, c.now),
      ...(invite ? [c.db.prepare("UPDATE invite_codes SET used_by = ? WHERE code = ?").bind(c.user.id, invite)] : []),
    ]);
    await newSession(c, c.user.id);
    await audit(c, "account.create", "user", c.user.id, invite ? { invite } : undefined);
    return json({ ok: true });
  },

  async login(c, body) {
    if (!(await ipLimit(c, "login", 40, 600_000))) return fail("Too many tries from here. Wait 10 minutes.", 429);
    const user = await userByName(c.db, body.name);
    if (!user || !user.pw_hash) return fail("Wrong username or password.", 401);
    const fresh = c.now - user.fail_window > 600_000;
    if (!fresh && user.fail_count >= 8) return fail("Too many tries. Wait 10 minutes and try again.", 429);
    if (!sameHex(await pwHash(String(body.password || ""), user.pw_salt), user.pw_hash)) {
      await c.db.prepare("UPDATE users SET fail_count = ?, fail_window = ? WHERE id = ?")
        .bind(fresh ? 1 : user.fail_count + 1, fresh ? c.now : user.fail_window, user.id).run();
      return fail("Wrong username or password.", 401);
    }
    const block = accountBlock(user, c.now);
    if (block?.gone) return fail(block.error, 403, block);
    await c.db.prepare("UPDATE users SET fail_count = 0 WHERE id = ?").bind(user.id).run();
    c.user = user;
    await newSession(c, user.id);
    return json({ ok: true });
  },

  async recover(c, body) {
    if (!(await ipLimit(c, "recover", 10, 3_600_000))) return fail("Too many tries. Wait an hour and try again.", 429);
    const user = await userByName(c.db, body.name);
    const token = String(body.token || "").trim().toUpperCase().replace(/[^0-9A-Z]/g, "");
    if (!pwOk(body.password)) return fail("Passwords need at least 6 characters.");
    const row = user && token.length >= 16 && await c.db.prepare("SELECT * FROM recovery WHERE token_hash = ? AND user_id = ?")
      .bind(await sha256(token), user.id).first();
    if (!row || row.used || row.expires < c.now) return fail("That recovery code isn't valid. Codes work once and expire after 30 minutes.", 403);
    const block = accountBlock(user, c.now);
    if (block?.gone) return fail(block.error, 403, block);
    const salt = randomKey().slice(0, 32);
    await c.db.batch([
      c.db.prepare("UPDATE recovery SET used = ? WHERE token_hash = ?").bind(c.now, row.token_hash),
      c.db.prepare("UPDATE users SET pw_hash = ?, pw_salt = ?, fail_count = 0 WHERE id = ?").bind(await pwHash(body.password, salt), salt, user.id),
      c.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
    ]);
    c.user = user;
    await audit(c, "account.recovered", "user", user.id, { by: row.by });
    await newSession(c, user.id);
    return json({ ok: true });
  },
};

/** Routes that need a signed-in user. */
export const sessionRoutes = {
  async logout(c) {
    await c.db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(c.tokenHash).run();
    c.cookies.push(sessionCookie(null));
    return json({ ok: true });
  },

  async password(c, body) {
    // (signed in is enough: no current password needed, so someone who forgot theirs can set a new one
    // from the launcher. Signed out, a forgotten password still takes a recovery code.)
    if (!pwOk(body.password)) return fail("Passwords need at least 6 characters.");
    const salt = randomKey().slice(0, 32);
    await c.db.batch([
      c.db.prepare("UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?").bind(await pwHash(body.password, salt), salt, c.user.id),
      c.db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(c.user.id, c.tokenHash),
    ]);
    await audit(c, "account.password", "user", c.user.id);
    return json({ ok: true });
  },

  async sessions(c) {
    const rows = (await c.db.prepare("SELECT token_hash, created, last_used, agent FROM sessions WHERE user_id = ? ORDER BY last_used DESC").bind(c.user.id).all()).results;
    return json({
      sessions: rows.map((s) => ({ id: s.token_hash.slice(0, 16), created: s.created, lastUsed: s.last_used || s.created, agent: s.agent || "Unknown browser", current: s.token_hash === c.tokenHash })),
    });
  },

  async session_revoke(c, body) {
    const id = String(body.id || "");
    if (body.all) {
      await c.db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(c.user.id, c.tokenHash).run();
    } else if (/^[0-9a-f]{16}$/.test(id)) {
      await c.db.prepare("DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ? AND token_hash != ?").bind(c.user.id, id, c.tokenHash).run();
    }
    return sessionRoutes.sessions(c);
  },

  async prefs(c, body) {
    // Another tab may have updated unrelated preferences since authentication.
    const patch = cleanPrefs(body.prefs);
    const row = await c.db.prepare(`UPDATE users SET prefs = json_patch(
      CASE WHEN json_valid(prefs) THEN prefs ELSE '{}' END, ?
    ) WHERE id = ? RETURNING prefs`).bind(JSON.stringify(patch), c.user.id).first();
    if (!row) return fail("Please sign in again.", 401);
    return json({ prefs: prefsOf(row) });
  },
};

export const RECOVERY_TTL = RECOVERY_MS;
