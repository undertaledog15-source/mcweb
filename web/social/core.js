// Launcher social core: API calls, the live socket, presence, preferences,
// notifications and shared state. Used by the launcher page and by in-game
// overlays (see ui.js and the game adapters). No UI here.
(() => {
  const S = (globalThis.LauncherSocial ||= {});
  if (S.core) return;

  const LEGACY_KEY = "mcweb_friends_key";
  const listeners = new Map();
  const on = (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); return () => listeners.get(type).delete(fn); };
  const emit = (type, detail) => { for (const fn of [...(listeners.get(type) || [])]) { try { fn(detail); } catch (e) { console.error("[social]", type, e); } } };

  const core = {
    boot: null, // {me, head, admin, prefs, games, site}
    data: null, // social state: friends, dms, parties, servers, ...
    conn: null, // this tab's socket id (voice uses it)
    wsUp: false,
    game: null, // adapter from a game page, or null on the launcher
    on, emit,
  };
  S.core = core;

  // ---- Name tags (Admin > Name tags; server/nametags.js) ----
  // S.nametags(name, { max }) -> the tag elements to put right after a name
  // (boot's site.nametags). S.nametag(tag) draws one tag, for the admin preview.
  const hexA = (hex, a) => { const n = parseInt(String(hex).slice(1), 16); return `rgba(${n >> 16 & 255}, ${n >> 8 & 255}, ${n & 255}, ${a})`; };
  S.nametag = (t) => {
    const el = document.createElement("span");
    el.className = `ls-ntag ls-ntag-${t.style || "filled"}${t.bold ? " bold" : ""}${t.glow ? " glow" : ""}`;
    const bg = t.bg || "#5865f2";
    const fg = t.color || "#ffffff";
    if (t.style === "soft") { el.style.background = hexA(bg, 0.18); el.style.color = fg; }
    else if (t.style === "outline") { el.style.borderColor = bg; el.style.color = fg; }
    else if (t.style === "plain") el.style.color = fg;
    else { el.style.background = bg; el.style.color = fg; }
    if (t.glow) el.style.boxShadow = `0 0 8px ${hexA(bg, 0.7)}`;
    if (t.img) { const im = document.createElement("img"); im.src = t.img; im.alt = ""; im.className = "ls-ntag-img"; el.append(im); }
    else if (t.icon) { const ic = document.createElement("span"); ic.className = "ls-ntag-ic"; ic.textContent = t.icon; el.append(ic); }
    if (t.text) { const tx = document.createElement("span"); tx.textContent = t.text; el.append(tx); }
    if (t.desc || t.text) el.title = t.desc || t.text;
    return el;
  };
  S.nametags = (name, opts = {}) => {
    // (the admin's test accounts are marked everywhere their name shows; nobody else can take these names)
    if (/^TEST_\d{1,2}$/.test(name || "")) return [S.nametag({ text: "TEST", bg: "#c2410c", color: "#ffffff", style: "filled", desc: "An admin's test account" })];
    // The secret's finish number (server/hunt.js; boot's site.vxFinish), before any name tags.
    // It isn't a name tag: it's never in Admin > Name tags.
    const fin = name && core.boot?.site?.vxFinish?.[String(name).toLowerCase()];
    const badge = fin ? [S.finishBadge(fin)] : [];
    const nt = core.boot?.site?.nametags;
    const ids = name && nt?.who?.[String(name).toLowerCase()];
    if (!ids?.length) return badge;
    const byId = new Map(nt.tags.map((t) => [t.id, t]));
    // (in the order the admin put the tags in)
    const mine = nt.tags.filter((t) => ids.includes(t.id) && byId.has(t.id));
    return [...badge, ...mine.slice(0, opts.max || 4).map(S.nametag)];
  };
  const ordinal = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  S.finishBadge = (n) => {
    const el = document.createElement("span");
    el.className = "ls-ntag ls-vxfin" + (n <= 3 ? " ls-vxfin-top" : "");
    el.textContent = "#" + n;
    el.title = `Was the ${ordinal(n)} person to find the secret.`;
    return el;
  };

  // ---- Display names (Account > Display name; server/social.js display_name) ----
  // S.shown(name) -> what to call this person: their display name, else the
  // username. The username stays the key everywhere (friends, chat, games).
  S.shown = (name) => {
    if (!name) return name;
    const k = String(name).toLowerCase();
    const mine = core.data?.me || core.boot?.me;
    if (mine && mine.name?.toLowerCase() === k && "displayName" in mine) return mine.displayName || name;
    return (core.data?.displayNames || core.boot?.site?.displayNames)?.[k] || name;
  };

  // A name that is a picture link (renamed or display name, the user 2026-11-15)
  // shows as that picture; anything else stays text. S.nameEl(text) -> a string
  // or an <img>; S.shownEl(username) does it for what S.shown gives.
  S.nameEl = (text) => {
    const t = String(text ?? "");
    if (!/^https?:\/\/\S+$/i.test(t)) return t;
    const img = document.createElement("img");
    img.className = "ls-name-img";
    img.alt = img.title = t;
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.draggable = false;
    img.onerror = () => img.replaceWith(document.createTextNode(t)); // (a link to a page, or a dead picture)
    img.src = t;
    return img;
  };
  S.shownEl = (name) => S.nameEl(S.shown(name));

  // ---- API ----
  let legacy = null;
  try { legacy = localStorage.getItem(LEGACY_KEY); } catch {}
  // Reads that more than one part of a page asks for at once (a profile card
  // drawn again on every repaint, a game's patch notes) share one request
  // while it's out; each caller gets its own copy of the answer.
  const SHARED = new Set(["profile", "patch_notes", "game_stats", "play_stats", "feed", "sessions", "ach_compare"]);
  const inFlight = new Map();
  function api(route, body = {}, opts = {}) {
    if (!SHARED.has(route) || opts.keepalive) return send(route, body, opts);
    const key = `${route}|${opts.quiet ? 1 : 0}|${JSON.stringify(body)}`;
    let p = inFlight.get(key);
    if (!p) {
      p = send(route, body, opts).finally(() => inFlight.delete(key));
      inFlight.set(key, p);
    }
    return p.then((out) => structuredClone(out));
  }
  // Boot and the first sync may already be on their way: the launcher page asks
  // for them in its head, while these scripts load (index.html). Each is used
  // once, by the first call with the same request.
  const early = globalThis.LauncherEarly || {};
  delete globalThis.LauncherEarly;
  function takeEarly(route, body) {
    const p = early[route];
    if (!p) return null;
    delete early[route];
    return legacy || JSON.stringify(body) !== (route === "boot" ? "{}" : '{"idleSince":null}') ? null : p;
  }
  async function send(route, body, opts) {
    const headers = { "content-type": "application/json", "x-launcher": "1" };
    if (legacy) headers.authorization = "Bearer " + legacy;
    let res;
    try {
      res = await (takeEarly(route, body) || fetch("/api/" + route, { method: "POST", credentials: "same-origin", headers, body: JSON.stringify(body), keepalive: !!opts.keepalive, signal: opts.signal }));
    } catch {
      const err = new Error("Can't reach the server. Check your connection.");
      err.status = 0;
      throw err;
    }
    // (opts.blob: the answer is a file; an error is still the usual JSON)
    let out = {};
    try {
      if (opts.stream && res.ok) out = res;
      else out = await (opts.blob && res.ok ? res.blob() : res.json());
    } catch (e) {
      if (opts.blob && res.ok) { const err = new Error("The download didn't finish. Try again."); err.status = 0; throw err; }
    }
    if (res.ok && legacy) {
      // The server has now set the HttpOnly cookie for this same session.
      legacy = null;
      try { localStorage.removeItem(LEGACY_KEY); } catch {}
    }
    if (!res.ok) {
      const err = new Error(out.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.body = out;
      if (res.status === 401 && out.signedOut && !opts.quiet) signedOut(out.error);
      throw err;
    }
    return out;
  }
  core.api = api;

  // ---- the last boot, kept on this device ----
  // A repeat visit draws the launcher from the boot it got last time at once, then swaps in the
  // fresh one when it comes (usually the same). Only boot (games, settings, own account), never
  // chats or messages; it's forgotten on sign-out and after a week.
  const BOOT_CACHE_KEY = "lx-boot-cache", BOOT_CACHE_MS = 7 * 24 * 3600_000;
  const cachedBoot = () => {
    try {
      const c = JSON.parse(localStorage.getItem(BOOT_CACHE_KEY) || "null");
      return typeof c?.text === "string" && JSON.parse(c.text)?.me && Date.now() - c.at < BOOT_CACHE_MS ? c : null;
    } catch { return null; }
  };
  const keepBoot = (text) => { try { localStorage.setItem(BOOT_CACHE_KEY, JSON.stringify({ at: Date.now(), text })); } catch {} };
  const forgetBoot = () => { try { localStorage.removeItem(BOOT_CACHE_KEY); } catch {} };
  core.forgetBoot = forgetBoot;

  // Game frames delegate the keystroke here so only the top-level tab navigates.
  core.quickLinkURL = (value) => {
    try {
      const url = new URL(value);
      if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2048) return url.href;
    } catch {}
    return "";
  };
  core.quickRedirect = (event) => {
    if (!event.isTrusted || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || S.binding) return;
    if (event.code !== "Backslash" && event.code !== "IntlBackslash" && event.key !== "|") return;
    const url = core.quickLinkURL(core.boot?.prefs?.quickLink);
    if (!url) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) location.assign(url);
  };
  addEventListener("keydown", core.quickRedirect, true);

  // Keep running games in sync when the shortcut is edited in another tab.
  core.saveQuickLink = async (quickLink) => {
    const account = core.boot.me.id;
    const { prefs } = await api("prefs", { prefs: { quickLink } });
    if (prefs.quickLink !== quickLink || core.boot?.me?.id !== account) throw new Error("Could not save the shortcut. Try again.");
    core.boot.prefs.quickLink = quickLink;
    const cached = cachedBoot();
    if (!cached) return;
    const boot = JSON.parse(cached.text);
    if (boot.me.id !== account) return;
    boot.prefs.quickLink = quickLink;
    keepBoot(JSON.stringify(boot));
  };
  addEventListener("storage", (event) => {
    if (event.key !== BOOT_CACHE_KEY || !core.boot) return;
    const cached = cachedBoot();
    const boot = cached && JSON.parse(cached.text);
    core.boot.prefs.quickLink = boot?.me.id === core.boot.me.id ? boot.prefs?.quickLink || "" : "";
  });

  const inCall = () => { const v = S.voice; return !!(v && (v.room || v.joining || v.reconnecting)); };
  function signedOut(reason) {
    forgetBoot();
    if (!core.boot && !core.data) return;
    core.boot = core.data = null;
    closeWs();
    emit("signedout", reason || "");
  }
  core.logout = async () => {
    if (inCall()) try { await api("voice_leave", { conn: core.conn }); } catch {}
    try { await api("logout", {}, { quiet: true }); } catch {}
    try { localStorage.removeItem(LEGACY_KEY); } catch {}
    forgetBoot();
    core.boot = core.data = null;
    closeWs();
    emit("signedout", "");
  };

  // ---- boot / state ----
  core.start = async (opts = {}) => {
    // The first sync goes out alongside boot, not after it: one round trip
    // instead of two. It leaves out the status, so the saved one (invisible,
    // do not disturb) stays: this page doesn't know it yet. A page that
    // thinks nobody is signed in (opts.signedOut) skips it: it would only be
    // refused, and a boot that works syncs right after.
    const firstBody = syncBody();
    delete firstBody.status;
    const first = opts.signedOut ? null : api("sync", firstBody, { quiet: true }).catch(() => null);
    core.bootStage = "boot";
    const kept = opts.signedOut || legacy ? null : cachedBoot();
    const fresh = api("boot", {}, { quiet: true });
    const settle = async () => {
      let b;
      try {
        b = await fresh;
      } catch (e) {
        if (e.status === 403 && e.body?.suspended) { forgetBoot(); core.boot = core.data = null; emit("suspended", e.body); return "suspended"; }
        if (e.status === 401 || e.status === 403) { forgetBoot(); core.boot = null; return false; }
        throw e;
      }
      const text = JSON.stringify(b);
      keepBoot(text);
      // (drawn from last time's already: only a real change repaints)
      if (kept && kept.text === text && core.boot) return true;
      core.boot = ownTaglines(b);
      applyTheme();
      emit("boot", core.boot);
      return true;
    };
    if (kept) {
      // Drawn at once from last time's boot; the fresh one follows (or signs out if the session is gone).
      core.boot = ownTaglines(JSON.parse(kept.text));
      applyTheme();
      emit("boot", core.boot);
      (async () => {
        let ok;
        try { ok = await settle(); } catch { return; } // (offline or a server error: keep what's drawn)
        if (ok === "suspended") { closeWs(); return; }
        if (!ok) { core.boot = core.data = null; closeWs(); emit("signedout", ""); return; }
        connectWs();
        core.bootStage = "first-sync";
        const data = await first;
        core.bootStage = "sync";
        if (data?.me) { core.setData(data); emit("error", ""); } else await sync().catch(() => {});
        core.bootStage = "done";
      })();
      return true;
    }
    if ((await settle()) !== true) return false;
    connectWs();
    core.bootStage = "first-sync";
    const data = await first;
    core.bootStage = "sync";
    if (data?.me) { core.setData(data); emit("error", ""); } else await sync();
    core.bootStage = "done";
    return true;
  };
  // Each game's one-line tagline from the site itself (the user, 2026-11-26: what the game is, never
  // where its file came from). These win over the library's stored ones (friends/migrate-46.sql has
  // the same lines for the database); a game not listed keeps its stored line.
  const TAGLINES = {
    "minecraft": "Mine, craft and build anything you can imagine in an endless world of blocks.",
    "horizon": "Minecraft packed with The Sequel's mods, made for the Horizon Server.",
    "amongus": "Do your tasks, find the impostor and don't get voted off. 4 to 15 players online.",
    "angrybirds": "Fling furious birds at the pigs who stole their eggs, and bring the towers down.",
    "angrybirdsspace": "Slingshot through space, where every planet's gravity bends your shot.",
    "angrybirdsstarwars": "Lightsabers, blasters and the Force meet the slingshot.",
    "angrybirdsstarwars2": "The prequels, slingshot style, and this time you can join the Pork Side.",
    "angrybirdsgo": "Launch off the slingshot and race karts downhill across Piggy Island.",
    "balatro": "Play poker hands, collect game-breaking Jokers and chase impossible scores.",
    "brotato": "One potato, six weapons, endless alien waves. How long can you last?",
    "btd6": "Build the ultimate monkey defense and pop every last bloon.",
    "cookieclicker": "Click a cookie. Build a cookie empire. Keep going until it gets weird.",
    "domekeeper": "Dig deep for resources, then race back up to defend your dome.",
    "escapists2": "Blend into prison life, craft your tools and plot the perfect breakout.",
    "gardendless": "The fan-made Plants vs. Zombies 2: plant your defenses and hold back the horde through time.",
    "gettingoverit": "A man, a pot and a hammer against one very unforgiving mountain.",
    "henrystickmin": "Pick Henry's next move in six heists, and watch most of them go hilariously wrong.",
    "landlord": "Spin your slot machine, build crazy combos and make rent before it's due.",
    "badpiggies": "Build contraptions and get the pig to the goal.",
    "guitarhero": "Play your own songs on five frets.",
    "stardew": "Grow a farm, make friends and build a new life in Pelican Town, solo or in co-op.",
    "stickfight": "Chaotic stick-figure brawls for up to eight players on hundreds of maps.",
    "terraria": "Dig, fight, build and explore a world full of bosses and treasure, with friends.",
    "peak": "Lost scouts, one mysterious mountain, and the only way out is up.",
    "fnaf1": "Watch the cameras, save your power and survive five nights at Freddy's.",
    "fnaf2": "No doors this time: just a mask, a flashlight and a music box that must keep playing.",
    "fnaf3": "One animatronic, a failing horror attraction, and nowhere to hide.",
    "fnaf4": "Alone in a bedroom at night. Listen closely before you use the flashlight.",
    "fnaf4he": "FNAF 4's nightmares, dressed up for Halloween.",
    "fnafworld": "Build a party of animatronics and set off on a full-blown RPG adventure.",
    "fnafsl": "A new job underground at Circus Baby's, with a new task every night.",
    "fnafucn": "Fifty animatronics, all at once if you dare. You set the difficulty."
  };
  const ownTaglines = (boot) => { for (const g of boot?.games || []) if (TAGLINES[g.id]) g.tagline = TAGLINES[g.id]; return boot; };
  core.reboot = async () => {
    try { core.boot = ownTaglines(await api("boot")); applyTheme(); emit("boot", core.boot); } catch {}
  };
  core.setData = (d) => {
    if (!d?.me) return;
    const before = core.data;
    core.data = d;
    // (how far this device's clock is from the server's, so "for 12m" timers count from the server's times)
    if (d.now) core.skew = d.now - Date.now();
    notifyChanges(before, d);
    emit("state", d);
  };
  core.skew = 0;
  core.now = () => Date.now() + core.skew;

  // ---- presence patches ----
  // A friend's presence changed: the push carries what they now look like
  // (server/social.js presence(), already cut down to what this viewer may
  // see), so it goes straight into the lists they're in here instead of
  // asking the server for the whole state again. New objects and arrays, so
  // anything comparing them sees the change.
  const PRESENCE_KEYS = ["avatar", "status", "idleSince", "lastSeen", "game", "activity", "since", "worldCode", "playingWith", "note", "noteUntil"];
  core.PRESENCE_KEYS = PRESENCE_KEYS;
  core.mergePresence = (x, p) => {
    const out = { ...x };
    for (const k of PRESENCE_KEYS) out[k] = p[k] ?? null;
    return out;
  };
  function patchPresence(p) {
    const d = core.data;
    if (!d || !p || typeof p.name !== "string" || typeof p.status !== "string") return false;
    let hit = false;
    const list = (arr) => {
      if (!Array.isArray(arr) || !arr.some((x) => x?.name === p.name)) return arr;
      hit = true;
      return arr.map((x) => (x?.name === p.name ? core.mergePresence(x, p) : x));
    };
    const next = { ...d, friends: list(d.friends), dms: list(d.dms) };
    next.parties = (d.parties || []).map((party) => {
      const members = list(party.members);
      return members === party.members ? party : { ...party, members };
    });
    if (hit) { core.data = next; emit("state", next); }
    return hit;
  }
  core.patchPresence = patchPresence;
  // This account's own status or custom status changed (in another tab, or the custom status ran out).
  function patchMe(ev) {
    const d = core.data;
    if (!d?.me) return;
    const me = { ...d.me, note: ev.note || null, noteUntil: ev.noteUntil || null };
    if (typeof ev.status === "string" && !wantedStatus) me.status = ev.status;
    if (me.status === d.me.status && me.note === d.me.note && me.noteUntil === d.me.noteUntil) return;
    core.data = { ...d, me };
    emit("state", core.data);
  }
  core.run = async (route, body) => {
    const out = await api(route, body);
    core.setData(out);
    return out;
  };

  // ---- preferences ----
  const PREF_DEFAULTS = { theme: "dark", palette: "deepblue", accent: "#4b7bff", bgMotion: true, layout: "classic", hotkey: "KeyP", afk: 5, sounds: true, desktop: false, dmToasts: true, mentionsOnly: false, compact: false, ptt: false, pttKey: "KeyV", voiceGate: false, serverOrder: "", tour: "", uiSounds: false, cover: "", pin: "", hidden: "", seenNews: "", bellAt: "", pushOff: "", muted: "", remaps: "", fps: false, speedrun: false, srBest: "" };
  core.pref = (k) => core.boot?.prefs?.[k] ?? PREF_DEFAULTS[k];
  core.setPrefs = async (patch) => {
    const account = core.boot?.me?.id;
    if (core.boot) core.boot.prefs = { ...core.boot.prefs, ...patch };
    applyTheme();
    emit("prefs", core.boot?.prefs);
    const out = await api("prefs", { prefs: patch });
    // A late reply must not overwrite newer edits or another tab's shortcut.
    if (core.boot && core.boot.me?.id === account) {
      for (const key of Object.keys(patch)) {
        if (core.boot.prefs[key] !== patch[key]) continue;
        if (Object.hasOwn(out.prefs, key)) core.boot.prefs[key] = out.prefs[key];
        else delete core.boot.prefs[key];
      }
    }
  };
  // The last theme shown is remembered in this browser, so the next page
  // starts in it instead of flashing dark until boot comes back.
  const THEME_KEY = "ls-light";
  function applyTheme() {
    // (the launcher is dark only: light mode was removed on 2026-12-01)
    const light = false;
    document.documentElement.classList.remove("ls-light");
    // (the colour theme and background motion: html[data-theme], html.lx-still; cached for the next page's first paint)
    const pal = core.pref("palette"), still = core.pref("bgMotion") === false;
    showPalette(core.previewPalette || pal);
    document.documentElement.classList.toggle("lx-still", still);
    if (core.boot) try { localStorage.setItem(THEME_KEY, light ? "1" : "0"); localStorage.setItem("ls-palette", pal); localStorage.setItem("lx-still", still ? "1" : "0"); localStorage.setItem("ls-accent-vars", JSON.stringify(accentVars(core.pref("accent")))); } catch {}
  }
  // Time of Day: morning and evening Sunset, daytime Deep Blue, night Starfield.
  const timeOfDay = (h = new Date().getHours()) => ((h >= 5 && h < 8) || (h >= 17 && h < 20) ? "sunset" : h >= 8 && h < 17 ? "deepblue" : "starfield");
  // Accent Match: Deep Blue with the player's colour. The accent is lightened until it reads on
  // the panels (3:1), its button text is black or white (whichever reads better), and the second
  // glow is the accent turned 40 degrees round the colour wheel.
  const lum = (hex) => { const v = hex.slice(1).match(/../g).map((x) => { const c = parseInt(x, 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const mix = (hex, w, t) => "#" + hex.slice(1).match(/../g).map((x, i) => Math.round(parseInt(x, 16) * (1 - t) + parseInt(w.slice(1 + i * 2, 3 + i * 2), 16) * t).toString(16).padStart(2, "0")).join("");
  const hueTurn = (hex, deg) => {
    let [r, g, b] = hex.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    let h = 0, s = 0;
    if (d) { s = d / (1 - Math.abs(2 * l - 1)); h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4; }
    h = (h * 60 + deg + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return "#" + [r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("");
  };
  const SURFACE = "#141b24";
  function accentVars(hex) {
    if (!/^#[0-9a-f]{6}$/i.test(hex || "")) hex = "#4b7bff";
    hex = hex.toLowerCase();
    for (let t = 0.1; ratio(hex, SURFACE) < 3 && t <= 1; t += 0.1) hex = mix(hex, "#ffffff", 0.1);
    const text = ratio("#06121c", hex) >= ratio("#ffffff", hex) ? "#06121c" : "#ffffff";
    // (the lighter shade buttons use, 78% accent + white, gets its own readable text)
    const light = mix(hex, "#ffffff", 0.22), text2 = ratio(text, light) > ratio("#ffffff", light) ? text : "#ffffff";
    return { "--t-accent": hex, "--t-accent-text": text, "--ls-on-accent2": text2, "--t-glow-1": hex, "--t-glow-2": hueTurn(hex, 40) };
  }
  core.accentVars = accentVars;
  core.contrast = ratio;
  // Shows a theme on the page (the saved one, or one being pointed at in the picker).
  function showPalette(p) {
    const d = document.documentElement;
    const shown = p === "timeofday" ? timeOfDay() : p;
    const vars = accentVars(core.pref("accent"));
    for (const k in vars) { if (shown === "accent") d.style.setProperty(k, vars[k]); else d.style.removeProperty(k); }
    d.dataset.theme = shown;
  }
  core.showPalette = showPalette;
  // (Time of Day: checked once a minute; the hour's new theme crossfades in over two seconds)
  setInterval(() => {
    if (core.pref("palette") !== "timeofday" || core.previewPalette) return;
    const want = timeOfDay(), d = document.documentElement;
    if (d.dataset.theme === want) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || !document.startViewTransition || document.hidden;
    if (calm) { showPalette("timeofday"); return; }
    d.classList.add("lx-tod-swap");
    const vt = document.startViewTransition(() => showPalette("timeofday"));
    vt.ready.catch(() => {}); vt.updateCallbackDone.catch(() => {});
    vt.finished.catch(() => {}).finally(() => d.classList.remove("lx-tod-swap"));
  }, 60_000);
  core.applyTheme = applyTheme;

  // ---- presence ----
  let wantedStatus = null;
  let syncing = false;
  let lastInput = Date.now();
  let wasIdle = false;
  core.myStatus = () => wantedStatus || core.data?.me?.status || "online";
  const isIdle = () => core.pref("afk") > 0 && core.myStatus() === "online" && Date.now() - lastInput >= core.pref("afk") * 60_000;
  core.isIdle = isIdle;
  core.shownStatus = () => (core.myStatus() === "invisible" ? "offline" : isIdle() ? "away" : core.myStatus());
  // Idle is the whole site's, not one tab's: every open tab shares its last
  // input (localStorage), so a launcher tab left in the background doesn't
  // read as idle while the player is busy in a game tab. A game that's running
  // in a visible tab counts as activity too (games in their own frame or with
  // the pointer locked don't always pass input up to this page).
  const INPUT_KEY = "mcweb_last_input";
  let sharedAt = 0;
  const active = (at = Date.now()) => {
    if (at > lastInput) lastInput = at;
    if (lastInput - sharedAt > 5000) { sharedAt = lastInput; try { localStorage.setItem(INPUT_KEY, String(lastInput)); } catch {} }
    if (wasIdle && !isIdle()) { wasIdle = false; sync(); }
  };
  try { lastInput = Math.max(lastInput, Number(localStorage.getItem(INPUT_KEY)) || 0); } catch {}
  addEventListener("storage", (e) => { if (e.key === INPUT_KEY) active(Math.min(Date.now(), Number(e.newValue) || 0)); });
  for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "focus"]) {
    addEventListener(type, () => active(), { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") active(); });
  const gameRunning = () => {
    if (!core.game || document.visibilityState !== "visible") return false;
    try { return core.game.presence?.()?.playing !== false; } catch { return false; }
  };
  core.setStatus = (s) => {
    wantedStatus = s;
    // (shown at once: the picker, the dots and the lists don't wait for the server)
    if (core.data?.me) { core.data = { ...core.data, me: { ...core.data.me, status: s } }; emit("state", core.data); }
    if (syncing) core.syncSoon(250); else sync();
  };
  /** The custom status: text (empty clears it) and when it clears (ms, or null to keep it). */
  core.setNote = async (text, until) => {
    const out = await api("status_note", { text: String(text || ""), until: until ?? null });
    patchMe({ note: out.note, noteUntil: out.noteUntil });
    return out;
  };
  /** The custom status that's showing: none once it ran out (the server clears it on the next heartbeat). */
  core.noteOf = (p) => (p?.note && (!p.noteUntil || p.noteUntil > core.now()) ? p.note : null);

  // A game page reports its game only while the game runs (presence().playing
  // false: just the page is open), with what the player is doing in it.
  let sentGame = null;
  let sentAt = 0;
  function gameFields() {
    const { playing, activity, ...p } = core.game.presence?.() || {};
    const on = playing !== false;
    return { worldCode: null, playingWith: null, worldName: null, ...p, game: on ? core.game.id : null, activity: on && activity ? String(activity) : null };
  }
  function syncBody() {
    wasIdle = isIdle();
    // (the status goes only when it was just picked here: the server keeps the saved one, so a tab
    // that hasn't heard about a change made in another tab doesn't put the old one back)
    const body = { idleSince: wasIdle ? lastInput : null };
    if (wantedStatus) body.status = wantedStatus;
    if (core.game) Object.assign(body, (sentGame = gameFields()));
    sentAt = Date.now();
    return body;
  }
  // Starting or leaving a game or a world syncs on the next check; a new
  // activity (a BTD6 round) waits for 20 s since the last sync.
  function gameMoved() {
    if (!core.game || !sentGame) return false;
    const g = gameFields();
    if (g.game !== sentGame.game || g.worldCode !== sentGame.worldCode || g.playingWith !== sentGame.playingWith || g.worldName !== sentGame.worldName) return true;
    return g.activity !== sentGame.activity && Date.now() - sentAt > 20_000;
  }
  // light === true: a plain "still here" heartbeat. The server skips sending the whole social
  // state back (the live connection already pushes every change), which was most of the
  // site's database reads.
  async function sync(light) {
    if (!core.boot || syncing) return;
    syncing = true;
    try {
      const body = syncBody();
      if (light === true) body.beat = true;
      const out = await api("sync", body);
      if (wantedStatus === body.status) wantedStatus = null;
      if (out?.me) core.setData(out);
      emit("error", "");
    } catch (e) {
      if (e.status !== 401) emit("error", e.message);
    } finally {
      syncing = false;
    }
  }
  core.sync = sync;
  let syncTimer = null;
  core.syncSoon = (ms = 300) => { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); };

  // Other tabs of this site: when a game tab closes while the launcher is
  // still open, it clears its game instead of marking the account offline.
  const tabId = Math.random().toString(36).slice(2);
  const peers = new Map();
  let channel = null;
  try {
    channel = new BroadcastChannel("launcher-tabs");
    channel.onmessage = (e) => {
      if (e.data?.bye) peers.delete(e.data.id); else if (e.data?.id) peers.set(e.data.id, Date.now());
      if (e.data?.hello) channel.postMessage({ id: tabId });
    };
    channel.postMessage({ id: tabId, hello: true });
    setInterval(() => channel.postMessage({ id: tabId }), 20_000);
  } catch {}
  const otherTabs = () => [...peers.values()].some((t) => Date.now() - t < 45_000);
  addEventListener("pagehide", () => {
    try { channel?.postMessage({ id: tabId, bye: true }); } catch {}
    if (!core.boot) return;
    // (the hub drops the tab from its call when the socket closes; this is only a backup, and only while in one)
    if (core.conn && inCall()) api("voice_leave", { conn: core.conn }, { keepalive: true }).catch(() => {});
    const body = otherTabs() ? (core.game ? { game: null } : null) : { leaving: true };
    if (body) api("sync", body, { keepalive: true }).catch(() => {});
  });
  addEventListener("pageshow", (e) => { if (e.persisted) sync(); });

  // ---- live socket ----
  let ws = null;
  let wsDelay = 2000;
  let wsHeard = 0; // (when the hub last sent anything)
  function closeWs() {
    const s = ws;
    ws = null;
    core.wsUp = false;
    core.conn = null;
    if (s) { try { s.close(); } catch {} }
  }
  function connectWs() {
    // (a game page the launcher has open in the background or as a settings panel: the launcher's own connection is enough)
    if (!core.boot || ws || globalThis.LAUNCHER_QUIET) return;
    let sock;
    try { sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`); } catch { return; }
    ws = sock;
    sock.onopen = () => { core.wsUp = true; wsDelay = 2000; sync(); emit("socket", true); };
    sock.onmessage = (e) => {
      wsHeard = Date.now();
      if (e.data === "pong" || e.data === '{"type":"PONG"}') return;
      let ev;
      try { ev = JSON.parse(e.data); } catch { return; }
      if (ev.t === "hello") { core.conn = ev.conn; emit("conn", ev.conn); return; }
      onEvent(ev);
    };
    sock.onclose = () => {
      const wasOurs = ws === sock;
      if (wasOurs) { ws = null; core.wsUp = false; core.conn = null; emit("socket", false); }
      if (core.boot && wasOurs) setTimeout(connectWs, wsDelay);
      wsDelay = Math.min(wsDelay * 2, 60_000);
    };
  }
  core.send = (msg) => { if (ws && core.wsUp) { try { ws.send(JSON.stringify(msg)); return true; } catch {} } return false; };
  // Keep-alive: the hub answers this exact text itself without waking up (rt/index.js's
  // auto-response), so it costs no Durable Object request; and only after 45 s of quiet,
  // since anything the hub sends already shows the connection is alive.
  setInterval(() => {
    if (core.wsUp && Date.now() - wsHeard >= 45_000) try { ws.send('{"type":"HEARTBEAT"}'); } catch {}
  }, 15_000);

  function onEvent(ev) {
    switch (ev.t) {
      case "sync": core.syncSoon(); if (ev.invite) notify(`${ev.from} invited you to the server ${ev.invite}`, { kind: "invite" }); break;
      // A friend's new presence, patched in place; an old-style push (no presence in it) or one for
      // someone this page doesn't list falls back to a slow sync.
      case "presence": {
        let ok = false;
        try { ok = !!ev.p && ev.p.name === ev.name && patchPresence(ev.p); } catch (e) { console.error("[social] presence", e); }
        if (!ev.p) core.syncSoon(4000);
        else if (!ok) ev.unlisted = true;
        emit("presence", ev);
        break;
      }
      case "me": patchMe(ev); break;
      case "signedout": signedOut("You were signed out."); break;
      case "boot": core.reboot(); break;
      case "site": core.reboot(); break;
      // Feedback (launcher.js): an admin answered yours, or (admins) a player sent some.
      case "feedback":
        if (core.boot && !location.hash.startsWith(`#/feedback/${ev.id}`)) {
          core.boot.feedbackUnread = (core.boot.feedbackUnread || 0) + 1;
          notify(ev.status ? `Your feedback "${ev.title}" is now ${{ open: "open", progress: "in progress", done: "done", declined: "declined" }[ev.status] || ev.status}` : `An admin replied to your feedback "${ev.title}"`, { kind: "feedback" });
          emit("feedbackUnread");
        }
        break;
      case "feedback_new":
        if (!location.hash.startsWith(`#/admin/feedback/${ev.id}`)) notify(ev.reply ? `${ev.from} replied on "${ev.title}" (Admin > Feedback)` : `New feedback from ${ev.from}: "${ev.title}"`, { kind: "feedback" });
        break;
      default: break;
    }
    emit("event", ev);
    emit("ev:" + ev.t, ev);
  }

  // ---- browser errors (Admin > Errors) ----
  // Only the error's own line and where it was: never what was typed, chat text or keys.
  // Grouped here, sent at most every 30 s, a handful at a time.
  const errors = new Map();
  let errorTimer = 0;
  const lowDevice = () => /CrOS/.test(navigator.userAgent) || (navigator.deviceMemory || 8) <= 4;
  function reportError(message, file, line, game) {
    const msg = String(message || "").slice(0, 200);
    // (browser noise that says nothing about the site)
    if (!msg || /ResizeObserver loop|^Script error\.?$|Extension context invalidated/i.test(msg)) return;
    let path = "";
    try { if (file) { const u = new URL(file, location.href); if (!/^https?:$/.test(u.protocol)) return; path = u.pathname.replace(/^\/_v\/[0-9a-f]+\//, "/"); } } catch {}
    const key = `${msg}|${path}|${line || 0}`;
    const had = errors.get(key);
    if (had) had.n++;
    else if (errors.size < 12) errors.set(key, { message: msg, file: path, line: line || 0, n: 1, low: lowDevice(), game: game || (/^\/games\/([\w-]+)\//.exec(location.pathname) || [])[1] || "launcher" });
    errorTimer ||= setTimeout(flushErrors, 30_000);
  }
  function flushErrors() {
    errorTimer = 0;
    if (!errors.size || !core.boot) return;
    const list = [...errors.values()].slice(0, 6);
    errors.clear();
    api("client_errors", { list }, { quiet: true, keepalive: true }).catch(() => {});
  }
  core.reportError = reportError;
  addEventListener("error", (e) => { if (e.message) reportError(e.message, e.filename, e.lineno); });
  addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    // (a refused API call is an answer, not a bug)
    if (r?.status !== undefined) return;
    reportError(r?.message || String(r), /(https?:[^\s)]+?):(\d+):\d+/.exec(r?.stack || "")?.[1] || "", Number(/(https?:[^\s)]+?):(\d+):\d+/.exec(r?.stack || "")?.[2]) || 0);
  });
  addEventListener("pagehide", flushErrors);

  // ---- notifications ----
  let audioCtx = null;
  core.beep = (kind = "msg") => {
    if (!core.pref("sounds")) return;
    try {
      audioCtx ||= new AudioContext();
      const t = audioCtx.currentTime;
      // ringback: the soft double tone you hear while your call rings.
      const notes = kind === "mention" ? [880, 1175] : kind === "call" ? [660, 880, 660] : kind === "ringback" ? [440, 440] : kind === "join" ? [523, 784] : kind === "leave" ? [784, 523] : [740];
      const step = kind === "ringback" ? 0.42 : 0.09;
      const len = kind === "ringback" ? 0.34 : 0.16;
      const vol = kind === "ringback" ? 0.035 : 0.08;
      notes.forEach((f, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = "sine";
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * step);
        g.gain.exponentialRampToValueAtTime(vol, t + i * step + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * step + len);
        o.connect(g).connect(audioCtx.destination);
        o.start(t + i * step);
        o.stop(t + i * step + len + 0.02);
      });
    } catch {}
  };
  /** In-page toast, plus a desktop notification when the tab is hidden. */
  function notify(text, opts = {}) {
    emit("toast", { text, ...opts });
    if (opts.sound !== false) core.beep(opts.kind === "mention" ? "mention" : opts.kind === "call" ? "call" : "msg");
    if (document.hidden && core.pref("desktop") && "Notification" in globalThis && Notification.permission === "granted") {
      try { new Notification("Launcher", { body: text, tag: opts.tag || undefined, silent: true }); } catch {}
    }
  }
  core.notify = notify;

  function notifyChanges(before, after) {
    if (!before) return;
    const had = new Set((before.incoming || []).map((r) => r.name));
    for (const r of after.incoming || []) if (!had.has(r.name)) notify(`${r.name} sent you a friend request`, { kind: "request" });
    const invHad = new Set((before.serverInvites || []).map((i) => i.id));
    for (const i of after.serverInvites || []) if (!invHad.has(i.id) && !core.wsUp) notify(`${i.by} invited you to ${i.name}`, { kind: "invite" });
  }

  core.unreadTotal = () => {
    const d = core.data;
    if (!d) return 0;
    return Object.values(d.unread || {}).reduce((a, b) => a + b, 0)
      + (d.parties || []).reduce((a, p) => a + p.unread, 0)
      + (d.incoming?.length || 0)
      + (d.servers || []).reduce((a, s) => a + s.mentions, 0)
      + (d.serverInvites?.length || 0);
  };

  // Presence heartbeat; faster while the socket is down.
  let ticks = 0, beats = 0;
  setInterval(() => {
    if (!core.boot) return;
    ticks++;
    if (gameRunning()) active();
    const beat = core.wsUp ? ticks % 9 === 0 : ticks % 3 === 0;
    if (isIdle() !== wasIdle || gameMoved()) sync();
    // (with the live connection up, 4 heartbeats in 5 are light; every 5th, about every
    // 4 minutes, still brings the whole state, catching friends whose tab closed unseen)
    else if (beat) sync(core.wsUp && ++beats % 5 !== 0);
    if (!core.wsUp) emit("poll");
  }, 5000);

  // ---- small shared helpers for the UIs ----
  core.ago = (t) => {
    if (!t) return "a while ago";
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
    return new Date(t).toLocaleDateString();
  };
  core.gameName = (id) => core.boot?.games?.find((g) => g.id === id)?.name || (id ? id[0].toUpperCase() + id.slice(1) : "");
  core.keyLabel = (code) => String(code || "").replace(/^Key|^Digit/, "").replace(/^Numpad/, "Num ").replace(/(Left|Right)$/, " $1");
})();

// Banners (the site's and a game's own; never the End's) fold away with the chevron on their right and open
// again with it. A folded banner is remembered by its text, so a changed banner always opens again.
(() => {
  if (typeof document === "undefined" || typeof MutationObserver !== "function") return;
  const KEY = "lx-banner-folded";
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } };
  const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };
  const slotOf = (b) => (b.classList.contains("lx-end-banner") ? "end" : "site");
  const textOf = (b) => (b.querySelector(".lx-banner-text")?.textContent || "").trim();
  const svg = '<svg class="lx-fold-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
  const megaphone = '<svg class="lx-fold-ic" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg>';
  const style = document.createElement("style");
  // Folded: the banner shrinks to a thin glowing strip in its own colour, with a small pull-tab
  // under its right end ("Show message") to bring it back. Folding and opening animate the height
  // and fade the words (toggle below); with reduced motion or on a low-end device it just switches.
  style.textContent = ".lx-banner.lx-foldable { position: relative; padding-right: 46px; }"
    + ".lx-banner-fold { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; justify-content: center; gap: 6px; width: 28px; height: 28px; padding: 0; border: 0; border-radius: calc(7px * var(--sq, 1)); background: var(--t-color-ffffff-alpha-0_12); color: var(--t-color-ffffff); cursor: pointer; font-family: inherit; font-size: 12px; font-weight: 650; line-height: 1; letter-spacing: 0.01em; white-space: nowrap; text-shadow: 0 1px 1px var(--t-color-000000-alpha-0_25); }"
    + ".lx-banner-fold { transition: background-color 0.15s, transform 0.2s cubic-bezier(.2,.8,.2,1), box-shadow 0.2s, filter 0.15s; }"
    + ".lx-banner-fold:hover { background: var(--t-color-ffffff-alpha-0_22); } .lx-banner-fold:focus-visible { outline: 2px solid var(--t-color-ffffff); outline-offset: 1px; }"
    + ".lx-banner-fold .lx-fold-chev { flex: none; transition: transform 0.25s cubic-bezier(.2,.8,.2,1); } .lx-banner:not(.lx-folded) .lx-banner-fold:hover .lx-fold-chev { transform: translateY(-2px); }"
    + ".lx-banner-fold .lx-fold-ic, .lx-banner-fold .lx-fold-label { display: none; }"
    // the strip
    + ".lx-banner.lx-folded { height: 3px; min-height: 0; padding: 0 !important; border: 0; overflow: visible; z-index: 30; box-shadow: 0 0 10px var(--t-color-3896dc-alpha-0_45), 0 1px 0 var(--t-color-000000-alpha-0_35) !important; }"
    // (in the launcher the top bar stays pinned while the page scrolls: the strip and its tab go under it, not over it)
    + ".lx-shell > .lx-banner.lx-folded { margin: 0 !important; z-index: 2; }"
    + ".lx-banner.lx-folded:not(.lx-shell > *) { margin-bottom: 30px; border-radius: calc(3px * var(--sq, 1)); }"
    + ".lx-banner.lx-end-banner.lx-folded { box-shadow: 0 0 10px var(--t-color-8c46c8-alpha-0_45), 0 1px 0 var(--t-color-000000-alpha-0_35) !important; }"
    + ".lx-banner.lx-folded > :not(.lx-banner-fold) { display: none !important; }"
    // the pull-tab
    + ".lx-banner.lx-folded .lx-banner-fold { top: 3px; right: 16px; transform: none; width: auto; height: 26px; padding: 0 9px 0 10px; border-radius: 0 0 calc(10px * var(--sq, 1)) calc(10px * var(--sq, 1));"
    + " background: linear-gradient(180deg, var(--t-color-175b90), var(--t-color-0f4068)); box-shadow: inset 0 -1px 0 var(--t-color-ffffff-alpha-0_08), 0 4px 12px var(--t-color-000000-alpha-0_4), 0 0 0 1px var(--t-color-66c0f4-alpha-0_18); }"
    + ".lx-banner.lx-end-banner.lx-folded .lx-banner-fold { background: linear-gradient(180deg, var(--t-color-43205f), var(--t-color-2c1442)); }"
    + ".lx-banner.lx-folded .lx-banner-fold .lx-fold-ic, .lx-banner.lx-folded .lx-banner-fold .lx-fold-label { display: inline-block; }"
    + ".lx-banner.lx-folded .lx-banner-fold .lx-fold-ic { opacity: 0.9; }"
    + ".lx-banner.lx-folded .lx-banner-fold .lx-fold-chev { transform: rotate(180deg); width: 14px; height: 14px; opacity: 0.85; }"
    + ".lx-banner.lx-folded .lx-banner-fold:hover { filter: brightness(1.18); transform: translateY(2px); box-shadow: inset 0 -1px 0 var(--t-color-ffffff-alpha-0_08), 0 7px 16px var(--t-color-000000-alpha-0_45), 0 0 0 1px var(--t-color-66c0f4-alpha-0_3); }"
    + ".lx-banner.lx-folded .lx-banner-fold:hover .lx-fold-chev { transform: rotate(180deg) translateY(-2px); }"
    + ".lx-banner.lx-folded .lx-banner-fold:active { transform: translateY(1px); }"
    // a slow light that runs along the strip now and then
    + ".lx-banner.lx-folded::after { content: \"\"; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;"
    + " background: linear-gradient(90deg, transparent 0 40%, var(--t-color-bee6ff-alpha-0_85) 50%, transparent 60% 100%) no-repeat; background-size: 250% 100%; background-position: 130% 0; animation: lx-strip-sheen 7s ease-in-out 1.2s infinite; }"
    + "@keyframes lx-strip-sheen { 0%, 70% { background-position: 130% 0; } 100% { background-position: -30% 0; } }"
    + "@media (max-width: 640px) { .lx-banner.lx-folded .lx-banner-fold { right: 10px; } }"
    + "@media (prefers-reduced-motion: reduce) { .lx-banner-fold, .lx-banner-fold .lx-fold-chev { transition: none; } .lx-banner.lx-folded::after { animation: none; display: none; } }"
    + "html.lx-low .lx-banner.lx-folded::after { animation: none; display: none; }";
  (document.head || document.documentElement).append(style);
  function sync(b) {
    const text = textOf(b);
    const folded = !!text && read()[slotOf(b)] === hash(text);
    b.classList.toggle("lx-folded", folded);
    const btn = b.querySelector(":scope > .lx-banner-fold");
    if (btn) { btn.setAttribute("aria-expanded", String(!folded)); btn.title = btn.ariaLabel = folded ? "Show the whole message" : "Fold this message away"; }
  }
  const still = () => document.documentElement.classList.contains("lx-low") || matchMedia("(prefers-reduced-motion: reduce)").matches || typeof Element.prototype.animate !== "function";
  const EASE = "cubic-bezier(.2,.8,.2,1)";
  function toggle(b) {
    if (b._lxAnim) return;
    const all = read();
    const text = textOf(b);
    const opening = b.classList.contains("lx-folded");
    if (opening) delete all[slotOf(b)];
    else if (text) all[slotOf(b)] = hash(text);
    write(all);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || typeof b.animate !== "function") { sync(b); return; }
    // Out: the banner (words, box and all) fades and lifts away. Then it switches to its other
    // state, its height eases from the old size to the new one while the new state fades and
    // settles in (the words one after another when opening). Opacity, transform and one short
    // height change, so it stays smooth on low-end devices too.
    const h0 = b.getBoundingClientRect().height;
    b._lxAnim = b.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: opening ? "translateY(-3px)" : "translateY(-6px) scale(0.985)" }],
      { duration: opening ? 120 : 170, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" });
    b._lxAnim.onfinish = () => {
      sync(b);
      const h1 = b.getBoundingClientRect().height;
      b.getAnimations().forEach((a) => a.cancel());
      if (opening) b.style.overflow = "hidden"; // (closing: the pull-tab hangs below the strip, so it stays visible)
      const grow = b.animate([{ height: h0 + "px" }, { height: h1 + "px" }], { duration: 300, easing: EASE });
      b.animate([{ opacity: 0, transform: opening ? "translateY(-8px)" : "translateY(-10px) scale(0.94)" }, { opacity: 1, transform: "none" }],
        { duration: opening ? 320 : 360, delay: opening ? 40 : 90, easing: EASE, fill: "backwards" });
      if (opening) {
        const btn = b.querySelector(":scope > .lx-banner-fold");
        [...b.children].filter((x) => x !== btn).forEach((w, k) => w.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }],
          { duration: 280, delay: 120 + k * 60, easing: EASE, fill: "backwards" }));
      }
      b._lxAnim = grow;
      grow.onfinish = grow.oncancel = () => { b._lxAnim = null; b.style.overflow = ""; };
    };
    b._lxAnim.oncancel = () => { b._lxAnim = null; };
  }
  function enhance(b) {
    // (the End's banner always shows in full: it can't be folded away)
    if (b._lxFold || b.classList.contains("lx-banner-preview") || b.classList.contains("lx-end-banner")) return;
    b._lxFold = true;
    b.classList.add("lx-foldable");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lx-banner-fold";
    btn.innerHTML = `${megaphone}<span class="lx-fold-label">Show message</span>${svg}`;
    btn.addEventListener("click", (e) => { e.stopPropagation(); toggle(b); });
    b.append(btn);
    sync(b);
    // (a new message in the same banner: it opens again)
    new MutationObserver(() => sync(b)).observe(b.querySelector(".lx-banner-text") || b, { childList: true, characterData: true, subtree: true });
  }
  const scan = (root) => { if (root.matches?.(".lx-banner")) enhance(root); root.querySelectorAll?.(".lx-banner").forEach(enhance); };
  const start = () => {
    scan(document);
    new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n); }).observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
