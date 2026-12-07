// The launcher page: sign-in / sign-up / recovery, then a Steam-style shell
// with the game library, the social page, settings and (for admins) the
// admin dashboard. Social itself lives in /social/*.js.
(() => {
  const S = globalThis.LauncherSocial;
  const core = S.core;
  const { h, btn, avatar, STATUS_LABEL } = S.ui.helpers;
  const app = document.getElementById("app");
  let FT = null, ADMINX = null, HOSTING = null; // launcher/features.js, admin-extra.js and hosting.js (made at the end of this file)
  const toast = (t, bad) => S.ui.toast(t, bad);
  const NAME_RE = /^[A-Za-z0-9_]{3,16}$/;

  // Old links: "/?join=..." used to open Minecraft directly.
  const qs = new URLSearchParams(location.search);
  if (qs.has("join")) { location.replace(`/games/minecraft/#join=${encodeURIComponent(qs.get("join"))}`); return; }

  let site = { downloads: null, signupOpen: false, phraseOpen: false };
  let screen = "signin"; // signin | signup | recover | suspended | app
  // ---- problem reports: a launcher that sticks on its loading outline or breaks
  // tells the server where (boot_reports, game "launcher"; read with wrangler) ----
  let reportsLeft = 4, startStage = "scripts";
  function reportProblem(kind, step, extra) {
    if (reportsLeft-- <= 0 || !core.boot) return;
    let loads = [];
    try { loads = [...cache].slice(0, 30).map(([k, c]) => `${k}:${c.busy ? "busy" : c.error ? "err" : c.data == null ? "none" : "ok"}`); } catch {}
    const report = { kind, step: String(step).slice(0, 80), route: location.hash.slice(0, 80), stage: startStage, core: core.bootStage || null, screen,
      ms: Math.round(performance.now()), loads, ua: navigator.userAgent.slice(0, 160), ...extra };
    core.api("boot_report", { game: "launcher", report }, { quiet: true }).catch(() => {});
  }
  const errorText = (e) => ({ message: String(e?.message || e).slice(0, 300), stack: String(e?.stack || "").slice(0, 1500) });
  addEventListener("error", (e) => reportProblem("error", e.message || "error", errorText(e.error || e.message)));
  addEventListener("unhandledrejection", (e) => reportProblem("error", e.reason?.message || "rejection", errorText(e.reason)));
  let suspended = null;
  const socialEl = h("div.lx-social-host");
  let socialMounted = false;

  // ---- helpers ----
  const field = (label, input, hint) => h("label.ls-field", null, h("span.ls-field-label", { text: label }), input, hint ? h("span.ls-sub", { text: hint }) : null);
  async function attempt(errEl, fn) {
    errEl.textContent = "";
    try { return await fn(); } catch (e) {
      errEl.textContent = e.message;
      // (the message slides in under what it's about; it ends where it's drawn even if cut short)
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) try { errEl.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: EASE_OUT }); } catch {}
      return undefined;
    }
  }
  /** Runs `fn` with `button` showing a spinner (and not pressable) until it's done. */
  async function busy(button, fn) {
    button.disabled = true;
    button.classList.add("busy");
    try { return await fn(); } finally { button.disabled = false; button.classList.remove("busy"); }
  }
  // A password box with an eye to show what was typed, and a Caps Lock warning under it.
  const EYE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-2.6 3.5M6.6 6.6A17.4 17.4 0 0 0 2 12s3.6 7 10 7a9.8 9.8 0 0 0 5.4-1.6M3 3l18 18M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  function pwField(label, input, hint) {
    const eye = h("button.lx-pw-eye", { type: "button", title: "Show password", "aria-label": "Show password", "aria-pressed": "false" });
    eye.innerHTML = EYE;
    eye.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      eye.innerHTML = show ? EYE_OFF : EYE;
      eye.title = show ? "Hide password" : "Show password";
      eye.setAttribute("aria-label", eye.title);
      eye.setAttribute("aria-pressed", String(show));
      input.focus();
    });
    const caps = h("span.lx-caps", { text: "Caps Lock is on", hidden: true });
    const check = (e) => { if (e.getModifierState) caps.hidden = !e.getModifierState("CapsLock"); };
    input.addEventListener("keydown", check);
    input.addEventListener("keyup", check);
    input.addEventListener("blur", () => { caps.hidden = true; });
    return h("label.ls-field", null, h("span.ls-field-label", { text: label }), h("div.lx-pw", null, input, eye), caps, hint ? h("span.ls-sub", { text: hint }) : null);
  }
  /** A friendly "nothing here" line: an icon, what's missing and what to do about it. */
  const emptyState = (icon, text, sub) => h("div.lx-empty", null, h("span.lx-empty-ic", null, S.icon(icon, 20)),
    h("div.lx-empty-body", null, h("div.lx-empty-text", { text }), sub ? h("div.ls-sub", { text: sub }) : null));
  /** Placeholder rows while a list loads. */
  const loadingRows = (n = 3, cls = ".lx-skel-row") => h("div.lx-loading-rows", { "aria-busy": "true", "aria-label": "Loading" }, ...Array.from({ length: n }, () => h("div.lx-skel" + cls)));
  // Settings and admin pages: a title with a line under it, then groups of rows on cards.
  const paneHead = (title, sub, ...extra) => h("header.lx-pane-head", null, h("div.ls-grow", null, h("h2", { text: title }), sub ? h("p.ls-sub", { text: sub }) : null), ...extra);
  const group = (title, sub, ...kids) => h("section.lx-group", null,
    title ? h("div.lx-group-head", null, h("h3", null, title), sub ? h("p.ls-sub", { text: sub }) : null) : null,
    h("div.lx-group-body", null, ...kids));
  // Something that can't be undone, apart from the rest: a red-edged card with what it does and its button(s).
  const dangerZone = (title, text, ...buttons) => h("section.lx-group.lx-danger", null, h("div.lx-danger-row", null,
    h("span.lx-danger-ic", null, S.icon("alert", 18)), h("div.ls-grow", null, h("h3", { text: title }), h("p.ls-sub", { text })), h("div.lx-danger-btns", null, ...buttons)));
  // A count beside a group's title ("Blocked 3"), and a date the way the admin and settings pages write it.
  const countPill = (n) => h("span.lx-count", { text: String(n) });
  const shortDate = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  /** Placeholder rows in the shape of a list row: a picture and two lines. */
  const skelRows = (n, pic = ".lx-skel-pic") => h("div.lx-loading-rows.lx-skel-rows", { "aria-busy": "true", "aria-label": "Loading" },
    ...Array.from({ length: n }, (_, i) => h("div.lx-skel-trow", { style: `--w: ${[62, 48, 70, 55, 40, 66][i % 6]}%` }, h("i.lx-skel" + pic), h("div.ls-grow", null, h("i.lx-skel.lx-skel-l1"), h("i.lx-skel.lx-skel-l2")))));
  /** A failed load: what went wrong, and a way to try again. */
  const errorState = (title, msg, retry) => h("div.lx-fail", { role: "alert" }, emptyState("wifiOff", title, msg), retry ? btn("ls-btn.grey.small", [S.icon("refresh", 15), "Try again"], retry) : null);
  // On a phone the side menu is a row of tabs: the open one scrolls into view when the page opens.
  const showTab = (nav) => requestAnimationFrame(() => {
    const on = nav.querySelector(".on");
    if (!on || !nav.closest(".lx-fresh") || nav.scrollWidth <= nav.clientWidth) return;
    const a = on.getBoundingClientRect(), b = nav.getBoundingClientRect();
    nav.scrollLeft += (a.left + a.width / 2 - (b.left + b.width / 2)) / (nav.currentCSSZoom || 1); // (screen px -> the zoomed console's px)
  });
  const route = () => {
    const raw = location.hash.replace(/^#\/?/, "");
    const [page, ...rest] = raw.split("/");
    // (no hash at all is the library too: "".split gives [""], which a default wouldn't catch)
    return { page: page || "library", rest };
  };
  const go = (hash) => { if (location.hash !== hash) location.hash = hash; else render(); };
  S.openSettings = () => go("#/settings/account");
  S.openProfile = (name) => go(`#/profile/${encodeURIComponent(name)}`);

  // ---- game art: the game's banner or cover picture with its official logo (or a plain colour tile); the small icon is its app icon ----
  const ART_COLOUR = { minecraft: "#3f6b34", gardendless: "#2d6496", terraria: "#4f86c9", gettingoverit: "#4f7898", amongus: "#c61111", btd6: "#2f7fd1", stickfight: "#14122e", stardew: "#2c5d9e", brotato: "#5b4a32", balatro: "#9b1c2e", landlord: "#2c6e49", badpiggies: "#3f8f2a", guitarhero: "#7a2f8f", domekeeper: "#c86d28", cookieclicker: "#8b5a2b", henrystickmin: "#2d5a8c", escapists2: "#d9731c", peak: "#7a5cd6", horizon: "#3f6b34", fnaf1: "#3a2a1a", fnaf2: "#3a2a1a", fnaf3: "#3a2a1a", fnaf4: "#3a2a1a", fnaf4he: "#3a2a1a", fnafworld: "#3a2a1a", fnafsl: "#3a2a1a", fnafucn: "#3a2a1a", fnafcollection: "#1a1410", angrybirds: "#b8251e", angrybirdsspace: "#1b3a6b", angrybirdsstarwars: "#1a1f36", angrybirdsstarwars2: "#36182c", angrybirdsgo: "#c85a17", angrybirdscollection: "#8f1f1a", blackjack: "#1b6b3e", holdem: "#1a2f68", roulette: "#6b1a14", casinocollection: "#14361f", roblox: "#232527" };
  // Stick Fight has no separate logo (its cover carries the name). Horizon has no
  // pictures at all: a plain colour tile with its name.
  const NO_PICTURES = new Set(["horizon"]);
  // "fnafcollection" and "angrybirdscollection" are each collection's own art (a layout of their games); they have no logo, so the name is written on them.
  // Stardew Valley's banner is SteamGridDB asset 83341 (by Theoran), the game's own farm painting.
// The FNAF, Angry Birds, Bad Piggies and Roblox banners, covers, logos and icons are from SteamGridDB (tools/fnaf/art/CREDITS.txt, tools/angrybirds/art/CREDITS.txt, tools/roblox/art/CREDITS.txt).
  const NO_LOGO = new Set(["stickfight", "fnafcollection", "angrybirdscollection", "blackjack", "holdem", "roulette", "casinocollection"]);
  // A picture's address changes with its version here, so devices drop a stale copy: the FNAF art (v2, 2026-11-16)
  // was asked for before it existed, and phones kept Pages' "not found" answer (the launcher page) for a day.
  const ART_V = { casinocollection: 2, roblox: 2, fnaf1: 2, fnaf2: 2, fnaf3: 2, fnaf4: 2, fnaf4he: 2, fnafworld: 2, fnafsl: 2, fnafucn: 2, fnafcollection: 2, angrybirdscollection: 2, stardew: 3, terraria: 2, brotato: 2, minecraft: 3, balatro: 2 };
  const artUrl = (path, id) => (ART_V[id] ? `${path}?v=${ART_V[id]}` : path);
  const ART_LOGO = Object.fromEntries(Object.keys(ART_COLOUR).filter((id) => !NO_LOGO.has(id) && !NO_PICTURES.has(id)).map((id) => [id, artUrl(`/launcher/logos/${id}.webp`, id)]));
  const ART_ICON = Object.fromEntries(Object.keys(ART_COLOUR).filter((id) => !NO_PICTURES.has(id)).map((id) => [id, artUrl(`/launcher/logos/${id}-icon.webp`, id)]));
  // Banner (hero) and cover (capsule) pictures in /launcher/art: Steam's library
  // art for the Steam games, a view of Minecraft's title panorama. Steam's covers
  // carry the game's name already; the others get the logo on top.
  const ART_PICS = new Set(["minecraft", "casinocollection", "blackjack", "holdem", "roulette", "terraria", "gettingoverit", "btd6", "stickfight", "amongus", "gardendless", "stardew", "brotato", "balatro", "landlord", "badpiggies", "guitarhero", "domekeeper", "cookieclicker", "henrystickmin", "escapists2", "peak", "roblox",
    "fnaf1", "fnaf2", "fnaf3", "fnaf4", "fnaf4he", "fnafworld", "fnafsl", "fnafucn", "fnafcollection",
    "angrybirds", "angrybirdsspace", "angrybirdsstarwars", "angrybirdsstarwars2", "angrybirdsgo", "angrybirdscollection"]);
  // Gardendless's cover is PvZ2's own title art, which carries the name.
  const NAMED_COVERS = new Set(["terraria", "gettingoverit", "btd6", "stickfight", "gardendless", "stardew", "brotato", "balatro", "landlord", "badpiggies", "guitarhero", "domekeeper", "cookieclicker", "henrystickmin", "escapists2", "peak", "roblox", "fnaf1", "fnaf2", "fnaf3", "fnaf4", "fnaf4he", "fnafworld", "fnafsl", "fnafucn", "angrybirds", "angrybirdsspace", "angrybirdsstarwars", "angrybirdsstarwars2", "angrybirdsgo"]);
  // Every picture is fetched once and kept in memory as a blob. The library
  // repaints often (presence, stats), and a repaint used to throw away <img>
  // elements while they were still downloading, so on a slow connection a
  // banner could start over again and again and never show. Now a repaint gets
  // the finished picture at once (no refetch, no blank frame). An answer that
  // isn't a picture (Pages answers a missing file with the launcher page) or a
  // failed download is tried again a little later, and the tile shows its logo
  // or name meanwhile.
  const picLoads = new Map(); // src -> { state: "busy" | "ok" | "bad", url, wait: Promise<boolean> }
  function loadPic(src, priority) {
    let p = picLoads.get(src);
    if (!p) {
      p = { state: "busy", url: src };
      p.wait = fetch(src, priority ? { priority } : {})
        .then((r) => { if (!r.ok || !/^image\//.test(r.headers.get("content-type") || "")) throw new Error(`${src}: ${r.status}`); return r.blob(); })
        .then((blob) => { p.url = URL.createObjectURL(blob); p.state = "ok"; return true; },
          () => { p.state = "bad"; setTimeout(() => picLoads.delete(src), 15_000); return false; });
      picLoads.set(src, p);
    }
    return p;
  }
  // Pictures decoded ahead (off the main thread), kept alive so the browser keeps them decoded:
  // the games either side of the picked one, so stopping on one never waits on a decode.
  const warmed = new Map();
  function warmPic(src) {
    if (!src || warmed.has(src)) { if (src) { const w = warmed.get(src); warmed.delete(src); warmed.set(src, w); } return; }
    const img = new Image();
    warmed.set(src, img);
    // (a Chromebook keeps fewer: a decoded banner is several MB of its memory)
    const keep = document.documentElement.classList.contains("lx-low") ? 6 : 12;
    while (warmed.size > keep) warmed.delete(warmed.keys().next().value);
    loadPic(src).wait.then((good) => { if (!good || warmed.get(src) !== img) return; img.decoding = "async"; img.src = picLoads.get(src)?.url || src; img.decode().catch(() => {}); });
  }
  // Covers have a fixed aspect ratio. Start fetching about a screen ahead,
  // while the hero and navigation icons still load immediately.
  const pendingCovers = new Map();
  const coverObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting && target.isConnected) continue;
      coverObserver.unobserve(target);
      const start = pendingCovers.get(target);
      pendingCovers.delete(target);
      if (target.isConnected) start?.();
    }
  }, { rootMargin: "1000px 0px" }) : null;
  function watchCovers() {
    for (const img of pendingCovers.keys()) {
      if (!img.isConnected) {
        coverObserver.unobserve(img);
        pendingCovers.delete(img);
      } else coverObserver.observe(img);
    }
  }
  /** An <img> for `src` that shows once the picture is in; `onFail` runs instead if it can't load. */
  function artImg(sel, src, attrs, onFail) {
    const p = picLoads.get(src);
    const fail = (img) => { if (img.isConnected) onFail?.(img); };
    if (p?.state === "ok") {
      const img = h(sel + ".in", { alt: "", ...attrs, src: p.url, decoding: "sync", draggable: false });
      img.addEventListener("error", () => fail(img), { once: true });
      return img;
    }
    const img = h(sel, { ...attrs, alt: attrs?.alt ?? "", draggable: false });
    const start = () => {
      const request = loadPic(src, attrs?.fetchPriority);
      request.wait.then((good) => {
        if (!good) return fail(img);
        img.addEventListener("load", () => img.classList.add("in"), { once: true });
        img.addEventListener("error", () => fail(img), { once: true });
        img.decoding = "async";
        img.src = request.url;
      });
    };
    if (attrs?.loading === "lazy" && coverObserver && !p) pendingCovers.set(img, start);
    else start();
    return img;
  }
  const pic = (src, attrs, onFail) => artImg("img.lx-art-pic", src, attrs, onFail);
  // A game's logo over its banner on profiles (its app icon when it has no logo).
  const gameLogo = (game) => {
    const src = ART_LOGO[game.art] || ART_ICON[game.art];
    return src ? artImg("img.lx-pgame-logo", src, { alt: game.name }, (img) => img.remove()) : null;
  };
  function artFor(game, kind, showName = true) {
    const box = h("div.lx-art.lx-art-" + kind);
    const art = game.art || "";
    const letter = () => h("span.lx-art-letter", { text: game.name[0] });
    if (kind === "icon" && ART_ICON[art]) {
      box.classList.add("lx-art-has-icon");
      box.append(artImg("img.lx-art-ic", ART_ICON[art], {}, (img) => { box.classList.remove("lx-art-has-icon"); box.style.background = ART_COLOUR[art]; img.replaceWith(letter()); }));
      return box;
    }
    box.style.background = ART_COLOUR[art] || (/^#[0-9a-f]{6}$/i.test(art) ? art : `hsl(${[...game.name].reduce((x, c) => (x * 31 + c.charCodeAt(0)) % 360, 7)} 35% 32%)`);
    const src = !ART_PICS.has(art) ? null : kind === "hero" || kind === "banner" ? artUrl(`/launcher/art/${art}-hero.webp`, art) : kind === "capsule" ? artUrl(`/launcher/art/${art}-capsule.webp`, art) : null;
    // A logo (or, without one, the name) over a plain tile; also what a picture that won't load falls back to.
    const name = () => ART_LOGO[art] ? artImg("img.lx-art-logo", ART_LOGO[art], { alt: game.name }, (img) => img.replaceWith(h("div.lx-art-title", { text: game.name }))) : h("div.lx-art-title", { text: game.name });
    const bare = kind === "banner" || (kind === "capsule" && src && NAMED_COVERS.has(art));
    if (src) {
      box.classList.add("lx-art-has-pic");
      box.append(pic(src, kind === "hero" ? { fetchPriority: "high" } : kind === "capsule" ? { loading: "lazy" } : {}, (img) => {
        box.classList.remove("lx-art-has-pic");
        img.remove();
        if (bare && kind !== "banner") box.append(name());
      }));
    }
    if (kind === "icon") box.append(letter());
    else if (!bare && showName) box.append(name());
    return box;
  }

  // ---- installed games: each game page keeps its install in this browser's Cache Storage ----
  // game id -> false (not installed) or the installed build (builds.js); games
  // without a check always show Play. The last answer is remembered so the
  // button doesn't flip while a slow check runs.
  const INSTALLED_KEY = "lx-installed";
  const BUILDS = globalThis.McWebBuilds;
  // Each game's file type (the tutorial lists them); these are also the games
  // whose install is checked, so a new game goes here.
  const GAME_FILE = { minecraft: ".mcweb", terraria: ".tgame", gardendless: ".exe", gettingoverit: ".goigame", amongus: ".augame", stickfight: ".sfgame", btd6: ".btd6game", stardew: ".svgame", brotato: ".btgame", balatro: ".balatrogame", landlord: ".lbalgame", badpiggies: ".bpgame", guitarhero: ".ghgame", domekeeper: ".dkgame", cookieclicker: ".ccgame", henrystickmin: ".hsgame", escapists2: ".e2game", peak: ".peakgame", horizon: ".hzgame", fnaf1: ".fnafgame", fnaf2: ".fnafgame", fnaf3: ".fnafgame", fnaf4: ".fnafgame", fnaf4he: ".fnafgame", fnafworld: ".fnafgame", fnafsl: ".fnafgame", fnafucn: ".fnafgame", angrybirds: ".abgame", angrybirdsspace: ".abgame", angrybirdsstarwars: ".abgame", angrybirdsstarwars2: ".abgame", angrybirdsgo: ".abgame" };
  const installed = new Map((() => { try { return Object.entries(JSON.parse(localStorage.getItem(INSTALLED_KEY)) || {}); } catch { return []; } })());
  const updateNeeded = (game) => !!game.path && !!BUILDS?.needsUpdate(game, installed.get(game.id));
  // An optional new game file (patch note "optional"): offered in blue, PLAY stays.
  const updateOffered = (game) => !!game.path && !!BUILDS?.updateAvailable?.(game, installed.get(game.id));
  /** True when every game here that needs a game file is known not to be loaded in this browser. */
  function noGamesLoaded() {
    const games = (core.boot?.games || []).filter((g) => g.path && GAME_FILE[g.id]);
    return games.length > 0 && games.every((g) => installed.get(g.id) === false);
  }
  // One cache directory listing replaces a browser round trip per absent game.
  const cacheDirectory = async () => {
    try { return new Set(await caches.keys()); } catch { return null; }
  };
  function installedBuild(id, names) {
    const metadata = id === "minecraft" ? "mcweb-dev-build-v1" : id + "-meta";
    if (names && !names.has(metadata)) return false;
    return BUILDS?.installed(id);
  }
  let installScan = 0;
  async function checkInstalls() {
    if (!globalThis.caches || !BUILDS) return;
    const none = screen === "app" && noGamesLoaded();
    const scan = ++installScan;
    const names = await cacheDirectory();
    let changed = false;
    await Promise.all(Object.keys(GAME_FILE).map(async (id) => {
      const have = await installedBuild(id, names);
      if (scan !== installScan) return;
      if (have !== undefined && installed.get(id) !== have) { installed.set(id, have); changed = true; }
    }));
    if (!changed || scan !== installScan) return;
    try { localStorage.setItem(INSTALLED_KEY, JSON.stringify(Object.fromEntries(installed))); } catch {}
    if (screen === "app" && noGamesLoaded() !== none && !document.activeElement?.matches?.("input, textarea, [contenteditable]")) return void render(); // the tabs move
    if (screen === "app" && route().page === "library") quietRender(true);
  }
  checkInstalls();
  addEventListener("pageshow", (e) => { if (e.persisted) { checkInstalls(); checkHosted(); } });
  // Games whose file the site hosts (functions/api/files/, with their makers' permission): Install and
  // Update open the game page with #install, which downloads it from the site straight away.
  const HOSTED_KEY = "lx-hosted";
  let hosted = new Set((() => { try { const v = JSON.parse(localStorage.getItem(HOSTED_KEY)); return Array.isArray(v) ? v : []; } catch { return []; } })());
  const installHref = (game) => game.path + (hosted.has(game.id) ? "#install" : "");
  // Each hosted file's size (the Install line says how big the download is) and how much of a
  // stopped download is already saved here (games/space.js keeps the pieces in "lx-downloads").
  const HOSTED_SIZE_KEY = "lx-hosted-size";
  let hostedSize = (() => { try { return JSON.parse(localStorage.getItem(HOSTED_SIZE_KEY)) || {}; } catch { return {}; } })();
  let partial = {}; // id -> bytes already downloaded
  const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
  async function checkPartial() {
    try {
      // (don't make the store just to look in it)
      if (indexedDB.databases && !(await indexedDB.databases()).some((d) => d.name === "lx-downloads")) { partial = {}; return; }
      const all = await new Promise((ok, no) => {
        const r = indexedDB.open("lx-downloads", 1);
        r.onupgradeneeded = () => { const st = r.result.createObjectStore("parts", { keyPath: "k" }); st.createIndex("game", "game"); };
        r.onerror = () => no(r.error);
        r.onsuccess = () => { const db = r.result; const q = db.transaction("parts").objectStore("parts").getAll(); q.onsuccess = () => { ok(q.result || []); db.close(); }; q.onerror = () => { no(q.error); db.close(); }; };
      });
      const next = {};
      for (const p of all) if (Date.now() - p.at < 7 * 24 * 3600_000) next[p.game] = (next[p.game] || 0) + (p.blob?.size || 0);
      if (JSON.stringify(next) === JSON.stringify(partial)) return;
      partial = next;
      if (screen === "app" && route().page === "library") quietRender(true);
    } catch {}
  }
  // Throws away a stopped download's saved pieces (the Storage page's Delete).
  function clearPartial(id) {
    return new Promise((ok) => {
      const r = indexedDB.open("lx-downloads", 1);
      r.onupgradeneeded = () => { const st = r.result.createObjectStore("parts", { keyPath: "k" }); st.createIndex("game", "game"); };
      r.onerror = () => ok(false);
      r.onsuccess = () => {
        const db = r.result, t = db.transaction("parts", "readwrite"), st = t.objectStore("parts");
        const c = st.index("game").openKeyCursor(IDBKeyRange.only(id));
        c.onsuccess = () => { const k = c.result; if (k) { st.delete(k.primaryKey); k.continue(); } };
        t.oncomplete = () => { db.close(); ok(true); };
        t.onerror = t.onabort = () => { db.close(); ok(false); };
      };
    }).then((done) => checkPartial().then(() => done));
  }
  let hostedRequest = null, hostedCheckedAt = -Infinity;
  function checkHosted(force = false) {
    if (hostedRequest) return hostedRequest;
    if (!force && performance.now() - hostedCheckedAt < 5000) return Promise.resolve();
    hostedRequest = fetchHosted().finally(() => { hostedRequest = null; });
    return hostedRequest;
  }
  async function fetchHosted() {
    try {
      const res = await fetch("/api/files/index.json", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const games = (await res.json())?.games || {};
      hostedCheckedAt = performance.now();
      const ids = Object.keys(games).sort();
      const sizes = Object.fromEntries(ids.map((id) => [id, games[id]?.size || 0]));
      if (ids.join() === [...hosted].sort().join() && JSON.stringify(sizes) === JSON.stringify(hostedSize)) return;
      hosted = new Set(ids);
      hostedSize = sizes;
      try { localStorage.setItem(HOSTED_KEY, JSON.stringify(ids)); localStorage.setItem(HOSTED_SIZE_KEY, JSON.stringify(sizes)); } catch {}
      if (screen === "app" && route().page === "library") quietRender(true);
    } catch {}
  }
  checkPartial();
  // (the same words everywhere: the Classic line, and the console layouts' line under the name)
  const resumable = (id) => hosted.has(id) && !!partial[id];
  const pctOf = (id) => Math.min(99, Math.floor((partial[id] / hostedSize[id]) * 100));
  function installNote(g) {
    if (!hosted.has(g.id)) return null;
    if (partial[g.id] && hostedSize[g.id]) return `Download stopped at ${pctOf(g.id)}%`;
    return hostedSize[g.id] ? `${bytes(hostedSize[g.id])} download` : null;
  }

  // ---- installing, playing and game settings, all from here ----
  // A game's page is only the game now (launcher/loading.js): INSTALL and UPDATE run its
  // installer in the background (launcher/installs.js) while the player stays here, PLAY goes
  // straight into the game, and its settings, saves and worlds open in a panel here.
  const INST = globalThis.LauncherInstalls || null;
  /** The install running or queued for this game, if any (finished ones don't count). */
  const jobOf = (id) => { const j = INST?.state(id); return j && j.phase && j.phase !== "done" && j.phase !== "failed" ? j : null; };
  const jobLine = (j) => (j.phase === "queued" ? "Waiting its turn" : j.phase === "starting" ? (j.kind === "remove" ? "Removing…" : "Getting ready…")
    : `${j.phase === "download" ? "Downloading" : "Installing"}${j.pct != null ? ` ${Math.floor(j.pct)}%` : "…"}`);
  // Live progress on whatever shows it (buttons, rows, the console's PLAY), without a repaint.
  function paintJobs(id) {
    const j = jobOf(id);
    if (j) for (const el of document.querySelectorAll('[data-lx-job-fact="' + CSS.escape(id) + '"]')) el.textContent = jobLine(j);
    for (const el of document.querySelectorAll(`[data-lx-job="${CSS.escape(id)}"]`)) {
      el.style.setProperty("--p", `${j?.pct ?? 0}%`);
      if (el.classList.contains("cxg-working")) el.style.setProperty("--cxg-fill", String((j?.pct ?? 0) / 100));
      el.classList.toggle("known", j?.pct != null);
      const t = el.querySelector(".lx-job-text");
      if (t && j) t.textContent = jobLine(j);
      const s = el.querySelector(".lx-job-sub");
      if (s && j) s.textContent = j.text || "";
    }
  }
  let jobPhase = new Map();
  // Another tab in front when an install ends: the tab's title says so until it's looked at again.
  let tabNoteWas = null;
  function tabNote(text) {
    if (!document.hidden) return;
    if (tabNoteWas === null) tabNoteWas = document.title;
    document.title = `${text} · Launcher`;
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || tabNoteWas === null) return;
    document.title = tabNoteWas;
    tabNoteWas = null;
    S.badgeTitle?.();
  });
  INST?.on((id, st) => {
    const g = gameById(id);
    const was = jobPhase.get(id);
    jobPhase.set(id, st?.phase || null);
    // (a download that ended or stopped changes what's saved of it: RESUME, or nothing)
    if (st?.phase === "done" || st?.phase === "failed" || !st?.phase) setTimeout(checkPartial, 500);
    paintJobs(id);
    if (st?.phase === "done") {
      // (the button becomes PLAY once the install record is read back)
      checkInstalls().then(() => { if (screen === "app" && !document.activeElement?.matches?.("input, textarea, [contenteditable]")) render(); });
      if (st.kind !== "remove") { toast(`${g?.name || "The game"} is installed. Press PLAY!`); tabNote(`✓ ${g?.name || "Game"} installed`); }
      else toast(`${g?.name || "The game"} was removed from this browser. Your saves stay.`);
      setTimeout(() => INST.forget(id), 1500);
    } else if (st?.phase === "failed") {
      toast(`${g?.name || "The game"}: ${st.error || "the install stopped"}`, true);
      if (st.kind !== "remove") tabNote(`✕ ${g?.name || "Game"} install stopped`);
      setTimeout(() => INST.forget(id), 1500);
    }
    // (a new phase changes which buttons show: repaint now, the player just pressed one; progress alone was painted above)
    const active = (ph) => !!ph && ph !== "done" && ph !== "failed";
    if (screen === "app" && st?.phase !== "done" && active(was) !== active(st?.phase) && !document.activeElement?.matches?.("input, textarea, [contenteditable]")) render();
    else if (was !== (st?.phase || null) && screen === "app") quietRender(true);
  });
  addEventListener("lx-installs-changed", () => checkInstalls());

  /** Shows a running install: its words, a bar, and Cancel. */
  function jobBox(game, cls = "") {
    const j = jobOf(game.id);
    const box = h("div.lx-job" + cls, { "data-lx-job": game.id, style: `--p: ${j?.pct ?? 0}%` },
      h("div.lx-job-top", null, h("span.lx-job-text", { text: j ? jobLine(j) : "" }),
        j && j.kind !== "remove" ? btn("lx-job-x", S.icon("x", 15), () => { INST.cancel(game.id); toast(`Stopped installing ${game.name}.`); }, "Cancel") : null),
      h("div.lx-job-bar", null, h("span")),
      h("div.lx-job-sub", { text: j?.text || "" }));
    if (j?.pct != null) box.classList.add("known");
    return box;
  }

  /** INSTALL / UPDATE: from the site when it's hosted, else the player's own game file. */
  function startInstall(game, trigger) {
    if (!INST) { location.assign(installHref(game)); return; }
    if (jobOf(game.id)) return;
    // (the hosted list may not have loaded yet, e.g. a new account that signed in after the
    // page opened: look again before offering the game-file sheet)
    if (!hosted.has(game.id)) {
      if (startInstall.checking) return;
      startInstall.checking = true;
      checkHosted(true).finally(() => { startInstall.checking = false; if (hosted.has(game.id)) startInstall(game, trigger); else loadFileSheet(game, trigger); });
      return;
    }
    // (no "not much space left" check: the browser's free-space number is wrong too often,
    // the user 2026-11-27; an install that really runs out says so itself)
    INST.install(game);
    toast(partial[game.id] ? `Carrying on with ${game.name}'s download. You can keep using the launcher.` : `Installing ${game.name}. You can keep using the launcher.`);
  }
  /** PLAY: the game's loading screen opens from the button, and its page starts it by itself. */
  function playGame(game, from, ev) {
    ev?.preventDefault();
    if (game.fixing && !(core.boot.admin === "all" || core.boot.admin?.length)) { toast(`${game.name} is being fixed. ${game.fixNote || "It will be back soon."}`, true); return; }
    if (jobOf(game.id)) { toast(`${game.name} is still installing. It can be played when that's done.`, true); return; }
    if (INST?.busy()) {
      S.manage.confirm("Stop the install?", "Starting a game leaves the launcher, which stops the install that's running. It can be started again afterwards.", { ok: "Play anyway" })
        .then((ok) => { if (ok) { for (const j of INST.list()) INST.cancel(j.id); go(); } });
      return;
    }
    go();
    function go() {
      if (globalThis.LauncherLoading) globalThis.LauncherLoading.launch(game.id, game.path, from);
      else location.assign(game.path);
    }
  }

  // ---- the "load your game file" sheet: where to get it, a drop zone, a file picker ----
  // Every game file is in the Downloads folder on Google Drive (the user, 2026-11-26: no build steps).
  // The collections and Minecraft's two versions have a folder of their own there.
  const DRIVE_FOLDER = {};
  for (const id of ["fnaf1", "fnaf2", "fnaf3", "fnaf4", "fnaf4he", "fnafworld", "fnafsl", "fnafucn"]) DRIVE_FOLDER[id] = "FNAF Collection";
  for (const id of ["angrybirds", "angrybirdsspace", "angrybirdsstarwars", "angrybirdsstarwars2", "angrybirdsgo", "badpiggies"]) DRIVE_FOLDER[id] = "Angry Birds Collection";
  DRIVE_FOLDER.minecraft = DRIVE_FOLDER.horizon = "Minecraft";
  const driveWhere = (game) => (DRIVE_FOLDER[game.id] ? `the Downloads folder on Google Drive, in "${DRIVE_FOLDER[game.id]}"` : "the Downloads folder on Google Drive");
  function howtoSteps(game) {
    const ext = GAME_FILE[game.id] || "";
    return [
      `Download ${game.name}'s game file from ${driveWhere(game)}${ext ? ` (it ends in ${ext})` : ""}.`,
      "Drop it here or choose it below.",
    ];
  }
  function loadFileSheet(game, trigger) {
    const ext = GAME_FILE[game.id] || "";
    const input = h("input", { type: "file", accept: ext, hidden: true });
    const err = h("div.ls-form-err");
    // (the Downloads link from Admin > Site: a button straight to the Drive folder)
    const drive = core.boot?.site?.downloads;
    const steps = h("div", null, h("ol.lx-howto", null, ...howtoSteps(game).map((t) => h("li", { text: t }))),
      drive ? h("a.ls-btn.small.lx-drive-btn", { href: drive, target: "_blank", rel: "noopener noreferrer" }, S.icon("download", 16),
        DRIVE_FOLDER[game.id] ? `Open Google Drive (then "${DRIVE_FOLDER[game.id]}")` : "Open Google Drive") : null);
    let close = () => {};
    const take = (file) => {
      if (!file) return;
      if (ext && !file.name.toLowerCase().endsWith(ext)) { err.textContent = `That isn't ${game.name}'s game file. It ends in ${ext}.`; return; }
      close();
      INST.load(game, file);
      toast(`Installing ${game.name} from ${file.name}. You can keep using the launcher.`);
    };
    input.addEventListener("change", () => take(input.files?.[0]));
    const drop = h("button.lx-drop", { type: "button", onclick: () => input.click() },
      h("span.lx-drop-ic", null, S.icon("download", 26)),
      h("b", { text: "Drop the game file here" }),
      h("span.ls-sub", { text: ext ? `or click to choose it (${ext})` : "or click to choose it" }));
    for (const type of ["dragenter", "dragover"]) drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add("on"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("on"));
    drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("on"); take([...(e.dataTransfer?.files || [])][0]); });
    const body = h("div.ls-form.lx-load-sheet", null,
      hosted.has(game.id) ? h("div.lx-load-hosted", null, h("div", null, h("b", { text: "No file needed" }), h("div.ls-sub", { text: `${game.name} can download straight from this site.` })),
        btn("ls-btn.green", [S.icon("download", 16), "Install from the site"], () => { close(); INST.install(game); toast(`Installing ${game.name}. You can keep using the launcher.`); })) : null,
      drop, input, err,
      h("details.lx-howto-fold", { open: !hosted.has(game.id) }, h("summary", { text: "How do I get the game file?" }), steps,
        h("p.ls-sub", { text: "It's installed in this browser, and your saves stay here. Once it's installed you can delete the downloaded file." })));
    ({ close } = S.manage.modal(`Install ${game.name}`, body, {
      onClose: () => trigger?.focus({ preventScroll: true }),
    }));
    if (trigger) drop.focus();
  }

  // ---- a game's settings, saves and worlds: its page's own controls, in a panel here ----
  // Balatro's Mods window (launcher/balatro-mods.js, loaded when first asked for).
  // (YARG's Songs button is the same thing: launcher/yarg-songs.js)
  const EXTRAS = {
    balatro: { label: "Mods", icon: "puzzle", file: "/launcher/balatro-mods.js", about: "Add mods or turn them off" },
    guitarhero: { label: "Songs", icon: "puzzle", file: "/launcher/yarg-songs.js", about: "Add songs before you play" },
  };
  const extraOf = (game) => (game?.path && EXTRAS[game.id]) || null;
  function openMods(trigger, id = "balatro") {
    const extra = EXTRAS[id];
    import(extra.file).then((m) => m.open({ h, btn, S, core, trigger }))
      .catch(() => toast(`Couldn't open ${extra.label}. Check your connection and try again.`, true));
  }
  function optionsSheet(game, trigger) {
    const frame = h("iframe.lx-opt-frame", { title: `${game.name} settings`, src: `${game.path}?options=1` });
    const wait = h("div.lx-opt-wait", null, skel(".lx-skel-card"), skel(".lx-skel-card"));
    const onSize = (e) => {
      if (e.origin !== location.origin || e.data?.t !== "lx-options-size" || e.source !== frame.contentWindow) return;
      frame.style.height = `${Math.max(120, Math.min(4000, e.data.h + 4))}px`;
      wait.remove();
      frame.classList.add("on");
    };
    addEventListener("message", onSize);
    const body = h("div.lx-opt", null, wait, frame);
    const dialog = S.manage.modal(`${game.name}: settings & saves`, body, {
      wide: true,
      onClose: () => { removeEventListener("message", onSize); checkInstalls(); trigger?.focus({ preventScroll: true }); },
    });
    if (trigger) dialog.card.querySelector(".ls-x").focus();
  }

  // ---- notes from a game page: why a game couldn't start, or an old link to its install ----
  function gamePageNotes() {
    let note = null, ask = null;
    try { note = JSON.parse(sessionStorage.getItem("lx-game-note") || "null"); sessionStorage.removeItem("lx-game-note"); } catch {}
    try { ask = JSON.parse(sessionStorage.getItem("lx-game-ask") || "null"); sessionStorage.removeItem("lx-game-ask"); } catch {}
    if (note?.text && Date.now() - note.at < 60_000) setTimeout(() => toast(note.text, true), 400);
    if (ask && Date.now() - ask.at < 60_000) {
      const g = gameById(ask.id);
      if (g?.path) setTimeout(() => { if (ask.what === "install") startInstall(g); else optionsSheet(g); }, 500);
    }
  }

  // http(s) addresses in the banner become links (new tab); a full stop or bracket right after one stays text.
  const linkText = (text) => {
    const out = [];
    let at = 0;
    for (const m of String(text).matchAll(/https?:\/\/[^\s<>"']+/gi)) {
      const url = m[0].replace(/[.,;:!?)\]}]+$/, "");
      if (m.index > at) out.push(String(text).slice(at, m.index));
      out.push(h("a.lx-banner-link", { href: url, target: "_blank", rel: "noopener noreferrer", text: url }));
      at = m.index + url.length;
    }
    if (at < String(text).length) out.push(String(text).slice(at));
    return out;
  };
  const bannerEl = (text) => h("div.lx-banner", { role: "status" }, h("span.lx-banner-ic", null, S.icon("megaphone", 16)), h("span.lx-banner-text", null, ...linkText(text)));

  // ---- signed-out screens (no banner here: it's for signed-in players) ----
  function authShell(title, sub, form, foot, icon) {
    const card = h("div.lx-auth-card", null,
      h("div.lx-brand.big", null, h("span.lx-logo", null, S.logo(36)), h("span", { text: "LAUNCHER" })),
      icon ? h("div.lx-auth-ic" + (icon === "ban" ? ".bad" : ""), null, S.icon(icon, 26)) : null,
      FT?.signedOutInvite(),
      h("h1", { text: title }), sub ? h("p.ls-sub", { text: sub }) : null, form, foot);
    // (just the card: the slogan and feature list beside it were dropped, the user 2026-11-27: "way less corny")
    return h("div.lx-auth", null, card);
  }
  function signinView() {
    const name = h("input.ls-input", { autocomplete: "username", spellcheck: false, autocapitalize: "off" });
    const pw = h("input.ls-input", { type: "password", autocomplete: "current-password", maxLength: 200 });
    const err = h("div.ls-form-err", { role: "alert" });
    const submit = btn("ls-btn.lx-big", "Sign in", () => attempt(err, async () => {
      if (!name.value.trim() || !pw.value) throw new Error("Enter your username and password.");
      await busy(submit, async () => {
        await core.api("login", { name: name.value.trim(), password: pw.value });
        await start(true);
      });
    }));
    const form = h("form.ls-form.lx-auth-form", { onsubmit: (e) => e.preventDefault(), onkeydown: (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submit.click(); } } },
      field("Username", name), pwField("Password", pw), err, submit);
    setTimeout(() => name.focus(), 0);
    return authShell("Sign in", null, form, h("div.lx-auth-foot", null,
      btn("ls-link", "Forgot your password?", () => { screen = "recover"; render(); }),
      btn("ls-link", "Use a backup code", () => { screen = "backup"; render(); }),
      btn("ls-link", "Create an account", () => { screen = "signup"; render(); })));
  }
  function signupView() {
    const name = h("input.ls-input", { autocomplete: "username", maxLength: 16, spellcheck: false, autocapitalize: "off" });
    const pw = h("input.ls-input", { type: "password", autocomplete: "new-password", maxLength: 200 });
    const pw2 = h("input.ls-input", { type: "password", autocomplete: "new-password", maxLength: 200 });
    // The box takes the secret phrase or a one-time invite code (only a code while the phrase is off).
    const codeOnly = site.signupOpen && !site.phraseOpen;
    const phrase = h("input.ls-input", codeOnly ? { autocomplete: "off", maxLength: 100, spellcheck: false, autocapitalize: "characters" } : { type: "password", autocomplete: "off", maxLength: 100 });
    // Whether the name is free, checked as it's typed (a short pause after the last key).
    const nameHint = "3-16 letters, numbers or _. Also your in-game name. Can't be changed later.";
    const nameNote = h("span.ls-sub", { text: nameHint });
    let nameTimer = 0, nameAsk = 0;
    const showName = (t, cls) => { nameNote.textContent = t; nameNote.classList.toggle("lx-name-free", cls === "free"); nameNote.classList.toggle("lx-name-taken", cls === "taken"); };
    name.addEventListener("input", () => {
      clearTimeout(nameTimer);
      const n = name.value.trim(), ask = ++nameAsk;
      if (!n) return showName(nameHint);
      if (!NAME_RE.test(n)) return showName(n.length < 3 ? "At least 3 characters." : n.length > 16 ? "16 characters at most." : "Only letters, numbers and _.", "taken");
      showName("Checking…");
      nameTimer = setTimeout(async () => {
        try {
          const r = await core.api("name_free", { name: n }, { quiet: true });
          if (ask === nameAsk) showName(r.free ? `"${n}" is free.` : `"${n}" is taken.`, r.free ? "free" : "taken");
        } catch { if (ask === nameAsk) showName(nameHint); }
      }, 300);
    });
    const codeHint = site.signupOpen ? "Ask someone who has access to the launcher." : "Find a sign-up code somehow.";
    const err = h("div.ls-form-err", { role: "alert" });
    const submit = btn("ls-btn.lx-big", "Create account", () => attempt(err, async () => {
      const n = name.value.trim();
      if (!NAME_RE.test(n)) throw new Error("Usernames are 3-16 letters, numbers or underscores.");
      if (pw.value.length < 6) throw new Error("Passwords need at least 6 characters.");
      if (pw.value !== pw2.value) throw new Error("The passwords don't match.");
      if (!phrase.value.trim()) throw new Error(codeOnly ? "Enter your invite code." : "Enter the secret phrase or your invite code.");
      if (!(await S.manage.confirm(`Create the account "${n}"?`, "This username is permanent and can never be changed. Make sure it isn't offensive.", { ok: "Create account" }))) return;
      await busy(submit, async () => {
        await core.api("register", { name: n, password: pw.value, phrase: phrase.value });
        await start(true);
        toast("Account created.");
      });
    }));
    const form = h("form.ls-form.lx-auth-form", { onsubmit: (e) => e.preventDefault(), onkeydown: (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submit.click(); } } },
      h("label.ls-field", null, h("span.ls-field-label", { text: "Username" }), name, nameNote),
      pwField("Password", pw, "At least 6 characters."), pwField("Password again", pw2),
      codeOnly ? field("Invite code", phrase, codeHint)
        : pwField("Secret phrase or invite code", phrase, codeHint), err, submit);
    setTimeout(() => name.focus(), 0);
    return authShell("Create an account", site.signupOpen ? null : "Sign-up is closed right now.", form,
      h("div.lx-auth-foot", null, btn("ls-link", "Back to sign in", () => { screen = "signin"; render(); })));
  }
  function recoverView() {
    const name = h("input.ls-input", { autocomplete: "username", spellcheck: false, autocapitalize: "off" });
    const code = h("input.ls-input", { autocomplete: "one-time-code", maxLength: 40, spellcheck: false, placeholder: "XXXX-XXXX-XXXX-XXXX-XXXX" });
    const pw = h("input.ls-input", { type: "password", autocomplete: "new-password", maxLength: 200 });
    const pw2 = h("input.ls-input", { type: "password", autocomplete: "new-password", maxLength: 200 });
    const err = h("div.ls-form-err", { role: "alert" });
    const submit = btn("ls-btn.lx-big", "Set new password", () => attempt(err, async () => {
      if (pw.value !== pw2.value) throw new Error("The passwords don't match.");
      await busy(submit, async () => {
        await core.api("recover", { name: name.value.trim(), token: code.value, password: pw.value });
        await start(true);
        toast("Password changed. You're signed in, and every other device was signed out.");
      });
    }));
    const form = h("form.ls-form.lx-auth-form", { onsubmit: (e) => e.preventDefault(), onkeydown: (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submit.click(); } } },
      field("Username", name), field("Recovery code", code, "An admin gives you this code. It works once and expires after 30 minutes."),
      pwField("New password", pw), pwField("New password again", pw2), err, submit);
    setTimeout(() => name.focus(), 0);
    return authShell("Reset your password", "Ask an admin for a recovery code.", form,
      h("div.lx-auth-foot", null, btn("ls-link", "Back to sign in", () => { screen = "signin"; render(); })), "lock");
  }
  function suspendedView() {
    return authShell("Account suspended", suspended?.error || "This account is suspended.", h("div.ls-form", null,
      btn("ls-btn.grey.lx-big", "Sign out", async () => { await core.logout(); })), null, "ban");
  }

  // ---- signed-in shell ----
  // What the top bar's account button shows: updateBadges() repaints it when this changes.
  const userKey = (me) => [core.shownStatus(), core.myStatus(), me.avatar].join("|");
  function topbar() {
    const r = route();
    const bar = h("header.lx-top");
    const nav = h("nav.lx-nav");
    // (each tab has an icon: a phone shows the tabs as a bar along the bottom, icon over word)
    const TAB_ICONS = { tutorial: "play", library: "library", social: "chat", feedback: "megaphone", settings: "settings", admin: "shield", streaming: "play" };
    // (Library and Social are the two words; on a computer the rest are round icons at the right,
    // like the console layouts' top bar: .lx-nav-tool. A phone's bottom bar shows them all alike.)
    const tab = (id, label, badge, tool) => nav.append(h("a.lx-nav-item" + (tool ? ".lx-nav-tool" : "") + (r.page === id ? ".on" : ""), { href: `#/${id}`, "aria-current": r.page === id ? "page" : null, title: tool ? label : null },
      h("span.lx-nav-ic", null, S.icon(TAB_ICONS[id], 20)), h("span.lx-nav-label", { text: label }), badge ? h("span.ls-pill.inline", { text: String(badge) }) : null));
    tab("library", "Library");
    tab("social", "Social", core.unreadTotal());
    // (Streaming, Storage, Downloads and Backups are apps: in the library's left list, under Home)
    tab("tutorial", "Tutorial", 0, true);
    tab("feedback", "Feedback", core.boot.feedbackUnread || 0, true);
    tab("settings", "Settings", 0, true);
    const admin = core.boot.admin;
    if (admin === "all" || admin?.length) tab("admin", "Admin", 0, true);
    // A phone's bottom bar has room for five: past that, the fourth tab on go under MORE (a sheet over the bar).
    const tabs = [...nav.children];
    if (tabs.length > 5) {
      const extra = tabs.slice(4);
      for (const t of extra) t.classList.add("lx-nav-extra");
      const on = extra.some((t) => t.classList.contains("on"));
      nav.append(h("button.lx-nav-item.lx-nav-more" + (on ? ".on" : ""), { type: "button", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": "More pages",
        onclick: (e) => { e.stopPropagation(); moreMenu(e.currentTarget, extra); } }, h("span.lx-nav-ic", null, S.icon("more", 20)), h("span.lx-nav-label", { text: "More" })));
    }
    const me = core.data?.me || core.boot.me;
    // A second click on the open menu closes it (the click outside it already did, see userMenu).
    const openMenu = (e) => {
      e.stopPropagation();
      const anchor = e.currentTarget;
      const shut = Number(anchor.dataset.shut || 0);
      delete anchor.dataset.shut;
      if (e.type === "click" && Date.now() - shut < 800) return;
      userMenu(anchor, e.type === "keydown");
    };
    const user = h("div.lx-user", { onclick: openMenu, onkeydown: (e) => { if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") { e.preventDefault(); openMenu(e); } },
      tabIndex: 0, role: "button", "aria-haspopup": "menu", "aria-label": "Account menu", "data-k": userKey(me) },
      avatar(me, 32, core.shownStatus()), h("div.lx-user-text", null, h("div.ls-name", null, S.shownEl(me.name), ...S.nametags(me.name, { max: 6 })), h("div.ls-sub", { text: STATUS_LABEL[core.myStatus()] || "" })), h("span.ls-sub.lx-caret", null, S.icon("chevronDown", 16)));
    // Keyboard users can jump past the top bar straight to the page.
    const skip = h("button.lx-skip", { type: "button", onclick: () => { const m = document.querySelector(".lx-content"); m?.setAttribute("tabindex", "-1"); m?.focus(); } }, "Skip to content");
    bar.append(skip, h("a.lx-brand", { href: "#/library", "aria-label": "Launcher home" }, h("span.lx-logo", null, S.logo(26)), h("span", { text: "LAUNCHER" })), nav, h("span.ls-grow"), ...(S.extras ? [S.extras.bellButton()] : []), user);
    // On a phone the tabs scroll sideways: keep the open one in view.
    setTimeout(() => {
      const on = nav.querySelector(".on");
      if (on && on.offsetLeft + on.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = on.offsetLeft + on.offsetWidth - nav.clientWidth + 8;
    }, 0);
    return bar;
  }
  // A menu that closes fades and shrinks back toward where it came from (a quick
  // ease-in), then goes; without motion (or on a low-end machine) it just goes.
  function popOut(pop) {
    if (!pop?.isConnected) return;
    pop.classList.add("lx-pop-out");
    if (calm.matches || lowEnd || !pop.animate) return pop.remove();
    const up = pop.classList.contains("lx-more-pop");
    try {
      const a = pop.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateY(${up ? 6 : -4}px) scale(0.95)` }], { duration: 140, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" });
      a.onfinish = a.oncancel = () => pop.remove();
      setTimeout(() => pop.remove(), 400); // (a hidden tab plays nothing)
    } catch { pop.remove(); }
  }
  // MORE on a phone's bottom bar: the tabs that didn't fit, as a sheet over the bar's right end.
  function moreMenu(anchor, extra) {
    const was = document.querySelector(".ls-pop.lx-more-pop:not(.lx-pop-out)");
    if (was) return was.dispatchEvent(new Event("lx-close"));
    const menu = h("div.ls-menu.static", { role: "menu", "aria-label": "More pages" });
    const close = () => {
      popOut(pop);
      removeEventListener("pointerdown", away, true);
      anchor.setAttribute("aria-expanded", "false");
    };
    for (const t of extra) {
      const label = t.querySelector(".lx-nav-label")?.textContent || t.textContent;
      const ext = t.target === "_blank";
      menu.append(h("a.ls-menu-item" + (t.classList.contains("on") ? ".lx-cur" : ""), { href: t.getAttribute("href"), role: "menuitem", target: ext ? "_blank" : null, rel: ext ? "noopener noreferrer" : null, onclick: () => close() },
        t.querySelector(".lx-nav-ic")?.cloneNode(true), h("span.ls-grow", { text: label.charAt(0) + label.slice(1).toLowerCase() }), ext ? S.icon("external", 14) : null, t.querySelector(".ls-pill")?.cloneNode(true)));
    }
    document.querySelector(".ls-pop")?.remove();
    const pop = h("div.ls-pop.ls-theme.lx-user-pop.lx-more-pop", { onclick: (e) => e.stopPropagation(), onkeydown: (e) => { if (e.key === "Escape") { e.preventDefault(); close(); anchor.focus(); } } }, menu);
    pop.addEventListener("lx-close", close);
    document.body.append(pop);
    anchor.setAttribute("aria-expanded", "true");
    const rect = anchor.getBoundingClientRect();
    Object.assign(pop.style, { bottom: innerHeight - rect.top + 8 + "px", right: Math.max(8, innerWidth - rect.right) + "px" });
    const away = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
    setTimeout(() => addEventListener("pointerdown", away, true), 0);
  }
  function userMenu(anchor, byKey) {
    const menu = h("div.ls-menu.static", { role: "menu", "aria-label": "Account" });
    const close = (refocus) => {
      popOut(pop);
      removeEventListener("mousedown", away, true);
      anchor.setAttribute("aria-expanded", "false");
      if (refocus && anchor.isConnected) anchor.focus();
    };
    const item = (cls, kids, onclick, extra) => h("button.ls-menu-item" + cls, { type: "button", role: extra?.role || "menuitem", ...extra, onclick: () => { close(); onclick(); } }, ...kids);
    const current = core.myStatus();
    // The custom status first (social ui.js editNote sets, changes or clears it), then the four statuses.
    const note = core.noteOf(core.data?.me);
    if (core.data?.me) {
      menu.append(item(".lx-note-item", [S.icon("smile", 18), h("span.ls-grow.ls-ell", { text: note || "Set a custom status", title: note || undefined })], () => S.ui.editNote()), h("hr.lx-hr"));
    }
    for (const s of ["online", "away", "dnd", "invisible"]) {
      menu.append(item(s === current ? ".lx-cur" : "", [h("span.ls-dot.static.ls-" + s), h("span.ls-grow", { text: STATUS_LABEL[s] }), s === current ? h("span.lx-menu-check", null, S.icon("check", 16)) : null],
        () => core.setStatus(s), { role: "menuitemradio", "aria-checked": String(s === current) }));
    }
    menu.append(h("hr.lx-hr"),
      item("", [S.icon("user", 18), h("span", { text: "My profile" })], () => go(`#/profile/${encodeURIComponent(core.boot.me.name)}`)),
      item("", [S.icon("settings", 18), h("span", { text: "Settings" })], () => go("#/settings/account")),
      item("", [S.icon("activity", 18), h("span", { text: "Site status" })], () => go("#/status")),
      item(".danger", [S.icon("logout", 18), h("span", { text: "Sign out" })], () => core.logout()));
    document.querySelector(".ls-pop")?.remove();
    // Arrow keys move through the menu, Esc closes it and Tab leaves it.
    const pop = h("div.ls-pop.ls-theme.lx-user-pop", { onclick: (e) => e.stopPropagation(), onkeydown: (e) => {
      const items = [...menu.querySelectorAll("button")];
      const i = items.indexOf(document.activeElement);
      const down = e.key === "ArrowDown";
      if (down || e.key === "ArrowUp") { e.preventDefault(); items[i < 0 ? (down ? 0 : items.length - 1) : (i + (down ? 1 : -1) + items.length) % items.length].focus(); }
      else if (e.key === "Home" || e.key === "End") { e.preventDefault(); items[e.key === "Home" ? 0 : items.length - 1].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); close(true); }
      else if (e.key === "Tab") close();
    } }, menu);
    document.body.append(pop);
    anchor.setAttribute("aria-expanded", "true");
    const rect = anchor.getBoundingClientRect();
    // (a button on the left half of the screen, as on the Tiles top bar, opens it to the right)
    if (rect.left + rect.width / 2 < innerWidth / 2) { Object.assign(pop.style, { top: rect.bottom + 6 + "px", left: Math.max(8, rect.left) + "px", transformOrigin: "top left" }); }
    else Object.assign(pop.style, { top: rect.bottom + 6 + "px", right: Math.max(8, innerWidth - rect.right) + "px" });
    const away = (e) => {
      if (pop.contains(e.target)) return;
      close();
      if (anchor.contains(e.target)) anchor.dataset.shut = String(Date.now());
    };
    setTimeout(() => addEventListener("mousedown", away, true), 0);
    if (byKey) menu.querySelector("button")?.focus();
  }

  // ---- library data: play time, friends and achievements (stats.js) ----
  // Kept for a minute, so the library's repaints (it repaints on presence
  // changes) show what they have at once instead of placeholders.
  // A load that fails is tried again a few seconds later (longer each time it
  // fails again), and meanwhile the page says what went wrong (loadError)
  // instead of showing placeholders until the minute is up.
  const STATS_TTL_MS = 60_000;
  const cache = new Map(); // key -> { until, data, busy, error, fails }
  function cached(key, load) {
    const c = cache.get(key);
    if (c && (c.busy || Date.now() < c.until)) return c.data ?? null;
    const entry = { until: 0, data: c?.data ?? null, busy: true, error: c?.error ?? null, fails: c?.fails || 0 };
    cache.set(key, entry);
    load().then((data) => {
      Object.assign(entry, { data, error: null, fails: 0, until: Date.now() + STATS_TTL_MS });
    }, (e) => {
      const wait = Math.min(STATS_TTL_MS, 3000 * 2 ** entry.fails++);
      Object.assign(entry, { error: e?.message || "Something went wrong. Try again.", until: Date.now() + wait });
      setTimeout(() => { if (cache.get(key) === entry) repaintSoon(key); }, wait + 50);
    }).finally(() => {
      entry.busy = false;
      repaintSoon(key);
    });
    return entry.data;
  }
  /** Why `key`'s data couldn't be loaded, while there's none to show; else null. */
  const loadError = (key) => { const c = cache.get(key); return c && c.data == null ? c.error : null; };
  /** A "Try again" for loadError: loads `key` again now. */
  const retryLoad = (key) => () => { dropCache(key); render(); };
  const dropCache = (prefix) => { for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k); };
  let repaintTimer = null;
  // (a game's achievements or leaderboard on the console home: only its info area is drawn again)
  const repaintSoon = (key) => {
    if (key && /^(game|board):/.test(key) && screen === "app" && route().page === "library" && !route().rest?.length && consoleOn() && CON?.refresh?.()) return;
    clearTimeout(repaintTimer); repaintTimer = setTimeout(() => quietRender(true), 30);
  };

  // ---- quiet repaints: the library and profiles show fresh presence and stats ----
  // Presence comes every 15-45 s and a repaint rebuilds the whole page, so a
  // repaint is skipped when nothing it shows has changed (the minute is part of
  // that, so "5m ago" and play times still move on), waits while a hidden tab
  // is hidden, and holds off while someone types, has a menu open or points at
  // a card (a new card under the pointer would lift all over again), unless
  // the page still shows loading placeholders: those fill in at once.
  const presenceKey = () => {
    const d = core.data;
    const friends = (d?.friends || []).map((f) => [f.name, f.status, f.game, f.since, f.worldCode, f.playingWith, f.activity, f.idleSince, f.avatar, core.noteOf(f)].join("|")).join(";");
    const consoleHome = route().page === "library" && !route().rest?.length && consoleOn();
    return [consoleHome ? 0 : Math.floor(Date.now() / 60_000), core.shownStatus(), d?.me?.name, d?.me?.avatar, core.noteOf(d?.me), (d?.outgoing || []).map((r) => r.name).join(), friends].join("#");
  };
  let paintedKey = "";
  let quietTimer = null, hoverWaitSince = 0;
  let staleWhileHidden = false;
  function quietRender(changed) {
    clearTimeout(quietTimer);
    const page = route().page;
    // (every page drawn from cached() loads must be listed, or it stays on its placeholders)
    if (screen !== "app" || !["library", "profile", "collections"].includes(page)) return;
    if (!changed && presenceKey() === paintedKey) return;
    if (document.hidden) { staleWhileHidden = true; return; }
    const later = (ms) => { quietTimer = setTimeout(() => quietRender(true), ms); };
    if (document.activeElement?.matches?.("input, textarea, select, [contenteditable]") || document.querySelector(".ls-pop")) return later(2000);
    if (scrollingNow()) return later(800);
    // (the console home's opening animation plays out first: console.js)
    if (CON?.busy?.() && consoleOn()) return later(CON.busy() + 50);
    // (placeholders on show: fill them now even under a resting pointer. The Sequel page's
    // are its own, marked aria-busy; missing them left it waiting for the mouse to move)
    if (canHover.matches && !document.querySelector(".lx-content :is(.lx-skel, [aria-busy='true'], [data-loading])") && document.querySelector(".lx-content :is(a, button, summary):hover")
      && performance.now() - (hoverWaitSince ||= performance.now()) < 6000) return later(1200); // (a pointer resting for good can't hold new data back for long)
    hoverWaitSince = 0;
    render();
  }
  const canHover = matchMedia("(hover: hover)");
  addEventListener("visibilitychange", () => { if (!document.hidden && staleWhileHidden) { staleWhileHidden = false; quietRender(true); } });
  core.on("achievements", () => { dropCache("game:"); dropCache("feed"); dropCache("profile:"); });
  const playStats = () => cached("play", () => core.api("play_stats"));
  const gameStats = (id) => cached("game:" + id, () => core.api("game_stats", { game: id }));
  const feedData = () => cached("feed", () => core.api("feed"));
  const profileData = (name) => cached("profile:" + name.toLowerCase(), () => core.api("profile", { name }).catch((e) => ({ error: e.message, status: e.status })));
  // The opening page's own data goes out alongside boot, not after it: none of
  // it needs boot's answer (the library home's own profile is under the name
  // remembered from last time), so the page fills in one round trip sooner.
  const ME_KEY = "lx-me";
  function prefetch() {
    const { page, rest } = route();
    let id = /^[a-z0-9-]{2,32}$/.test(rest[0] || "") ? rest[0] : null;
    // (a group's address: the game picked there last time, if any)
    const grp = GROUPS.find((x) => x.id === id);
    if (grp) id = grp.members.includes(picks[grp.id]) ? picks[grp.id] : null;
    if (page === "library") {
      playStats();
      // (The Sequel's page: its own data, not the game page's)
      if (id === "horizon" && rest[1] === "sequel" && SQ) { if (rest[2] === "chronicle" && SQ.prefetchChronicle) SQ.prefetchChronicle(); else SQ.prefetch(); }
      else if (id && id !== "all" && rest[1] !== "sequel" && rest[1] !== "leaderboard") {
        gameStats(id);
        if (!rest[1]) core.api("patch_notes", { game: id }).then((data) => { if (!notesCache.has(id)) notesCache.set(id, { ...data, at: Date.now() }); }, () => {});
      } else if (document.documentElement.classList.contains("lx-cx")) {
        let me = null;
        try { me = localStorage.getItem(ME_KEY); } catch {}
        if (me) profileData(me);
      }
    } else if (page === "profile" && rest[0]) profileData(decodeURIComponent(rest[0]));
  }
  // A new sign-in (or another account in this tab) starts with nothing kept from before.
  function forgetData() {
    cache.clear();
    notesCache.clear();
    adminInfo = null;
  }

  const hours = (ms) => {
    const hrs = ms / 3_600_000;
    if (hrs >= 10) return `${Math.round(hrs).toLocaleString()} hrs`;
    if (hrs >= 0.1) return `${hrs.toFixed(1)} hrs`;
    return ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : "under a minute";
  };

  // ---- unlock countdowns: a coming-soon game with an unlock time goes live by itself then ----
  // Counted on the server's clock (boot.now), so a wrong device clock doesn't unlock early.
  let skewBoot = null, skew = 0, unlockCheck = 0;
  const serverNow = () => {
    if (core.boot && core.boot !== skewBoot) { skewBoot = core.boot; skew = core.boot.now ? core.boot.now - Date.now() : 0; }
    return Date.now() + skew;
  };
  const pad2 = (n) => String(n).padStart(2, "0");
  // "8:38:12" (or "2d 03:10:00"); short: "8h 38m" (or "2d 3h", "4m 12s").
  const untilText = (ms, short) => {
    const s = Math.max(0, Math.ceil(ms / 1000)), d = Math.floor(s / 86400), hr = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60, sec = s % 60;
    if (short) return d ? `${d}d ${hr}h` : hr ? `${hr}h ${m}m` : `${m}m ${sec}s`;
    return d ? `${d}d ${pad2(hr)}:${pad2(m)}:${pad2(sec)}` : `${hr}:${pad2(m)}:${pad2(sec)}`;
  };
  const countdown = (sel, game, short, prefix = "") => h(`${sel}.lx-countdown`, { "data-unlocks": game.unlocks, "data-short": short ? "1" : "", "data-prefix": prefix,
    text: prefix + untilText(game.unlocks - serverNow(), short), title: `Unlocks ${new Date(game.unlocks).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` });
  setInterval(() => {
    if (document.hidden || !core.boot) return;
    let due = false;
    for (const el of document.querySelectorAll(".lx-countdown")) {
      const left = Number(el.dataset.unlocks) - serverNow();
      if (left <= 0) due = true;
      const text = el.dataset.prefix + untilText(left, !!el.dataset.short);
      if (el.textContent !== text) el.textContent = text;
    }
    // Time's up: ask the server again (every few seconds until it agrees), then say which games opened.
    if (!due || Date.now() < unlockCheck) return;
    unlockCheck = Date.now() + 5000;
    const waiting = core.boot.games.filter((g) => g.unlocks && g.unlocks <= serverNow()).map((g) => g.id);
    core.reboot().then(() => {
      for (const id of waiting) { const g = gameById(id); if (g?.path) toast(`${g.name} is unlocked. Press PLAY!`); }
    });
  }, 1000);

  const skel = (cls = "") => h("div.lx-skel" + cls);
  // Placeholder people (a face and two lines), the shape of the friend and activity rows they stand in for.
  const personSkel = (n, cls = "") => Array.from({ length: n }, () => h("div.lx-skel-person" + cls, { "aria-hidden": "true" }, skel(".lx-skel-avc"),
    h("div.lx-skel-lines", null, skel(".lx-skel-ln"), skel(".lx-skel-ln.short")), cls === ".feed" ? skel(".lx-skel-sq") : null));
  // Boot refreshes replace the games array. Keep one index for each snapshot.
  const gameIndexes = new WeakMap();
  function gameById(id) {
    const games = core.boot?.games;
    if (!games) return;
    let index = gameIndexes.get(games);
    if (!index) {
      index = new Map(games.map((game) => [game.id, game]));
      gameIndexes.set(games, index);
    }
    return index.get(id);
  }
  const rise = (el, i = 0) => { el.classList.add("lx-rise"); el.style.setProperty("--i", i); return el; };
  // Settings, Admin and Feedback load their own parts: what arrives where its
  // placeholder stood fades up, a few rows at a time (lx-in). from: only the
  // children after it (rows a Load older added). Not for repaints after a save.
  // (The class comes off once it's played: a part put back by a later repaint
  // would play it again, and a fade some browser left stuck ends there too.)
  const arrive = (box, from = 0) => {
    const els = [...box.children].slice(from);
    els.forEach((el, i) => { el.classList.add("lx-in"); el.style.setProperty("--i", Math.min(i, 8)); });
    setTimeout(() => { for (const el of els) el.classList.remove("lx-in"); }, 700);
    liven();
    return box;
  };
  // A Chromebook or a small machine (the friends' 4 GB Chromebooks): the
  // effects that run all the time (the banner drift, PLAY's shine) stay off.
  const lowEnd = /\bCrOS\b/.test(navigator.userAgent) || (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4;
  document.documentElement.classList.toggle("lx-low", lowEnd);
  // The motion tokens of social.css (--ls-ease-out, --ls-spring), for the Web Animations here.
  const EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)", SPRING = "cubic-bezier(0.2, 0.9, 0.3, 1.18)";
  // ---- first-show touches: big numbers count up, bars fill, badges and tags pop ----
  // Each runs once per page opening, on what's shown the first time (also when
  // it comes in later, where a placeholder stood); a repaint of the same thing
  // doesn't play it again. Web Animations with "backwards" fill only, so if one
  // is cut short (the part is swapped, the tab hidden) it ends as drawn.
  let livened = new Set();
  const LIVEN = [
    ["count", ".lx-mini b, .lx-stat-n, .lx-pstat-n, .lx-pgame-hrs b, .lx-ach-count b, .lx-ring-text b, .lx-ach-tier b, .lx-gstat-value > b"],
    ["bar", ".lx-bar > span"],
    ["ring", ".lx-ring-track"],
    ["pop", ".lx-ach-cell, .lx-cap-tag"],
  ];
  function liven() {
    if (screen !== "app" || calm.matches || app.querySelector(".cxg")) return;
    const bottom = innerHeight + 40;
    const visible = [];
    for (const [kind, sel] of LIVEN) {
      app.querySelectorAll(sel).forEach((el, i) => {
        const key = `${kind}:${i}`;
        if (livened.has(key)) return;
        // (players' and usage bars are the Usage page's own; parts out of sight just show)
        if (kind === "bar" && el.closest(".lx-usage, .lx-players, .lx-player")) return;
        const r = el.getBoundingClientRect();
        if (!r.width && !r.height) return; // (hidden: wait till it shows)
        livened.add(key);
        if (r.top > bottom || r.bottom < 0) return;
        visible.push({ kind, el, right: kind === "count" && /right|end/.test(getComputedStyle(el).textAlign) });
      });
    }
    // Finish all geometry reads before changing text or starting animations.
    for (const { kind, el, right } of visible) {
      try {
        if (kind === "count") countUp(el, right);
        else if (kind === "bar") el.animate([{ transform: "scaleX(0)", transformOrigin: "0 50%" }, { transform: "scaleX(1)", transformOrigin: "0 50%" }], { duration: 800, delay: 120, easing: EASE_OUT, fill: "backwards" });
        else if (kind === "ring") el.animate([{ opacity: 0, transform: "rotate(-110deg) scale(0.86)" }, { opacity: 1, transform: "none" }], { duration: 700, easing: SPRING, fill: "backwards" });
        else {
          const n = [...el.parentElement.children].indexOf(el);
          el.animate([{ opacity: 0, transform: "scale(0.6)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: 140 + Math.min(n, 10) * 28, easing: SPRING, fill: "backwards" });
        }
      } catch {}
    }
  }
  // A number counts up from 0 to what it says (its first number only: "118" of
  // "118 hrs", "1,204" of "1,204 of 1,500"), padded with figure spaces so the
  // line keeps its width. Its own words are put back at the end, whatever happens.
  function countUp(el, right) {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walk.nextNode()) && !/\d/.test(node.data));
    if (!node) return;
    const text = node.data;
    const m = /(\d[\d,]*)(\.\d+)?/.exec(text);
    const goal = Number(m[1].replace(/,/g, "") + (m[2] || ""));
    if (!(goal >= 2)) return;
    const places = m[2] ? m[2].length - 1 : 0;
    const grouped = m[1].includes(",");
    const head = text.slice(0, m.index), tail = text.slice(m.index + m[0].length);
    const formatter = grouped && new Intl.NumberFormat("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
    const show = (v) => {
      const s = formatter ? formatter.format(v) : v.toFixed(places);
      return right ? s.padStart(m[0].length, " ") : s.padEnd(m[0].length, " ");
    };
    const t0 = performance.now(), ms = 750;
    const done = () => { if (node.data !== text) node.data = text; };
    const step = (now) => {
      if (!node.isConnected) return;
      const k = Math.min(1, (now - t0) / ms);
      if (k >= 1) return done();
      const next = head + show((1 - (1 - k) ** 3) * goal) + tail;
      if (node.data !== next) node.data = next;
      requestAnimationFrame(step);
    };
    node.data = head + show(0) + tail;
    requestAnimationFrame(step);
    setTimeout(done, ms + 600); // (a hidden tab draws no frames)
  }
  // ---- the hero and game banners drift very slowly (Ken Burns) ----
  // All in step with the page clock (startTime 0), so a repaint that swaps the
  // banner carries on where it was. Only while it's in sight and the tab shows;
  // never on a low-end machine. PLAY's shine (CSS) waits on the same thing.
  const DRIFT_SEL = ".lx-continue > .lx-art > .lx-art-pic, .lx-game .lx-hero > .lx-art > .lx-art-pic";
  const drifts = new Map(); // img -> Animation | null
  const inSight = new Set();
  const driftWatch = typeof IntersectionObserver === "function" ? new IntersectionObserver((list) => {
    for (const e of list) e.isIntersecting ? inSight.add(e.target) : inSight.delete(e.target);
    driftNow();
  }) : null;
  function driftNow() {
    const on = !document.hidden;
    for (const [img, a] of drifts) {
      const want = on && inSight.has(img) && img.isConnected;
      if (want && !a) {
        try {
          const n = img.animate([{ transform: "scale(1.03)" }, { transform: "scale(1.1) translate3d(-1.4%, -0.9%, 0)" }], { duration: 26000, iterations: Infinity, direction: "alternate", easing: "ease-in-out" });
          n.startTime = 0;
          drifts.set(img, n);
        } catch {}
      } else if (!want && a) { a.cancel(); drifts.set(img, null); }
    }
    document.documentElement.classList.toggle("lx-art-away", !on || ![...inSight].some((img) => img.isConnected));
  }
  function driftArt() {
    for (const [img, a] of drifts) if (!img.isConnected) { a?.cancel(); driftWatch?.unobserve(img); inSight.delete(img); drifts.delete(img); }
    if (lowEnd || calm.matches || !driftWatch) return;
    for (const img of app.querySelectorAll(DRIFT_SEL)) if (!drifts.has(img)) { drifts.set(img, null); driftWatch.observe(img); }
    driftNow();
  }
  document.addEventListener("visibilitychange", driftNow);
  // At the start of a list's paint, for box.replaceChildren(): its rows arrive
  // only when it held placeholders (the first paint), not on later repaints.
  const clearFor = (box) => {
    const first = !!box.querySelector(":scope > .lx-loading-rows, :scope > .lx-skel");
    box.replaceChildren();
    if (first) queueMicrotask(() => arrive(box));
  };
  // A list drawn again because the player picked something (a period, a filter):
  // its rows come up again and their bars fill from the left.
  const refill = (box) => {
    if (!box) return;
    arrive(box);
    if (calm.matches || lowEnd) return;
    box.querySelectorAll(".lx-bar > span").forEach((el, i) => {
      try { el.animate([{ transform: "scaleX(0)", transformOrigin: "0 50%" }, { transform: "scaleX(1)", transformOrigin: "0 50%" }], { duration: 600, delay: 80 + Math.min(i, 8) * 30, easing: EASE_OUT, fill: "backwards" }); } catch {}
    });
  };

  // ---- segmented buttons: the lit one glides over to the one picked ----
  // (the buttons are drawn again when one is picked, so the glide is a lit box
  // laid over them for a moment, from the old button's place to the new one's;
  // the new button lights up as it lands)
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(".ls-seg > .ls-seg-btn:not(.on)");
    if (!b || calm.matches || lowEnd || !app.contains(b)) return;
    const seg = b.parentElement, old = seg.querySelector(":scope > .ls-seg-btn.on");
    if (!old) return;
    const sr = seg.getBoundingClientRect(), from = old.getBoundingClientRect();
    requestAnimationFrame(() => {
      const box = seg.isConnected ? seg : [...app.querySelectorAll(".ls-seg")].find((x) => { const r = x.getBoundingClientRect(); return Math.abs(r.left - sr.left) < 2 && Math.abs(r.top - sr.top) < 2; });
      const on = box?.querySelector(":scope > .ls-seg-btn.on");
      if (!on || on === old) return;
      const to = on.getBoundingClientRect();
      if (!to.width || Math.abs(to.top - from.top) > 4) return; // (wrapped onto another line: it just lights)
      // (no overshoot: it eases straight into the new button's place and size, then the button
      // lights underneath while the box fades, so nothing jumps; width animates rather than
      // scaleX so the rounded corners and border never stretch)
      const glide = h("span.lx-seg-glide", { "aria-hidden": "true" });
      Object.assign(glide.style, { left: to.left + "px", top: to.top + "px", width: to.width + "px", height: to.height + "px" });
      document.body.append(glide);
      on.classList.add("lx-seg-to");
      let ended = false;
      const end = () => { if (ended) return; ended = true; glide.remove(); on.classList.remove("lx-seg-to"); };
      try {
        const a = glide.animate([{ transform: `translateX(${from.left - to.left}px)`, width: from.width + "px" }, { transform: "none", width: to.width + "px" }], { duration: 260, easing: EASE_OUT });
        a.onfinish = () => {
          on.classList.remove("lx-seg-to");
          const f = glide.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-out", fill: "forwards" });
          f.onfinish = f.oncancel = end;
        };
        a.oncancel = end;
        setTimeout(end, 800);
      } catch { end(); }
    });
  }, true);

  // ---- cards further down a page rise in as they're scrolled to (once per page opening) ----
  // Their own rise played out of sight, so each plays a rise of its own (a Web
  // Animation, so the card itself is untouched and repaints keep it) just before
  // it comes into view; a row of covers one after another. Cards are known by
  // their place on the page: one a repaint swaps in doesn't play again.
  let risePlayed = new Set();
  const riseSeen = new WeakSet(), riseKey = new WeakMap();
  const laterWatch = typeof IntersectionObserver === "function" ? new IntersectionObserver((list) => {
    let k = 0;
    for (const e of list) {
      if (!e.isIntersecting) continue;
      const el = e.target, key = riseKey.get(el);
      laterWatch.unobserve(el);
      if (!el.isConnected || risePlayed.has(key)) continue;
      risePlayed.add(key);
      // (flung well into view before this ran: it's already been seen, so it just stays)
      if (e.boundingClientRect.top < innerHeight - 80) continue;
      try { el.animate([{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 380, delay: Math.min(k++, 5) * 50, easing: EASE_OUT, fill: "backwards" }); } catch {}
    }
  }, { rootMargin: "0px 0px 40px 0px" }) : null;
  function riseLater(fresh) {
    if (fresh) risePlayed = new Set();
    if (!laterWatch || calm.matches || lowEnd) return;
    const fold = innerHeight;
    app.querySelectorAll(".lx-content .lx-rise").forEach((el, i) => {
      if (riseSeen.has(el)) return;
      riseSeen.add(el);
      if (risePlayed.has(i) || el.parentElement.closest(".lx-rise")) return;
      const r = el.getBoundingClientRect();
      if (!r.height) return;
      if (r.top <= fold) { risePlayed.add(i); return; }
      riseKey.set(el, i);
      laterWatch.observe(el);
    });
  }

  // ---- groups: several library games shown as ONE library entry ----
  // The library (side list, search, Recent, the home covers) shows a group's
  // games as one entry with a count under its name ("2 versions", "3 games");
  // its panel has a dropdown to pick which one to show, remembered in this
  // browser. With nothing picked yet the panel tells the games apart instead.
  // Everything else (the games' own pages, presence, friends, achievements,
  // profiles, admin, patch notes, the tutorial) stays per game.
  // A new collection is one more entry here:
  //   id       the panel's address (#/library/<id>); must not be a game's id
  //   title    the entry's name in the library
  //   unit     "versions" or "games": the count reads "<n> <unit>"
  //   members  game ids, in dropdown order (ones this player can't see are left out;
  //            with only one left, that game shows on its own as before)
  //   labels   game id -> its name in the dropdown
  //   about    game id -> what sets it apart (the panel with nothing picked)
//   best     game id -> what it's best for (optional; a "Best for" line)
//   points   game id -> a short list of what to know about it (optional)
  //   intro, note, disclaimer   optional lines for that panel
  const GROUPS = [{
    id: "minecraft-editions", title: "Minecraft", unit: "versions", members: ["minecraft", "horizon"],
    labels: { minecraft: "Java Edition", horizon: "Horizon Edition" },
    servers: ["minecraft", "horizon"], // (Java: the servers players host; Horizon: the Horizon Server)
    intro: "Minecraft is here in two versions. For single player, friends' worlds and servers players host, play Java Edition. To play The Sequel on the Horizon Server, play Horizon Edition. You can switch at any time.",
    about: {
      minecraft: "The full Java Edition (Minecraft 26.2): survival, creative, friends' worlds and servers players host.",
      horizon: "Minecraft 26.3 with The Sequel's mods built in, for the Horizon Server.",
    },
    // A line saying what each one is best for, and what to know about it.
    best: {
      minecraft: "Single player, friends' worlds and servers players host",
      horizon: "The Sequel on the Horizon Server",
    },
    points: {
      minecraft: [
        "Plays like normal Minecraft: it is the real Java game",
        "Loads faster than Horizon Edition",
        "Built-in extras: minimap, world map, waypoints and more",
        "Heavier while you play: on a Chromebook, lower the render distance and graphics",
      ],
      horizon: [
        "The Sequel's mods are built in: Quark, SecurityCraft, Sophisticated Backpacks, Applied Energistics 2, Jade, JEI and more",
        "Slower to load than Java Edition because of those mods. The first start after a new game file takes the longest",
        "Starts on low settings made for Chromebooks and slower laptops",
        "Newer and still in testing, so expect the odd bug",
      ],
    },
    note: "Each version keeps its own worlds and settings in this browser, separately for each account.",
    disclaimer: "NOT AN OFFICIAL MINECRAFT PRODUCT OR SERVICE. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.",
  }, {
    // (the user, 2026-11-15: each game separate with its own page, unified under one collection like Minecraft's versions)
    id: "fnaf-collection", title: "FNAF Collection", unit: "games", art: "fnafcollection", // (its own banner, cover and icon; each game keeps its own on its panel)
    countEach: true, // (the user: "Your games" counts every FNAF game, not the collection as one)
    members: ["fnaf1", "fnaf2", "fnaf3", "fnaf4", "fnaf4he", "fnafworld", "fnafsl", "fnafucn"],
    labels: {
      fnaf1: "FNAF 1", fnaf2: "FNAF 2", fnaf3: "FNAF 3", fnaf4: "FNAF 4", fnaf4he: "FNAF 4: Halloween Edition",
      fnafworld: "FNaF World", fnafsl: "Sister Location", fnafucn: "Ultimate Custom Night",
    },
    intro: "Every Five Nights at Freddy's game, from the first one to Ultimate Custom Night. Pick one to see its page.",
    about: {
      fnaf1: "Watch the cameras, save your power and survive five nights at Freddy's.",
      fnaf2: "No doors this time: just a mask, a flashlight and a music box that must keep playing.",
      fnaf3: "One animatronic, a failing horror attraction, and nowhere to hide.",
      fnaf4: "Alone in a bedroom at night. Listen closely before you use the flashlight.",
      fnaf4he: "FNAF 4's nightmares, dressed up for Halloween.",
      fnafworld: "Build a party of animatronics and set off on a full-blown RPG adventure.",
      fnafsl: "A new job underground at Circus Baby's, with a new task every night.",
      fnafucn: "Fifty animatronics, all at once if you dare. You set the difficulty.",
    },
    note: "Every game keeps its own progress in this browser, separately for each account.",
    disclaimer: "NOT AN OFFICIAL FIVE NIGHTS AT FREDDY'S PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH SCOTT CAWTHON.",
  }, {
    id: "angrybirds-collection", title: "Angry Birds Collection", unit: "games", art: "angrybirdscollection",
    countEach: true,
    members: ["angrybirds", "angrybirdsspace", "angrybirdsstarwars", "angrybirdsstarwars2", "angrybirdsgo", "badpiggies"],
    labels: {
      angrybirds: "Angry Birds", angrybirdsspace: "Space", angrybirdsstarwars: "Star Wars",
      angrybirdsstarwars2: "Star Wars II", angrybirdsgo: "Go!", badpiggies: "Bad Piggies",
    },
    intro: "Five classic Angry Birds games and Bad Piggies, where the pigs build their own machines. Pick one to see its page.",
    about: {
      angrybirds: "Fling furious birds at the pigs who stole their eggs, and bring the towers down.",
      angrybirdsspace: "Slingshot through space, where every planet's gravity bends your shot.",
      angrybirdsstarwars: "Lightsabers, blasters and the Force meet the slingshot.",
      angrybirdsstarwars2: "The prequels, slingshot style, and this time you can join the Pork Side.",
      angrybirdsgo: "Launch off the slingshot and race karts downhill across Piggy Island.",
      badpiggies: "Build contraptions and get the pig to the goal.",
    },
    note: "Every game keeps its own levels, stars and scores in this browser, separately for each account.",
    disclaimer: "NOT AN OFFICIAL ANGRY BIRDS PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH ROVIO ENTERTAINMENT.",
  }, {
    // (the user, 2026-12-03: one Casino Collection for the three free-chip games, like the other collections)
    id: "casino-collection", title: "Casino Collection", unit: "games", art: "casinocollection",
    countEach: true,
    members: ["blackjack", "holdem", "roulette"],
    labels: { blackjack: "Blackjack", holdem: "Texas Hold'em", roulette: "Roulette" },
    intro: "Three casino games played with free chips, at tables shared with other players. Your chips are the same in all three. Pick one to see its page.",
    about: {
      blackjack: "Beat the dealer to 21. Double, split and take insurance at a shared table.",
      holdem: "No-limit poker for 2 to 9 players, with blinds, side pots and a showdown.",
      roulette: "European roulette. Everyone bets on the same spin of the wheel.",
    },
    note: "Chips can't be bought, cashed out or sent to anyone. If you run low, you get 100 free chips every 15 minutes.",
  }];
  // The game picked in each group's dropdown, kept in this browser: { group id: game id }.
  const PICK_KEY = "lx-group-pick";
  const picks = (() => { try { const v = JSON.parse(localStorage.getItem(PICK_KEY)); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; } })();
  /** The group's games this player can see (the boot list already leaves out hidden ones), in the group's order. */
  const groupsByGame = new Map(GROUPS.flatMap((group) => group.members.map((id) => [id, group])));
  const groupGames = (grp) => grp.members.map(gameById).filter(Boolean);
  /** The group a game is listed under: only while at least two of its games are visible. */
  // A group with art of its own (the FNAF Collection) shows it, with the group's name, wherever the group is one entry.
  const groupArt = (g, grp) => (grp?.art ? { ...g, art: grp.art, name: grp.title } : g);
  // The tutorial's "what game files look like" cards: a group with its own art whose games share one file type
  // (the FNAF Collection: eight .fnafgame files) is one card with the group's icon and name, e.g. "FNAF Collection · 8 games".
  const tutFiles = (games) => {
    const seen = new Set();
    return games.flatMap((g) => {
      const grp = GROUPS.find((x) => x.art && x.members.includes(g.id));
      const mine = grp ? games.filter((x) => grp.members.includes(x.id)) : [];
      if (!grp || mine.length < 2 || mine.some((x) => GAME_FILE[x.id] !== GAME_FILE[g.id])) return [[g, g.name]];
      if (seen.has(grp.id)) return [];
      seen.add(grp.id);
      return [[groupArt(g, grp), `${grp.title} · ${mine.length} ${grp.unit}`]];
    });
  };
  const groupOf = (id) => { const grp = groupsByGame.get(id); return grp && groupGames(grp).length > 1 ? grp : null; };
  /** The game picked in the group's dropdown, or null (nothing picked yet, or it can't be seen any more). */
  const pickedIn = (grp) => (grp.members.includes(picks[grp.id]) && gameById(picks[grp.id])) || null;
  function setPick(grp, id) {
    if (id) picks[grp.id] = id; else delete picks[grp.id];
    try { localStorage.setItem(PICK_KEY, JSON.stringify(picks)); } catch {}
  }
  const groupCount = (grp) => `${groupGames(grp).length} ${grp.unit}`;
  // "version" / "game": the unit for one of them.
  const groupOne = (grp) => grp.unit.replace(/s$/, "");
  // Where the group's entry leads: the picked game's panel, else the panel that tells them apart.
  const groupHref = (grp) => `#/library/${pickedIn(grp)?.id || grp.id}`;
  // The games the entry stands for right now: the picked one, else all of them.
  const groupShown = (grp) => { const cur = pickedIn(grp); return cur ? [cur] : groupGames(grp); };
  /** Library entries for a list of games: [game, group | null], a group's games as one entry where the first of them stood. */
  function libEntries(games) {
    const out = [], seen = new Set();
    for (const g of FT ? FT.visible(games) : games) {
      const grp = groupOf(g.id);
      if (!grp) out.push([g, null]);
      else if (!seen.has(grp.id)) { seen.add(grp.id); out.push([pickedIn(grp) || groupGames(grp)[0], grp]); }
    }
    return out;
  }
  // (the library lists games A to Z by what the list shows: the group's title or the game's name)
  const entryTitle = ([g, grp]) => (grp ? grp.title : g.name) || "";
  const titleOrder = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  const byTitle = (list) => [...list].sort((a, b) => titleOrder.compare(entryTitle(a), entryTitle(b)));
  // How the library lists its games (the libSort pref, on the account): Classic's side list and the
  // consoles' library page. A to Z unless picked. Games with nothing to rank by follow, A to Z.
  const LIB_SORTS = [["az", "A to Z"], ["recent", "Recently played"], ["mine", "Most played by you"], ["site", "Most played by everyone"], ["week", "Popular this week"]];
  const libSortKey = () => (LIB_SORTS.some(([k]) => k === core.pref("libSort")) ? core.pref("libSort") : "az");
  const libSortLabel = (k = libSortKey()) => LIB_SORTS.find((x) => x[0] === k)[1];
  const setLibSort = (k) => core.setPrefs({ libSort: k }).then(() => render()).catch((e) => toast(e.message, true));
  /** Site-wide play time per game ({ id: { ms, week } }), or null while it loads. */
  const siteHours = () => cached("hours", () => core.api("game_hours"))?.games || null;
  /** `list` in the picked order; idsOf(item) is the item's game ids (a group: all of its games'). */
  function libSorted(list, idsOf, key = libSortKey()) {
    const az = byTitleOf(list);
    if (key === "az") return az;
    const mine = key === "recent" || key === "mine" ? new Map((playStats()?.games || []).map((s) => [s.game, s])) : null;
    const site = key === "site" || key === "week" ? siteHours() || {} : null;
    const score = (item) => idsOf(item).reduce((n, id) => key === "recent" ? Math.max(n, mine.get(id)?.last || 0)
      : key === "mine" ? n + (mine.get(id)?.ms || 0) : n + ((key === "week" ? site[id]?.week : site[id]?.ms) || 0), 0);
    const scored = az.map((item, i) => ({ item, i, s: score(item) }));
    return scored.sort((a, b) => (b.s - a.s) || (a.i - b.i)).map((x) => x.item);
  }
  // (byTitle for any list: [game, group] entries, or the consoles' entries, which carry a title)
  const byTitleOf = (list) => [...list].sort((a, b) => titleOrder.compare(
    Array.isArray(a) ? entryTitle(a) : a.title, Array.isArray(b) ? entryTitle(b) : b.title));
  /** The sort menu, opened from `anchor` (Classic's side list). */
  function libSortMenu(anchor) {
    const box = h("div.ls-menu.static", { role: "menu", "aria-label": "Sort games" });
    let pop = null;
    for (const [k, label] of LIB_SORTS) {
      const on = k === libSortKey();
      box.append(h("button.ls-menu-item" + (on ? ".on" : ""), { type: "button", role: "menuitemradio", "aria-checked": String(on), onclick: () => { pop?.remove(); if (!on) setLibSort(k); } },
        h("span.ls-grow", { text: label }), on ? S.icon("check", 15) : null));
    }
    pop = S.manage.popover(anchor, box);
    setTimeout(() => box.querySelector(".ls-menu-item.on, .ls-menu-item")?.focus({ preventScroll: true }), 0);
  }
  // The dropdown: the group's games by their labels, and the panel that tells them apart.
  // (a menu, not a <select>: each game shows whether its own server is up, a green
  // dot and "Server", grey while it is off; boot.site.servers, server/games.js)
  // (live: the same status calls as the game panels' server box, kept a minute; boot's
  // answer until the first one comes back)
  const STATUS_CALL = { horizon: "hz_status" };
  const serverOn = (id) => {
    const call = STATUS_CALL[id];
    const live = call ? cached(call, () => core.api(call, {}, { quiet: true })) : null;
    return live ? !!live.online : !!core.boot?.site?.servers?.[id];
  };
  // Java Edition's servers are the ones players host (Server Hosting). This counts the ones that
  // are on AND this account may join (hosted_list only ever answers with those), so it differs
  // from player to player. null until the answer is in.
  const javaServers = () => {
    const hosted = cached("java_servers", () => core.api("hosted_list", {}, { quiet: true }));
    return hosted ? (hosted.list || []).filter((s) => s.online).length : null;
  };
  const serversOnline = (n) => `${n} server${n === 1 ? "" : "s"} online`;
  const serverTag = (grp, g) => {
    if (!grp.servers?.includes(g.id)) return null;
    const count = g.id === "minecraft" ? javaServers() : null;
    const on = count != null ? count > 0 : serverOn(g.id);
    const text = count != null ? `${count} Server${count === 1 ? "" : "s"}` : "Server";
    const title = count != null ? `${serversOnline(count)} that you can join` : on ? "Its server is online" : "Its server is offline";
    return h("span.lx-srv" + (on ? ".on" : ""), { title, "aria-label": title }, h("span.lx-srv-dot"), h("span", { text }));
  };
  function groupPicker(grp, current) {
    const label = (g) => grp.labels?.[g.id] || g.name;
    const choose = (id) => { setPick(grp, id || null); go(`#/library/${id || grp.id}`); };
    const open = (e) => {
      if (Date.now() - Number(btn.dataset.shut || 0) < 300) return;
      const byKey = e.type === "keydown";
      const close = (refocus) => { popOut(pop); removeEventListener("mousedown", away, true); btn.setAttribute("aria-expanded", "false"); if (refocus && btn.isConnected) btn.focus(); };
      const item = (id, kids) => h("button.ls-menu-item" + (id === (current?.id || "") ? ".lx-cur" : ""), { type: "button", role: "menuitemradio", "aria-checked": String(id === (current?.id || "")),
        onclick: () => { close(); choose(id); } }, ...kids);
      const check = (id) => id === (current?.id || "") ? h("span.lx-menu-check", null, S.icon("check", 16)) : null;
      const menu = h("div.ls-menu.static", { role: "menu", "aria-label": `${grp.title} ${grp.unit}` },
        item("", [h("span.ls-grow", { text: `About the ${grp.unit}` }), check("")]),
        ...groupGames(grp).map((g) => item(g.id, [h("span.ls-grow", { text: label(g) }), serverTag(grp, g), check(g.id)])));
      document.querySelector(".ls-pop")?.remove();
      const pop = h("div.ls-pop.ls-theme.lx-user-pop.lx-group-pop", { onclick: (ev) => ev.stopPropagation(), onkeydown: (ev) => {
        const items = [...menu.querySelectorAll("button")];
        const i = items.indexOf(document.activeElement);
        const down = ev.key === "ArrowDown";
        if (down || ev.key === "ArrowUp") { ev.preventDefault(); items[i < 0 ? (down ? 0 : items.length - 1) : (i + (down ? 1 : -1) + items.length) % items.length].focus(); }
        else if (ev.key === "Escape") { ev.preventDefault(); close(true); }
        else if (ev.key === "Tab") close();
      } }, menu);
      document.body.append(pop);
      btn.setAttribute("aria-expanded", "true");
      const rect = btn.getBoundingClientRect();
      Object.assign(pop.style, { top: rect.bottom + 6 + "px", left: Math.max(8, Math.min(rect.left, innerWidth - pop.offsetWidth - 8)) + "px" });
      const away = (ev) => { if (pop.contains(ev.target)) return; close(); if (btn.contains(ev.target)) btn.dataset.shut = String(Date.now()); };
      setTimeout(() => addEventListener("mousedown", away, true), 0);
      if (byKey) menu.querySelector("button")?.focus();
    };
    const btn = h("button.ls-input.lx-inline-select.lx-group-select", { type: "button", "aria-haspopup": "menu", "aria-expanded": "false",
      "aria-label": `${grp.title}: which ${groupOne(grp)} to show`, title: `${grp.title} has ${groupCount(grp)}. Your choice is remembered on this device.`,
      onclick: open, onkeydown: (e) => { if (e.key === "ArrowDown") { e.preventDefault(); open(e); } } },
      h("span", { text: current ? label(current) : `Choose a ${groupOne(grp)}` }), current ? serverTag(grp, current) : null, S.icon("chevronDown", 16));
    return btn;
  }
  const profileLink = (name, kids) => h("a.lx-plink", { href: `#/profile/${encodeURIComponent(name)}`, title: `${name}'s profile` }, kids ?? name);

  // ---- library ----
  // The last play order seen on this device (per account): while play times
  // load, the hero, the covers and the Recent list show at once in that order,
  // instead of a placeholder hero and covers swapping places when they arrive.
  const memoKey = () => `lx-lib-order:${core.boot.me.name}`;
  let libMemo = null, libMemoFor = "";
  function playedOrder(stats) {
    // (null: never seen on this device)
    if (libMemoFor !== core.boot.me.name) {
      libMemoFor = core.boot.me.name;
      try { const ids = JSON.parse(localStorage.getItem(memoKey())); libMemo = Array.isArray(ids) ? ids : null; } catch { libMemo = null; }
    }
    if (!stats) return (libMemo || []).map((id) => ({ s: null, g: gameById(id) })).filter((x) => x.g);
    const played = stats.games.map((s) => ({ s, g: gameById(s.game) })).filter((x) => x.g);
    const ids = played.map((x) => x.g.id);
    if (!libMemo || ids.join() !== libMemo.join()) { libMemo = ids; try { localStorage.setItem(memoKey(), JSON.stringify(ids)); } catch {} }
    return played;
  }
  // Loaded content fades in where its placeholder stood, once (a later repaint
  // of the same thing doesn't fade it again; a page that opens rises instead).
  const skelShown = new Set();
  const filled = (key, loading, el) => {
    if (loading) skelShown.add(key);
    else if (skelShown.delete(key)) el.classList.add("lx-fill");
    return el;
  };
  let libQuery = "";
  function libraryView(rest) {
    const games = core.boot.games;
    // A game's address opens that game; inside a group it opens the group's
    // panel with that game showing (the saved pick is left alone: only the
    // dropdown changes it). A group's own address opens the game picked there
    // last time, or with none the panel that tells its games apart.
    const routeGroup = GROUPS.find((x) => x.id === rest[0]);
    const openGroup = routeGroup ? (groupGames(routeGroup).length > 1 ? routeGroup : null) : rest[0] && gameById(rest[0]) ? groupOf(rest[0]) : null;
    const selectedId = routeGroup ? (openGroup ? pickedIn(openGroup)?.id : groupGames(routeGroup)[0]?.id) || null : rest[0] && gameById(rest[0]) ? rest[0] : null;
    const home = !selectedId && !openGroup;
    const stats = playStats();
    if (consoleOn() && (selectedId || openGroup) && !(selectedId === "horizon" && rest[1] === "sequel")) {
      return consoleGame(selectedId ? gameById(selectedId) : null, stats, openGroup, rest[1]);
    }
    const wrap = h("div.lx-library");
    const side = h("aside.lx-lib-side");
    // "/" jumps here from anywhere in the library (see the keydown below); Esc clears it.
    const search = h("input.ls-input.lx-search", { type: "search", placeholder: "Search games", "aria-label": "Search games", value: libQuery, spellcheck: false,
      oninput: (e) => { libQuery = e.target.value; paintList(); list.scrollTo(0, 0); },
      onkeydown: (e) => { if (e.key === "Escape" && search.value) { e.preventDefault(); e.stopPropagation(); search.value = libQuery = ""; paintList(); } } });
    const list = h("div.lx-lib-list", { role: "navigation", "aria-label": "Games" });
    // A game's tags go on a line under its name, so the name keeps the row's width.
    // (a group's entry: its title and count; the rest is the picked game's, or with none picked all of its games')
    const row = ([g, grp]) => {
      // (the open group's row follows the game its panel shows, e.g. one opened by a link, not the saved pick)
      if (grp && grp === openGroup && selectedId) g = gameById(selectedId);
      const of = !grp ? [g] : grp === openGroup && selectedId ? [g] : groupShown(grp);
      const one = of.length === 1 ? of[0] : null;
      const soon = of.every((x) => x.state === "soon");
      const need = of.find(updateNeeded), offer = of.find(updateOffered);
      const tags = [grp ? h("span.lx-test-tag.lx-count-tag", { text: groupCount(grp).toUpperCase(), title: `${grp.title}: ${groupGames(grp).map((x) => grp.labels?.[x.id] || x.name).join(", ")}` }) : null,
        soon ? null
        : need ? h("span.lx-update-tag", { text: "UPDATE", title: "Update needed: a newer build needs a new game file" })
        : offer ? h("span.lx-update-tag.opt", { text: "UPDATE", title: `${offer.optionalUpdate.recommended ? "Recommended" : "Optional"} update: ${offer.optionalUpdate.title}` })
        : one?.tag ? h("span.lx-test-tag", { text: one.tag.toUpperCase(), title: one.tag }) : null,
      one?.rebuild ? rebuildTag("lx-test-tag") : null].filter(Boolean);
      // While searching, the part of the name that matches is lit.
      const title = grp ? grp.title : g.name;
      const query = libQuery.trim();
      const at = query ? title.toLowerCase().indexOf(query.toLowerCase()) : -1;
      const name = at < 0 ? title : [title.slice(0, at), h("mark.lx-hit", { text: title.slice(at, at + query.length) }), title.slice(at + query.length)];
      const on = grp ? grp === openGroup : g.id === selectedId;
      return h("a.lx-lib-row" + (on ? ".on" : "") + (of.every((x) => !x.path) ? ".dim" : of.every((x) => !x.path || installed.get(x.id) === false) ? ".off" : ""), { href: grp ? groupHref(grp) : `#/library/${g.id}` },
        artFor(groupArt(g, grp), "icon"),
        h("span.ls-grow.lx-lib-row-text", null, h("span.ls-ell", null, name), tags.length ? h("span.lx-lib-row-tags", null, ...tags) : null),
        soon ? (of[0].unlocks ? countdown("span.ls-sub", of[0], true) : h("span.ls-sub", { text: "Soon" })) : null);
    };
    // (a group is found by its title, its games' names and their dropdown labels)
    const entryNames = ([g, grp]) => (grp ? [grp.title, ...groupGames(grp).flatMap((x) => [x.name, grp.labels?.[x.id] || ""])] : [g.name]);
    const portIds = new Set((globalThis.LauncherExternalApps || []).filter((app) => app.port).map((app) => app.id));
    const idsOf = ([g, grp]) => (grp ? groupGames(grp).map((x) => x.id) : [g.id]);
    const sortKey = libSortKey();
    const entries = libSorted(libEntries(games.filter((g) => !portIds.has(g.id))), idsOf, sortKey);
    const names = new Map(entries.map((e) => [e, entryNames(e).map((name) => name.toLowerCase())]));
    const my = new Map((stats?.games || []).map((s) => [s.game, s]));
    const site = sortKey === "site" || sortKey === "week" ? siteHours() || {} : null;
    const paintList = () => {
      const q = libQuery.trim().toLowerCase();
      list.replaceChildren(h("a.lx-lib-row.lx-lib-home" + (home ? ".on" : ""), { href: "#/library" }, h("span.lx-lib-home-ic", null, S.icon("home", 18)), h("span.ls-grow", { text: "Home" })));
      // (the apps, under Home: Storage, Streaming, and the two that open in a new tab; hidden while searching)
      if (!q) {
        const appRow = ([href, icon, label, ext]) => h("a.lx-lib-row.lx-lib-home.lx-lib-app", { href, ...(ext ? { target: "_blank", rel: "noopener noreferrer" } : {}) },
          h("span.lx-lib-home-ic", null, S.icon(icon, 18)), h("span.ls-grow", { text: label }), ext ? h("span.lx-lib-app-ext", null, S.icon("external", 13)) : null);
        const appsHere = [["#/settings/storage", "drive", "Storage"],
          core.boot.streaming?.allowed ? ["#/streaming", "screenShare", "Streaming"] : null,
          ["#/social/lfg", "userPlus", "Looking for Group"], ["#/collections", "library", "Collections"], ["#/hosting", "mcserver", "Server Hosting"],
          core.boot.site.downloads ? [core.boot.site.downloads, "download", "Downloads", true] : null, core.boot.site.backups ? [core.boot.site.backups, "folder", "Backups", true] : null,
          ...(globalThis.LauncherExternalApps || []).flatMap(app => {
            if (!app.port) return [[app.href, "external", app.label, true]];
            const game = games.find(g => g.id === app.id);
            return game?.path ? [[game.path, "library", app.label, false]] : [];
          })].filter(Boolean);
        list.append(h("div.ls-sect", { text: "Apps" }), ...appsHere.map(appRow));
      }
      const shown = q ? entries.filter((e) => names.get(e).some((name) => name.includes(q))) : entries;
      // (a countEach group, the FNAF Collection, counts as each of its games, like "Your games")
      const count = shown.reduce((n, [, grp]) => n + (grp?.countEach ? groupGames(grp).length : 1), 0);
      const sortBtn = h("button.ls-sect-btn.lx-lib-sort" + (sortKey !== "az" ? ".on" : ""), { type: "button", title: `Sort: ${libSortLabel(sortKey)}`, "aria-label": `Sort games (now ${libSortLabel(sortKey)})`, "aria-haspopup": "menu",
        onclick: (e) => libSortMenu(e.currentTarget) }, S.icon("sort", 15));
      list.append(h("div.ls-sect.lx-lib-sect", null, h("span.ls-grow", { text: `Games (${count})` }), sortKey !== "az" ? h("span.lx-lib-sort-name", { text: libSortLabel(sortKey) }) : null, sortBtn));
      // (sorted by time: each game's hours on its row; by recently played: how long ago)
      const sideNote = (e) => {
        if (sortKey === "az") return null;
        const ids = idsOf(e);
        if (sortKey === "mine") { const ms = ids.reduce((n, id) => n + (my.get(id)?.ms || 0), 0); return ms >= 60_000 ? hours(ms) : null; }
        if (sortKey === "site" || sortKey === "week") { const ms = ids.reduce((n, id) => n + ((sortKey === "week" ? site[id]?.week : site[id]?.ms) || 0), 0); return ms >= 60_000 ? hours(ms) : null; }
        if (sortKey === "recent") { const t = Math.max(0, ...ids.map((id) => my.get(id)?.last || 0)); return t ? core.ago(t) : null; }
        return null;
      };
      list.append(...shown.map((e) => { const r = row(e); const n = sideNote(e); if (n && !r.querySelector(":scope > .ls-sub")) r.append(h("span.ls-sub.lx-lib-row-note", { text: n })); return r; }));
      const hiddenLink = !q && FT?.hiddenToggle();
      if (hiddenLink) list.append(h("div", { style: { padding: "6px 12px" } }, hiddenLink));
      if (!shown.length) list.append(h("div.lx-lib-none", { role: "status" }, h("span.lx-lib-none-ic", null, S.icon("search", 18)),
        h("div.lx-lib-none-title", { text: "No games found" }), h("div.ls-sub.lx-lib-none-q", { text: `Nothing matches "${libQuery.trim()}".` }),
        btn("ls-link", "Clear search", () => { search.value = libQuery = ""; paintList(); search.focus(); })));
    };
    paintList();
    side.append(h("div.lx-search-wrap", null, search, h("kbd.lx-kbd", { title: "Press / to search", "aria-hidden": "true", text: "/" })), list);
    const game = selectedId && games.find((g) => g.id === selectedId);
    const main = !game ? (openGroup ? groupView(openGroup, stats) : homeView(games, stats)) : rest[1] === "achievements" ? achievementsView(game) : rest[1] === "leaderboard" && boardOf(game.id) ? leaderboardView(game) : rest[1] === "sequel" && game.id === "horizon" && SQ ? (rest[2] === "chronicle" && SQ.chronicle ? SQ.chronicle(game) : SQ.page(game)) : gameView(game, stats, openGroup);
    wrap.append(side, main);
    return wrap;
  }

  // ---- library home: continue playing, every game's cover, friends playing now, friend activity ----
  // The page: the game played last as a big hero, every game's cover with your
  // progress under it, and a column for friends (playing now, online) and activity.
  function homeView(games, stats) {
    const main = h("section.lx-lib-main.lx-home");
    const played = playedOrder(stats);
    const last = played.find((x) => x.g.path);
    if (last) main.append(rise(continueHero(last.g, last.s)));
    // (a placeholder hero only when this device has never seen the play order, so it can't vanish again)
    else if (!stats && !libMemo && !loadError("play")) main.append(rise(filled("hero", true, heroSkel())));
    // Every game's cover, A to Z.
    // (a group's games are one cover, with their play time added up)
    // (A to Z, like the side list: the user wants every game list alphabetical)
    // (Classic home, cleaned up 2026-12-01: no filter chips here, so none can quietly hide games)
    const order = byTitle(libEntries(games));
    const gameTimes = new Map(), groupTimes = new Map();
    for (const { g, s } of played) {
      if (!s) continue;
      gameTimes.set(g.id, s);
      const group = groupOf(g.id);
      if (!group) continue;
      const total = groupTimes.get(group) || { ms: 0, last: 0 };
      total.ms += s.ms || 0;
      total.last = Math.max(total.last, s.last || 0);
      groupTimes.set(group, total);
    }
    const timeOf = (g, grp) => grp ? groupTimes.get(grp) : gameTimes.get(g.id);
    const shelf = h("div.lx-shelf");
    order.forEach(([g, grp], i) => shelf.append(rise(capsule(g, timeOf(g, grp), stats, grp), Math.min(i + 1, 9))));
    // Recently played: the games after the one in Continue playing, newest first (up to 5).
    const lastKey = last ? (groupOf(last.g.id)?.id || last.g.id) : null;
    const recent = libEntries(played.filter((x) => x.g.path && x.s?.last).map((x) => x.g))
      .filter(([g, grp]) => (grp?.id || g.id) !== lastKey).slice(0, 5);
    const recentShelf = recent.length ? [h("div.lx-shelf-head", null, h("h3", { text: "Recently played" })),
      h("div.lx-shelf.lx-shelf-recent", null, ...recent.map(([g, grp], i) => rise(capsule(g, timeOf(g, grp), stats, grp), Math.min(i + 1, 9))))] : [];
    // Recently played, then every game. Top this week (Collections), the friends column (Social),
    // and Your progress (the profile) live on their own pages now.
    const homeMain = h("div.lx-home-main", null, ...recentShelf, h("div.lx-shelf-head", null, h("h3", { text: played.length || !stats ? "Your games" : "Games" })),
      shelf, FT?.hiddenToggle());
    main.append(h("div.lx-home-body.lx-home-solo", null, homeMain));
    return main;
  }
  // Continue playing: the art large under a scrim, the logo as the title, your time in it, and PLAY.
  function continueHero(g, s) {
    const tint = ART_COLOUR[g.art] || (/^#[0-9a-f]{6}$/i.test(g.art || "") ? g.art : null);
    const named = () => h("div.lx-continue-name", { text: g.name });
    const title = ART_LOGO[g.art] ? artImg("img.lx-continue-logo", ART_LOGO[g.art], { alt: g.name }, (img) => img.replaceWith(named())) : named();
    const meta = h("div.lx-continue-meta", null, ...(s ? [
      s.ms > 0 ? h("span.lx-continue-stat", null, S.icon("clock", 15), h("b", { text: hours(s.ms) }), " played") : null,
      h("span.lx-continue-stat", null, "Last played ", h("b", { text: core.ago(s.last) }))] : loadError("play") ? [] : [skel(".lx-skel-meta")]));
    // The same word as the game page's button: a game removed from this browser says INSTALL.
    const press = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); fn(e); };
    const play = jobOf(g.id) ? jobBox(g, ".lx-continue-play.lx-continue-job")
      : installed.get(g.id) === false ? h("span.ls-btn.lx-continue-play.lx-install", { role: "button", onclick: press(() => startInstall(g)) }, S.icon("download", 20), "INSTALL")
      : updateNeeded(g) ? h("span.ls-btn.lx-continue-play.lx-update", { role: "button", onclick: press(() => startInstall(g)) }, S.icon("download", 20), "UPDATE")
      : h("span.ls-btn.green.lx-continue-play", { role: "button", onclick: press((e) => playGame(g, e.currentTarget)) }, S.icon("play", 20), "PLAY");
    return filled("hero", false, h("a.lx-continue", { href: `#/library/${g.id}`, style: tint ? `--lx-tint: ${tint}` : null },
      artFor(g, "banner"),
      h("div.lx-continue-info", null, h("div.lx-continue-title", null, title), filled("hero-meta", !s && !loadError("play"), meta)),
      play));
  }
  // The hero's placeholder: the same box, with the words and the button where they will be.
  const heroSkel = () => h("div.lx-continue.lx-continue-skel", { "aria-busy": "true", "aria-label": "Loading" },
    h("div.lx-continue-info", null, skel(".lx-skel-kick"), skel(".lx-skel-logo"), h("div.lx-continue-meta", null, skel(".lx-skel-meta"))), skel(".lx-skel-play"));
  // The home page's outline while the launcher boots (bootView): the hero, the covers and the friends column, in the real page's boxes.
  const homeSkel = () => h("section.lx-lib-main.lx-home", null, heroSkel(), h("div.lx-home-body", null,
    h("div.lx-home-main", null, h("div.lx-shelf-head", null, skel(".lx-boot-head")),
      h("div.lx-shelf", null, ...Array.from({ length: 8 }, () => h("div.lx-cap", null, skel(".lx-boot-cap"), skel(".lx-boot-cap-name"))))),
    h("aside.lx-home-rail", null, ...[[2, ""], [6, ".feed"]].map(([n, cls]) => h("div.lx-card", null, h("div.lx-card-head", null, skel(".lx-boot-head")), h("div.lx-rows", null, ...personSkel(n, cls)))))));
  // A game's cover: it lifts, its picture zooms inside the frame and its edge lights on hover.
  // (grp: the cover stands for a group; g is then its picked game, or its first with none picked)
  function capsule(g, s, stats, grp) {
    const of = grp ? groupShown(grp) : [g];
    const one = of.length === 1 ? of[0] : null;
    const need = of.find(updateNeeded), offer = of.find(updateOffered);
    const path = of.some((x) => x.path);
    const soon = of.every((x) => x.state === "soon");
    // The tags sit on the cover's bottom corner (clear of the title art), so the name under it has the whole width.
    const tags = [need ? h("span.lx-cap-tag.up", { text: "UPDATE", title: "Update needed: a newer build needs a new game file" })
      : offer ? h("span.lx-cap-tag.opt", { text: "UPDATE", title: offer.optionalUpdate?.recommended ? "Recommended update available" : "Optional update available" }) : null,
      one?.tag ? h("span.lx-cap-tag.test", { text: one.tag.toUpperCase(), title: one.tag }) : null,
      one?.rebuild ? rebuildTag("lx-cap-tag") : null].filter(Boolean);
    const off = path && of.every((x) => !x.path || installed.get(x.id) === false);
    // (play times that couldn't be loaded: a dash; the progress card says why)
    const loading = !stats && path && !(soon && of[0].unlocks) && !loadError("play");
    const sub = soon && of[0].unlocks ? countdown("div.lx-cap-sub.ls-ell", of[0], true, "Unlocks in ")
      // (play times still loading: a placeholder, not "Not played yet")
      : loading ? h("div.lx-cap-sub", null, skel(".lx-skel-text.lx-cap-skel"))
      : h("div.lx-cap-sub.ls-ell", { text: s ? (s.ms > 0 ? `${hours(s.ms)} · ${core.ago(s.last)}` : `Played ${core.ago(s.last)}`) : soon ? "Coming soon" : !path ? "No access" : !stats ? "—" : "Not played yet" });
    const title = grp ? grp.title : g.name;
    // (a light sweeps across the cover once as it's pointed at)
    const art = artFor(groupArt(g, grp), "capsule");
    art.append(h("i.lx-cap-shine", { "aria-hidden": "true" }));
    return h("a.lx-cap" + (!path ? ".dim" : off ? ".off" : ""), { href: grp ? groupHref(grp) : `#/library/${g.id}`, title: s?.last && FT ? `${title}\n${FT.resumeText(s)}` : title },
      h("div.lx-cap-art", null, art, tags.length ? h("div.lx-cap-tags", null, ...tags) : null),
      h("div.lx-cap-name", { text: title }),
      // A group's count, on its own line under the name.
      grp ? h("div.lx-cap-count", null, h("span.lx-test-tag.lx-count-tag", { text: groupCount(grp).toUpperCase() })) : null,
      filled("cap:" + (grp ? grp.id : g.id), loading, sub),
      !grp && s?.activity ? h("div.lx-cap-sub.ls-ell", { text: `Last time: ${s.activity}` }) : null,
      // On its own line, so the play time above it isn't cut short.
      off ? h("div.lx-cap-sub.lx-cap-off", null, S.icon("download", 12), h("span", { text: "Not installed" })) : null);
  }

  // Your own numbers across every game, and the latest things you unlocked.
  function progressCard(stats) {
    const me = core.boot.me.name;
    const p = profileData(me);
    const card = rise(h("div.lx-card.lx-progress", null, h("div.lx-card-head", null, h("h3", null, S.icon("trophy", 18), "Your progress"), h("span.ls-grow"),
      h("a.ls-btn.small.grey", { href: `#/profile/${encodeURIComponent(me)}` }, "Profile"))), 10);
    // (a load that failed says so, with Try again, instead of placeholders)
    const failed = p?.error ? ["profile:" + me.toLowerCase(), p.error] : !stats && loadError("play") ? ["play", loadError("play")] : null;
    const body = filled("progress", !failed && (!p || !stats), h("div.lx-rows"));
    card.append(body);
    if (failed) { body.append(errorState("Couldn't load your progress", failed[1], retryLoad(failed[0]))); return card; }
    if (!p || !stats) {
      body.append(h("div.lx-minis", { "aria-hidden": "true" }, ...[0, 1, 2].map(() => skel(".lx-skel-mini"))), skel(".lx-skel-sect"),
        h("div.lx-ach-row", { "aria-hidden": "true" }, ...Array.from({ length: 10 }, () => skel(".lx-skel-ic.small"))));
      return card;
    }
    const total = stats.games.reduce((n, g) => n + g.ms, 0);
    const mini = (icon, n, label) => h("div.lx-mini", null, h("span.lx-mini-ic", null, S.icon(icon, 16)), h("b", { text: n, title: n }), h("span.ls-sub", { text: label }));
    body.append(h("div.lx-minis", null, mini("clock", total > 0 ? hours(total) : "—", "played"), mini("gamepad", p.games.length.toLocaleString(), p.games.length === 1 ? "game" : "games"),
      mini("trophy", p.achCount.toLocaleString(), p.achCount === 1 ? "achievement" : "achievements")));
    if (p.recentAch.length) {
      body.append(h("div.ls-sect", { text: "Latest unlocks" }), h("div.lx-ach-row", null, ...p.recentAch.slice(0, 10).map((a) =>
        h("span.lx-ach-cell", { title: `${a.name} (${core.gameName(a.game)}) · ${S.ach.pctText(a.pct)} of players · ${core.ago(a.at)}` }, S.ach.icon(a, 40)))));
    } else body.append(emptyState("trophy", "No achievements yet", "Unlock achievements in any game and they show up here."));
    return card;
  }

  // Who's in a game right now (Join when they host), then everyone else who's online as faces.
  function friendsNowCard() {
    const friends = core.data?.friends || [];
    const now = friends.filter((f) => f.game && f.status !== "offline");
    const online = friends.filter((f) => !f.game && f.status !== "offline");
    const card = rise(h("div.lx-card.lx-friends-now", null, h("div.lx-card-head", null, h("h3", null, S.icon("gamepad", 18), "Playing now"), now.length ? countPill(now.length) : null)), 2);
    const body = filled("now", !core.data, h("div.lx-rows"));
    card.append(body);
    if (!core.data) return body.append(...personSkel(2)), card;
    if (!now.length) body.append(emptyState("users", "Nobody's playing right now", friends.length ? "Friends show up here while they're in a game." : "Add friends from the Social tab to see what they play."));
    // Each row: the game, what they're doing in it, and how long (counting up in place, social ui.js since).
    const UH = S.ui.helpers;
    for (const f of now) {
      const g = gameById(f.game);
      const where = UH.whereText(f);
      body.append(h("div.lx-now-row", null, profileLink(f.name, avatar(f, 38, f.status)),
        h("div.lx-now-text", null, h("div.ls-ell", null, profileLink(f.name, h("b", { text: S.shownEl(f.name) })), ...S.nametags(f.name, { max: 6 })),
          h("div.ls-sub.ls-ell.lx-now-game-line", { title: [core.gameName(f.game), where].filter(Boolean).join(" · ") }, h("span.lx-now-gname", { text: core.gameName(f.game) }), where ? h("span.lx-now-where", { text: " · " + where }) : null),
          f.since ? h("div.lx-now-time", null, S.icon("clock", 12), UH.since(f.since)) : null),
        f.worldCode && f.playingWith !== core.data.me.name && g?.path ? btn("ls-btn.small.green", "Join", () => S.ui.joinWorld(f.name, f.worldCode, f.game))
          : g ? h("a.lx-now-game", { href: `#/library/${g.id}`, title: g.name }, artFor(g, "icon")) : null));
    }
    if (online.length) {
      body.append(h("div.lx-online", null, h("div.lx-online-label", null, h("span.lx-online-dot"), `Online · ${online.length.toLocaleString()}`),
        h("div.lx-face-row", null, ...online.slice(0, 9).map((f) => profileLink(f.name, avatar(f, 30, f.status))),
          online.length > 9 ? h("span.lx-face-more", { text: `+${(online.length - 9).toLocaleString()}` }) : null)));
    }
    return card;
  }

  // Friend activity: achievements (a burst from old saves shows as one item) and first plays.
  // Who and what on top; when (and how rare) under it; the badge on the right.
  function feedItem(it) {
    const g = gameById(it.game);
    const who = { name: it.who, avatar: it.avatar };
    const gameLink = g ? h("a.lx-feed-game", { href: `#/library/${g.id}` }, g.name) : h("b", { text: it.game });
    const name = profileLink(it.who, h("b", { text: it.who }));
    const meta = h("div.lx-feed-meta", null, h("time.lx-feed-when", { text: core.ago(it.at), title: new Date(it.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) }));
    let line, extra = null, pic = null;
    if (it.kind === "play") {
      line = [name, " played ", gameLink, " for the first time"];
      pic = g ? artFor(g, "icon") : null;
    } else if (it.list.length === 1) {
      const a = it.list[0];
      line = [name, " unlocked ", h("b.lx-feed-ach", { text: a.name, title: a.descr || a.name }), " in ", gameLink];
      meta.append(h("span.lx-rarity.t-" + S.ach.tier(a.rp ?? a.pct), { text: `${S.ach.pctText(a.pct)} of players` }));
      pic = h("span.lx-feed-pic", { title: a.descr ? `${a.name}: ${a.descr}` : a.name }, S.ach.icon(a, 40));
    } else {
      line = [name, ` unlocked ${it.list.length.toLocaleString()} achievements in `, gameLink];
      extra = h("div.lx-feed-strip");
      // (six and a count fit one line of the column)
      for (const a of it.list.slice(0, 6)) extra.append(h("span", { title: `${a.name} · ${S.ach.pctText(a.pct)} of players` }, S.ach.icon(a, 28)));
      if (it.list.length > 6) extra.append(h("span.lx-feed-more", { text: `+${(it.list.length - 6).toLocaleString()}` }));
    }
    return h("div.lx-feed-item", null, profileLink(it.who, avatar(who, 34)),
      h("div.lx-feed-text", null, h("div.lx-feed-line", null, ...line), meta, extra), pic);
  }
  // Back-to-back unlocks by one player in one game (one play session) read as one item.
  function groupFeed(items) {
    const out = [];
    for (const it of items) {
      const last = out[out.length - 1];
      if (it.kind === "ach" && last?.kind === "ach" && last.who === it.who && last.game === it.game && last.at - it.at < 3 * 3_600_000) last.list.push(...it.list);
      else out.push(it.kind === "ach" ? { ...it, list: [...it.list] } : it);
    }
    return out;
  }
  // (six to start: the column beside the covers then ends about where they do)
  let feedShown = 6;
  function activityCard() {
    const data = feedData();
    const card = rise(h("div.lx-card.lx-activity", null, h("div.lx-card-head", null, h("h3", null, S.icon("activity", 18), "Activity"))), 3);
    const err = !data && loadError("feed");
    const body = filled("feed", !data && !err, h("div.lx-rows"));
    card.append(body);
    if (err) body.append(errorState("Couldn't load the activity", err, retryLoad("feed")));
    else if (!data) body.append(...personSkel(6, ".feed"));
    else if (!data.items.length) body.append(emptyState("activity", "Nothing yet", "Achievements and new games from you and your friends show up here."));
    else {
      const items = groupFeed(data.items);
      for (const it of items.slice(0, feedShown)) body.append(feedItem(it));
      if (items.length > feedShown) card.append(btn("ls-btn.grey.lx-show-more", `Show more (${(items.length - feedShown).toLocaleString()})`, () => { feedShown += 10; render(); }));
    }
    return card;
  }

  // ---- one game: banner, play bar with stats, achievements, friends who play ----
  // (grp: the game is one of a group's; its dropdown goes beside the name)
  function hubRoute(hash, focus) {
    if (location.hash !== hash) history.replaceState(history.state, "", hash);
    shownRoute = location.hash;
    render();
    if (!focus) return;
    const target = app.querySelector(focus);
    target?.focus({ preventScroll: true });
    if (focus.includes("cxg-tab")) target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  const HUB_POINTS = { common: 10, uncommon: 20, rare: 40, ultra: 80 };
  function hubAchievements(game, gs, tiles) {
    const err = !gs && loadError("game:" + game.id);
    if (err) return errorState("Couldn't load achievements", err, retryLoad("game:" + game.id));
    if (!gs) return h("p", { role: "status", text: "Loading achievements…" });
    const all = [...(gs.achievements || [])].sort((a, b) => Number(!!b.at) - Number(!!a.at) || a.pct - b.pct);
    if (!all.length) return h("p", { text: "No achievements for this game." });
    const list = h("div.cxg-achievements");
    let filter = "all";
    const search = h("input.ls-input", { type: "search", placeholder: "Search achievements", "aria-label": "Search achievements",
      oninput: () => paint() });
    const filters = ["All", "Unlocked", "Locked"].map((label) => btn("cxg-chip", label, () => {
      filter = label.toLowerCase();
      for (const button of filters) button.setAttribute("aria-pressed", String(button.textContent.toLowerCase() === filter));
      paint();
    }));
    filters.forEach((button, i) => button.setAttribute("aria-pressed", String(i === 0)));
    const cards = all.map((a) => {
      const hidden = !a.at && a.hidden;
      const name = hidden ? "Hidden achievement" : a.name;
      const tier = S.ach.tier(a.rp ?? a.pct);
      const detail = (e) => {
        const trigger = e.currentTarget;
        const dialog = S.manage.modal(name, h("div.ls-form", null,
          h("p", { text: hidden ? "Keep playing to reveal this achievement." : a.descr || name }),
          h("p.ls-sub", { text: (a.at ? "Unlocked" : "Locked") + " · " + S.ach.pctText(a.pct) + " of players" })),
        { onClose: () => trigger.focus({ preventScroll: true }) });
        dialog.card.querySelector(".ls-x").focus();
      };
      const card = h("button.cxg-ach" + (a.at ? "" : ".locked"), { type: "button", onclick: detail },
        S.ach.icon(a, 52, !a.at), h("span.cxg-ach-copy", null, h("b", { text: name }),
          h("small", { text: S.ach.pctText(a.pct) + " of players" })),
        h("span.cxg-ach-grade", null, !a.at ? S.icon("lock", 14) : null,
          tiles ? h("b", { text: HUB_POINTS[tier] + " pts" }) : S.ach.cup(S.ach.grade(a.rp ?? a.pct), 20)));
      return { card, unlocked: !!a.at, terms: (name + " " + (hidden ? "" : a.descr || "")).toLowerCase() };
    });
    function paint() {
      const q = search.value.trim().toLowerCase();
      const visible = cards.filter((a) => (filter === "all" || a.unlocked === (filter === "unlocked")) && a.terms.includes(q));
      list.replaceChildren(...visible.map(({ card }) => card));
      if (!visible.length) {
        list.append(h("p", { role: "status", text: "No matching achievements." }));
        if (q) list.append(btn("cxg-chip", "Clear search", () => { search.value = ""; paint(); search.focus(); }));
      }
    }
    paint();
    return h("div.cxg-ach-view", null, h("div.cxg-ach-tools", null, ...filters, search), list);
  }

  function hubLeaderboard(game) {
    const board = boardOf(game.id);
    if (!board) return h("p", { text: "No leaderboard for this game." });
    const data = boardData(game.id);
    const err = !data && loadError(boardKey(game.id));
    if (err) return errorState("Couldn't load the leaderboard", err, retryLoad(boardKey(game.id)));
    if (!data) return h("p", { role: "status", text: "Loading leaderboard…" });
    return h("div.cxg-board.cxg-panel", null, h("h2", { text: board.title }), boardPicker(game.id),
      myBoardLine(game, data), data.top?.length
        ? h("div.cxg-ranks", null, ...data.top.map((r) => boardRow(game, r, { big: true, mod: canModerate() })))
        : h("p", { text: board.empty }), moreScores(game.id, data));
  }

  function consoleGame(game, stats, grp, requestedTab) {
    const tiles = core.pref("layout") === "tiles";
    const id = game?.id || grp.id;
    const href = "#/library/" + id;
    const members = grp ? groupGames(grp) : [];
    const art = game || { ...members[0], art: grp.art || members[0]?.art, name: grp.title };
    const title = game?.name || grp.title;
    const gs = game && gameStats(id);
    const mine = game && (stats?.games.find((s) => s.game === id) || gs?.me);
    const achievements = gs?.achievements || [];
    const earned = achievements.filter((a) => a.at);
    const complete = achievements.length > 0 && earned.length === achievements.length;
    const points = earned.reduce((sum, a) => sum + HUB_POINTS[S.ach.tier(a.rp ?? a.pct)], 0);
    const last = mine?.last ? core.ago(mine.last) : stats || gs ? "Never" : "—";
    const time = mine?.ms > 0 ? hours(mine.ms) : "—";
    const job = game?.path && jobOf(id);
    const install = !!game?.path && installed.get(id) === false;
    const update = game && updateNeeded(game);
    const offer = game && !update && updateOffered(game);
    const updateUrl = update || offer ? BUILDS.updateLink() : null;
    const hasFile = !!(game?.path && GAME_FILE[id]);
    const size = hostedSize[id] ? bytes(hostedSize[id]) : "";
    const board = game && boardOf(id);
    const tabs = [["overview", "Overview"], ...(game ? [
      ["achievements", "Achievements"],
      ...(tiles ? [["friends", "Friends"]] : []),
      ...(!tiles || board ? [["leaderboard", "Leaderboard"]] : []),
      ["patch-notes", "Patch notes"],
    ] : [])];
    const active = tabs.some(([key]) => key === requestedTab) ? requestedTab : "overview";
    const selectTab = (key) => hubRoute(key === "overview" ? href : href + "/" + key, ".cxg-tab.on");
    const symbol = (name) => S.icon(name, 22);
    const control = (cls, label, icon, click) => h("button." + cls, {
      type: "button", title: label, "aria-label": label, "data-focus": label, onclick: click,
    }, symbol(icon));
    const chips = grp ? h("div.cxg-choices", { role: "group", "aria-label": "Choose a " + groupOne(grp) },
      ...members.map((g) => h("button.cxg-chip" + (g.id === game?.id ? ".on" : ""), {
        type: "button", "aria-pressed": String(g.id === game?.id),
        onclick: () => { if (g.id !== game?.id) { setPick(grp, g.id); hubRoute("#/library/" + g.id, ".cxg-start"); } },
      }, grp.labels?.[g.id] || g.name, serverTag(grp, g))),
      game ? btn("cxg-chip", "Collection", () => { setPick(grp, null); hubRoute("#/library/" + grp.id, ".cxg-start"); }) : null) : null;
    const cancel = () => { INST?.cancel(id); toast("Stopped installing " + title + "."); };
    const manage = (e) => {
      const trigger = e.currentTarget;
      const items = [
        game && S.controls?.has(id) ? btn("ls-btn.grey", [symbol("gamepad"), "Controls"], () => { dialog.close(); S.controls.open(id); }) : null,
        game && FT ? btn("ls-btn.grey", [symbol("library"), FT.isHidden(id) ? "Show in my library" : "Hide from my library"], () => { dialog.close(); FT.setHidden(id, !FT.isHidden(id)); }) : null,
        hasFile && !job ? btn("ls-btn.grey", [symbol("folder"), "Load game file"], () => { dialog.close(); loadFileSheet(game, trigger); }) : null,
        id === "minecraft" ? btn("ls-btn.grey", [symbol("mcserver"), "Server hosting"], () => { dialog.close(); location.hash = "#/hosting"; }) : null,
        job && job.kind !== "remove" ? btn("ls-btn.grey", "Cancel download", () => { dialog.close(); cancel(); }) : null,
        hasFile && !job && typeof installed.get(id) === "number" ? btn("ls-btn.red", "Uninstall", async () => {
          dialog.close();
          if (await S.manage.confirm("Remove " + title + "?", "Your saves stay in this browser.", { ok: "Remove", danger: true })) INST?.remove(game);
        }) : null,
      ].filter(Boolean);
      const dialog = S.manage.modal("Manage " + title, h("div.ls-form.cxg-manage", null, ...items),
        { onClose: () => trigger.focus({ preventScroll: true }) });
      (items[0] || dialog.card.querySelector(".ls-x")).focus();
    };
    // T: a game being fixed (admins may still play it)
    const blocked = !!game?.fixing && !(core.boot.admin === "all" || core.boot.admin?.length);
    const action = blocked ? h("span.cxg-action.cxg-unavailable.cxg-start", { "aria-disabled": "true", tabindex: 0, text: "Being fixed" }) : job ? h("div.cxg-action.cxg-working" + (job.pct != null ? ".known" : ""), {
      "data-lx-job": id, style: "--cxg-fill: " + (job.pct ?? 0) / 100,
    }, h("span.cxg-fill", { "aria-hidden": "true" }), h("span.lx-job-text", { role: "status", text: jobLine(job) }),
      job.kind !== "remove" ? control("cxg-cancel.cxg-start", "Cancel download", "x", cancel) : null)
      : install || update ? h("button.cxg-action.cxg-start", { type: "button", onclick: (e) => startInstall(game, e.currentTarget) },
        symbol("download"), update ? "Update" : hosted.has(id) && partial[id] ? "Resume" : "Install")
      : game?.path ? h("a.cxg-action.cxg-start", { href: game.path, onclick: (e) => playGame(game, e.currentTarget, e) },
        symbol("play"), game.state === "soon" ? "Play early" : "Play")
      : game ? h("span.cxg-action.cxg-unavailable", { "aria-disabled": "true", text: game.state === "soon" ? "Coming soon" : "No access" }) : null;
    const hasManage = job ? job.kind !== "remove" : !!game;
    // (Settings & saves has its own button right before the "...", as on the homes)
    const actions = h("div.cxg-actions", null, action,
      hasFile && !install && !job ? control("cxg-tool", "Settings & saves", "settings", (e) => optionsSheet(game, e.currentTarget)) : null,
      hasManage ? control("cxg-tool", "Manage game", "more", manage) : null,
      tiles && hasFile && !job ? control("cxg-tool", "Load game file", "folder", (e) => loadFileSheet(game, e.currentTarget)) : null,
      tiles && game ? control("cxg-tool", "Achievements", "trophy", () => selectTab("achievements")) : null,
      game && S.controls?.has(id) ? control("cxg-tool", "Controls", "gamepad", () => S.controls.open(id)) : null,
      game?.id === "minecraft" ? control("cxg-tool", "Host a server", "monitor", () => go("hosting")) : null,
      extraOf(game) ? h("button.cxg-tool.cxg-modsbtn" + (game.id === "guitarhero" ? ".fretbtn" : ""), { type: "button", onclick: (e) => openMods(e.currentTarget, game.id) }, symbol(extraOf(game).icon), h("span", { text: extraOf(game).label })) : null);
    const named = () => h("h1.cxg-name", { text: title });
    const logo = ART_LOGO[art.art] ? h("h1.cxg-logo", null,
      artImg("img", ART_LOGO[art.art], { alt: title }, (img) => img.parentElement.replaceWith(named()))) : named();
    const state = install ? "Not installed" : hasFile && typeof installed.get(id) === "number" ? "Installed" : "";
    const serverFact = (() => {
      if (game && id === "minecraft") {
        const n = javaServers();
        return n == null ? null : h("span.cxg-server" + (n ? ".on" : ""), { title: "Servers that are on and that you can join" }, h("i", { "aria-hidden": "true" }), serversOnline(n));
      }
      const call = game && STATUS_CALL[id];
      if (!call) return null;
      const live = cached(call, () => core.api(call, {}, { quiet: true }));
      const online = live?.online ?? core.boot.site.servers?.[id];
      return h("span.cxg-server" + (online ? ".on" : ""), null, h("i", { "aria-hidden": "true" }),
        "Horizon Server " + (online == null ? "status unknown" : online ? "online" : "offline"));
    })();
    const facts = game && h("div.cxg-facts", null, h("span", { text: "Last played " + (tiles || last === "Never" || last === "—" ? last : last.toLowerCase()) }),
      h("span", { text: tiles ? "Play time " + time : time === "—" ? "No play time yet" : time + " played" }),
      tiles ? (achievements.length ? h("span", { text: points.toLocaleString() + " points" }) : null) : size ? h("span", { text: size + " download" }) : null,
      mine?.activity ? h("span", { text: `Last time: ${mine.activity}` }) : null,
      job ? h("span.lx-job-text", { "data-lx-job-fact": id, text: jobLine(job) }) : null, ...[serverFact].flat(), FT?.consoleFacts(game));
    const fixLine = game?.fixing ? h("p.cxg-muted.cxg-fixing", { role: "status", text: `Being fixed. ${(game.fixNote || "It will be back soon").replace(/[.!?]+$/, "")}.${blocked ? "" : " As an admin you can still play it."}` }) : null;
    const offerLabel = update ? "Get update" : game?.optionalUpdate?.recommended ? "Recommended update" : "Update available";
    const updateLine = (update || offer) ? h("div.cxg-update-line", null,
      updateUrl ? h("a.cxg-update", { href: updateUrl, target: "_blank", rel: "noopener noreferrer", text: offerLabel })
        : offer ? btn("cxg-update", offerLabel, (e) => hosted.has(id) ? INST?.install(game) : loadFileSheet(game, e.currentTarget)) : null,
      h("span.cxg-muted", { text: update ? `Build ${game.gameFileBuild} requires a new game file.`
        : `Build ${game.optionalUpdate.build}${game.optionalUpdate.title ? " · " + game.optionalUpdate.title : ""}` })) : null;
    const unlock = game?.state === "soon" && game.unlocks ? h("p.cxg-muted", null,
      "Unlocks in ", countdown("b", game, false)) : null;
    const hero = h("header.cxg-hero", { "data-game": id }, logo,
      tiles ? h("div.cxg-meta.cxg-dots", null, game?.tag ? h("span", { text: game.tag }) : null,
        state ? h("span", { text: state + (size ? " · " + size + " download" : "") }) : null) : game?.tag ? h("p.cxg-muted", { text: game.tag }) : null,
      actions, chips, facts, fixLine, updateLine, unlock);
    const section = (label, ...content) => h("section.cxg-section.cxg-panel", null, h("h2", { text: label }), ...content);
    const about = () => game ? section("About", game.tagline ? h("p.cxg-summary", { text: game.tagline }) : null,
      game.rebuild ? rebuildNote() : null, ...aboutText(game))
      : section("About", ...[grp.intro, grp.note].filter(Boolean).map((text) => h("p", { text })),
        grp.disclaimer ? h("p.lx-disclaimer", { text: grp.disclaimer }) : null,
        ...members.map((g) => h("div.cxg-member", null, h("h3", { text: grp.labels?.[g.id] || g.name }),
          grp.about?.[g.id] || g.tagline ? h("p", { text: grp.about?.[g.id] || g.tagline }) : null,
          grp.best?.[g.id] ? h("p", null, h("b", { text: "Best for " }), grp.best[g.id]) : null,
          grp.points?.[g.id]?.length ? h("ul", null, ...grp.points[g.id].map((text) => h("li", { text }))) : null)));
    const progress = () => {
      if (!achievements.length) return null;
      const pct = Math.floor(earned.length * 100 / achievements.length);
      const grades = { gold: 0, silver: 0, bronze: 0 };
      for (const a of earned) grades[S.ach.grade(a.rp ?? a.pct)]++;
      return section("Progress", h("div.cxg-progress", null,
        h("div.lx-ring", { role: "img", "aria-label": pct + "% unlocked", style: "--p: " + pct }, h("i.lx-ring-track"),
          h("div.lx-ring-text", null, h("b", { text: pct + "%" }), h("span", { text: earned.length + " of " + achievements.length }))),
        h("div.cxg-grades", null, ...S.ach.GRADES.map((g) => h("span", { title: S.ach.GRADE_LABEL[g] },
          S.ach.cup(g, 24), String(grades[g]))))));
    };
    const tile = (label, icon, key, detail) => h("button.cxg-overview-tile", { type: "button", onclick: () => selectTab(key) },
      h("span.cxg-tile-ic", null, S.icon(icon, 28)), detail ? h("small", { text: detail }) : null, h("b", { text: label }));
    const latestNote = tiles && game && active === "overview"
      ? (notesCache.get(id) || cached("cxg-notes:" + id, () => core.api("patch_notes", { game: id }).then((data) => {
        if (!notesCache.has(id)) notesCache.set(id, { ...data, at: Date.now() });
        return data;
      })))?.notes?.[0] : null;
    const overview = () => h("div.cxg-overview", null,
      tiles && game ? h("div.cxg-overview-grid", null,
        tile("Achievements", "trophy", "achievements", !gs ? "" : achievements.length
          ? earned.length + " of " + achievements.length + " unlocked" : "None for this game"),
        tile("Friends who play", "users", "friends", !gs ? "" : gs.friends.length
          ? gs.friends.length + (gs.friends.length === 1 ? " friend" : " friends") : "None yet"),
        tile("Patch notes", "file", "patch-notes", latestNote?.title || ""),
        board ? tile("Leaderboard", "crown", "leaderboard", board.title) : null) : null,
      !tiles && game ? progress() : null,
      !tiles && game ? friendsWhoPlay(game, gs, "row") : null,
      h("div", { id: "cxg-about", tabindex: -1 }, about()),
      game?.id === "horizon" && SQ ? SQ.card() : null, game?.id === "horizon" ? endBanner(id) : null);
    const body = active === "achievements" ? hubAchievements(game, gs, tiles)
      : active === "friends" ? friendsWhoPlay(game, gs, "tiles")
      : active === "leaderboard" ? hubLeaderboard(game)
      : active === "patch-notes" ? patchNotes(game, true) : overview();
    const panelId = "cxg-panel-" + id;
    const bar = h("div.cxg-tabs", { role: "tablist", "aria-label": title },
      ...tabs.map(([key, label]) => h("button.cxg-tab" + (key === active ? ".on" : ""), {
        id: "cxg-" + id + "-" + key, type: "button", role: "tab", "aria-selected": String(active === key),
        "aria-controls": panelId, onclick: () => { if (active !== key) selectTab(key); },
      }, label)));
    const root = h("section.cx.cxg.lx-frame" + (tiles ? ".cxg-tiles" : ".cxg-row"), { "data-cx-game": grp?.id || id },
      h("div.cxg-cover", { "aria-hidden": "true", "data-art": art.art || art.name }, artFor(art, "hero", false)), hero,
      h("div.cxg-content.lx-frame", null, bar,
        h("div.cxg-tabpanel", { id: panelId, role: "tabpanel", "aria-labelledby": "cxg-" + id + "-" + active }, body)));
    root.cxStart = () => root.querySelector(".cxg-start") || root.querySelector(".cxg-choices button, .cxg-tab.on");
    return root;
  }

  function gameView(game, stats, grp) {
    const main = h("section.lx-lib-main.lx-game");
    const gs = gameStats(game.id);
    const mine = stats?.games.find((s) => s.game === game.id) || gs?.me || null;
    const locked = game.state === "soon" && !!game.unlocks;
    const tint = ART_COLOUR[game.art] || (/^#[0-9a-f]{6}$/i.test(game.art || "") ? game.art : null);
    const hero = h("div.lx-hero", { style: tint ? `--lx-tint: ${tint}` : null }, artFor(game, "hero"),
      locked ? h("div.lx-unlock", null, h("span.lx-unlock-label", null, S.icon("clock", 18), "This game will unlock in:"), countdown("span.lx-unlock-time", game, false)) : null);
    const needsInstall = !!game.path && installed.get(game.id) === false;
    const needsUpdate = updateNeeded(game);
    const offered = !needsUpdate && updateOffered(game);
    // UPDATE opens the game page (where the new file is loaded); UPDATE NOW opens the admins' Update link in a new tab.
    const updateUrl = needsUpdate || offered ? BUILDS.updateLink() : null;
    const job = game.path ? jobOf(game.id) : null;
    const play = job ? jobBox(game, ".lx-play-job")
      : needsInstall ? btn("ls-btn.lx-play.lx-install", [S.icon("download", 20), hosted.has(game.id) && partial[game.id] ? "RESUME" : "INSTALL"], () => startInstall(game))
      : needsUpdate ? btn("ls-btn.lx-play.lx-update", [S.icon("download", 20), "UPDATE"], () => startInstall(game))
      : game.path ? h("a.ls-btn.green.lx-play", { href: game.path, title: game.state === "soon" ? "Admins can play before it unlocks for everyone" : null, onclick: (e) => playGame(game, e.currentTarget, e) }, S.icon("play", 20), game.state === "soon" ? "PLAY EARLY" : "PLAY")
      : locked ? h("span.ls-btn.grey.lx-play", { "aria-disabled": "true" }, S.icon("lock", 20), "LOCKED")
      : h("span.ls-btn.grey.lx-play", { "aria-disabled": "true" }, game.state === "soon" ? "COMING SOON" : "NO ACCESS");
    const friendsHere = (core.data?.friends || []).filter((f) => f.game === game.id && f.status !== "offline");
    const ach = gs?.achievements || null;
    const got = ach ? ach.filter((a) => a.at).length : 0;
    // A number under a small label; a placeholder of the same size while it loads (then it fades in).
    // (lx-gstat: the profile page has lx-pstat cells of its own)
    const stat = (key, loading, label, value, extra) => h("div.lx-gstat", null, h("div.lx-gstat-label", { text: label }),
      filled(`${key}:${game.id}`, loading, h("div.lx-gstat-value", null, loading ? skel(".lx-skel-text.lx-gstat-skel") : value, extra)));
    // (a load that failed: no placeholders; the times are known from either answer, else a dash)
    const gsErr = !gs && loadError("game:" + game.id);
    const timeLoading = !mine && !stats && !(loadError("play") && (gs || gsErr));
    const hz = game.id === "horizon" ? cached("hz_status", () => core.api("hz_status", {}, { quiet: true })) : null;
    const statsRow = h("div.lx-gstats", null,
      stat("last", timeLoading, "Last played", mine?.last ? core.ago(mine.last) : stats || gs ? "Never" : "—"),
      stat("time", timeLoading, "Play time", mine?.ms > 0 ? hours(mine.ms) : "—"),
      ach?.length ? stat("ach", false, "Achievements", [h("b", { text: got.toLocaleString() }), h("span.lx-gstat-of", { text: ` / ${ach.length.toLocaleString()}` })],
        h("div.lx-bar", null, h("span", { style: { width: `${(got / ach.length) * 100}%` } })))
        // (an empty bar keeps the card its loaded height)
        : !gs && !gsErr ? stat("ach", true, "Achievements", null, h("div.lx-bar")) : null,
      game.id === "minecraft" ? stat("server", javaServers() == null && !loadError("java_servers"), "Servers you can join",
        h("a.lx-mcserver" + (javaServers() ? ".on" : ""), { href: "#/hosting", title: "Servers that are on and that you can join" }, h("i.lx-mcserver-dot"), javaServers() == null ? "\u2014" : `${javaServers()} online`)) : null,
      game.id === "horizon" ? stat("server", !hz && !loadError("hz_status"), "Horizon Server",
        h("span.lx-mcserver" + (hz?.online ? ".on" : ""), null, h("i.lx-mcserver-dot"), !hz ? "—" : hz.online ? "Online" : "Offline")) : null,
      // Friends in the game right now, as faces (the same row as the other numbers).
      friendsHere.length ? stat("here", false, `${friendsHere.length} friend${friendsHere.length > 1 ? "s" : ""} playing`,
        h("div.lx-face-row", null, ...friendsHere.slice(0, 5).map((f) => profileLink(f.name, avatar(f, 26, f.status))),
          friendsHere.length > 5 ? h("span.lx-face-more", { text: `+${friendsHere.length - 5}` }) : null)) : null);
    // T: a game being fixed: players see the note instead of PLAY; admins may still play.
    const isAdmin = core.boot.admin === "all" || !!core.boot.admin?.length;
    const playShown = game.fixing && !isAdmin ? h("span.ls-btn.grey.lx-play", { "aria-disabled": "true" }, "BEING FIXED") : play;
    const modsButton = extraOf(game) ? h("button.ls-btn.grey.lx-modsbtn" + (game.id === "guitarhero" ? ".fretbtn" : ""), { type: "button", onclick: (e) => openMods(e.currentTarget, game.id) }, S.icon(extraOf(game).icon, 20), h("span", { text: extraOf(game).label.toUpperCase() })) : null;
    const bar = h("div.lx-playbar", null, playShown, modsButton, h("div.lx-playbar-info", null,
      h("div.lx-playbar-name", null, h("span", { text: game.name }), game.tag ? h("span.lx-tag", { text: game.tag }) : null, game.rebuild ? rebuildTag("lx-tag") : null, grp ? groupPicker(grp, game) : null),
      needsUpdate ? (updateUrl
        ? h("div.lx-update-line", null, h("a.lx-update-now", { href: updateUrl, target: "_blank", rel: "noopener noreferrer" }, "UPDATE NOW ↗"), ` build ${game.gameFileBuild} needs a new game file`)
        : h("button.lx-update-line", { type: "button", onclick: () => startInstall(game) }, h("b", { text: "Update needed" }), ` · build ${game.gameFileBuild} needs a new game file`))
      : offered ? (updateUrl
        ? h("div.lx-update-line.opt", null, h("a.lx-update-now", { href: updateUrl, target: "_blank", rel: "noopener noreferrer" }, "GET UPDATE ↗"), ` ${game.optionalUpdate.recommended ? "optional, recommended" : "optional"} · build ${game.optionalUpdate.build}: ${game.optionalUpdate.title}`)
        : h("button.lx-update-line.opt", { type: "button", onclick: () => (hosted.has(game.id) ? INST?.install(game) : loadFileSheet(game)) }, h("b", { text: game.optionalUpdate.recommended ? "Recommended update" : "Update available" }), ` · ${game.optionalUpdate.recommended ? "optional, recommended" : "optional"} · build ${game.optionalUpdate.build}: ${game.optionalUpdate.title}`)) : null,
      locked ? h("div.ls-sub", null, game.path ? "Unlocks for everyone in " : "Unlocks in ", countdown("b", game, false), ` · ${new Date(game.unlocks).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`, game.path ? " · you can play early as an admin" : null)
      : h("div.ls-sub", { text: job ? ""
        : needsInstall ? (hosted.has(game.id)
          ? (partial[game.id] && hostedSize[game.id] ? `Download stopped at ${Math.min(99, Math.floor((partial[game.id] / hostedSize[game.id]) * 100))}% · RESUME carries on from there`
            : hostedSize[game.id] ? `Not installed on this device yet · ${bytes(hostedSize[game.id])} download` : "Not installed on this device yet · downloads from this site")
          : "Not installed on this device yet")
        : needsUpdate ? (hosted.has(game.id) ? "A new build: UPDATE downloads it from this site; your saves stay" : updateUrl ? "Get the new file with UPDATE NOW, then press UPDATE and choose it; your saves stay" : "Press UPDATE and choose the new game file; your saves stay")
        : game.path ? (game.state === "soon" ? "Not released yet · you can play early as an admin" : "Starts right away") : game.state === "soon" ? "Not released yet" : "Ask an admin for access" },
        // (a game file of your own, and the game's settings and saves, are here too)
        game.path && GAME_FILE[game.id] && !job ? h("span.lx-play-more", null,
          !needsInstall || hosted.has(game.id) ? btn("lx-linkbtn", [S.icon("folder", 14), "Load game file"], () => loadFileSheet(game)) : null,
          !needsInstall ? btn("lx-linkbtn", [S.icon("settings", 14), "Settings & saves"], () => optionsSheet(game)) : null) : null)),
      statsRow);
    const about = h("div.lx-about", null);
    // (the Horizon Server's world border, The Sequel: sequel.js)
    if (game.id === "horizon" && SQ) about.append(rise(SQ.card(), 2));
    if (ach?.length || !gs) about.append(rise(achievementsCard(game, ach, gsErr), 2));
    about.append(rise(h("div.lx-card.lx-about-card", null, h("h3", null, S.icon("gamepad", 18), `About ${game.name}`), game.tagline ? h("p.lx-tagline", { text: game.tagline }) : null, game.rebuild ? rebuildNote() : null, ...aboutText(game)), 3));
    about.append(rise(patchNotes(game), 4));
    const right = h("div.lx-lib-right", null, boardOf(game.id) ? rise(boardCard(game), 2) : null, rise(friendsWhoPlay(game, gs), 3));
    // The play card overlaps the bottom of the banner, which fades into the page under it.
    main.append(hero, h("div.lx-game-body", null, rise(bar, 1), FT?.gameLine(game, mine), game.id === "horizon" ? endBanner(game.id) : null, h("div.lx-lib-cols", null, about, right)));
    return main;
  }
  // A group's panel with nothing picked yet: no PLAY, just what sets its games
  // apart, the dropdown, and a button per game that picks it (remembered).
  function groupView(grp, stats) {
    const main = h("section.lx-lib-main.lx-game.lx-group");
    const games = groupGames(grp);
    const lead = games[0];
    const tint = ART_COLOUR[lead.art] || (/^#[0-9a-f]{6}$/i.test(lead.art || "") ? lead.art : null);
    const hero = h("div.lx-hero", { style: tint ? `--lx-tint: ${tint}` : null }, artFor({ ...lead, name: grp.title, art: grp.art || lead.art }, "hero"));
    const one = groupOne(grp);
    const bar = h("div.lx-playbar", null, h("div.lx-playbar-info", null,
      h("div.lx-playbar-name", null, h("span", { text: grp.title }), h("span.lx-tag.lx-count-tag", { text: groupCount(grp) }), groupPicker(grp, null)),
      h("div.ls-sub", { text: `Choose a ${one} to see its PLAY button, updates and patch notes. Your choice is remembered on this device, and you can change it at any time.` })));
    const choose = (g) => { setPick(grp, g.id); go(`#/library/${g.id}`); };
    const cards = h("div.lx-group-cards", null, ...games.map((g, i) => {
      const label = grp.labels?.[g.id] || g.name;
      const mine = stats?.games.find((s) => s.game === g.id);
      // Where this one stands on this device, in the game panel's own words.
      const state = !g.path ? (g.state === "soon" ? "Not released yet" : "Ask an admin for access")
        : installed.get(g.id) === false ? "Not installed on this device yet"
        : updateNeeded(g) ? `Update needed · build ${g.gameFileBuild} needs a new game file`
        : typeof installed.get(g.id) === "number" ? "Installed on this device" : null;
      return rise(h("div.lx-card.lx-group-card", null,
        h("h3", null, artFor(g, "icon"), h("span", { text: label }), g.tag ? h("span.lx-tag", { text: g.tag }) : null, g.rebuild ? rebuildTag("lx-tag") : null, serverTag(grp, g)),
        h("div.lx-group-text", null,
          h("p", { text: grp.about?.[g.id] || g.tagline || "" }),
          grp.best?.[g.id] ? h("p.lx-group-best", null, h("b", { text: "Best for: " }), grp.best[g.id]) : null,
          grp.points?.[g.id]?.length ? h("ul.lx-group-points", null, ...grp.points[g.id].map((t) => h("li", { text: t }))) : null),
        h("div.ls-sub.lx-group-state", { text: [state, mine?.ms > 0 ? `${hours(mine.ms)} played` : null].filter(Boolean).join(" · ") }),
        btn("ls-btn.lx-group-choose", `Choose ${label}`, () => choose(g))), 2 + i);
    }));
    const about = h("div.lx-about", null, cards,
      grp.intro || grp.note || grp.disclaimer ? rise(h("div.lx-card.lx-about-card", null, h("h3", null, S.icon("gamepad", 18), `About ${grp.title}`), grp.intro ? h("p", { text: grp.intro }) : null,
        grp.note ? h("p.ls-sub", { text: grp.note }) : null, grp.disclaimer ? h("p.lx-disclaimer", { text: grp.disclaimer }) : null), 2 + games.length) : null);
    main.append(hero, h("div.lx-game-body", null, rise(bar, 1), h("div.lx-group-page", null, about)));
    return main;
  }
  // The Horizon Server's End stays locked until the owner opens it for the dragon fight
  // (server/hzserver.js, site.hzEnd); the open notice shows for 3 days. Same text as its game
  // page (games/horizon/horizon.js).
  function endBanner(id) {
    if (id !== "horizon") return null;
    const end = core.boot?.site?.hzEnd;
    const where = "the Horizon Server";
    if (!end || (end.open && !(end.since && (core.boot.now || Date.now()) - end.since < 3 * 86_400_000))) return null;
    return h("div.lx-banner.lx-end-banner" + (end.open ? ".open" : ""), { role: "status" }, h("span.lx-banner-ic", null, S.icon(end.open ? "unlock" : "lock", 16)),
      h("span.lx-banner-text", { text: end.open ? `The End is open on ${where}. Go fight the Ender Dragon!`
        : id === "horizon" ? "The End is locked on the Horizon Server until The Deep Nether tier is complete. Once it unlocks, Fellahead will open it to everyone when lots of people are online at once."
        : `The End is locked on ${where}. The Ender Dragon fight is a server event: the End opens when as many people as possible are online.` }));
  }
  // A rebuild (Admin > Game library): the original can't be converted for the
  // browser, so its code was written again; the art and sounds are still the
  // player's own copy.
  function rebuildTag(cls) {
    return h(`span.${cls}.rebuild`, { text: cls === "lx-tag" ? "Rebuild" : "REBUILD",
      title: "Rebuild: the original game's code can't run in a browser, so it was written again from scratch to play the same way. The art, maps and sounds come from your own copy." });
  }
  function rebuildNote() {
    return h("div.lx-rebuild-note", null, h("span.lx-rebuild-ic", null, S.icon("tool", 18)), h("div", null,
      h("b", { text: "This game is a rebuild" }),
      h("p", { text: "The original game's code can't be converted to run in a browser, so it was written again from scratch to play the same way. The art, maps and sounds still come from your own copy of the game, and a few small details may feel slightly different from the original." })));
  }
  // The longer description on a game's page (under its tagline): what the game is and how it plays,
  // plus what players need to know (saves, playing with friends, what's missing). How a game was
  // made to run here stays out of it (the user, 2026-11-26).
  const ABOUT = {
    minecraft: "Explore an endless world of blocks: mine for resources, craft tools and armor, build anything you can imagine and survive the night when the monsters come out. Play Survival, Creative or Hardcore, travel to the Nether and the End, and take on the Ender Dragon. Your worlds are saved in this browser. Press your social hotkey in game to chat, call and invite friends, and your advancements count as achievements here.",
    horizon: "Minecraft with The Sequel's mods built in, made for the Horizon Server: Quark, Applied Energistics 2, Sophisticated Backpacks, SecurityCraft, JEI and more. Play single player, or join the Horizon Server under your MC-Web name and work through The Sequel's ages with everyone else.",
    gardendless: "The fan-made remake of Plants vs. Zombies 2. Travel through time with Crazy Dave and defend your lawn across worlds like Ancient Egypt, Pirate Seas and the Wild West: plant sunflowers for sun, build up your defences lane by lane and stop every wave of zombies before they reach the house. It runs on Chromebooks too, and each account keeps its own save.",
    terraria: "Dig, fight, explore and build in a huge 2D world. Mine your way down through caves and the underworld, craft hundreds of weapons, tools and pieces of armor, build homes for the townsfolk who move in, and take on bosses from the Eye of Cthulhu to the Moon Lord. Characters and worlds are saved in this browser, separately for each account, and Host & Play gives you a world code friends can join with.",
    gettingoverit: "A man in a pot, a sledgehammer and a mountain made of junk. You move only by swinging the hammer with the mouse, hooking it on rocks, furniture and pipes to haul yourself up, while the game's maker talks you through every climb and every fall. One slip can send you back to where you started. Your climb is saved in this browser, separately for each account, and reaching the top puts your time on the fastest-climbs board under your username.",
    amongus: "Crewmates fix the ship by doing tasks while the impostors among them sabotage and pick them off one by one. Find a body or call an emergency meeting to talk it out and vote someone off, before the impostors win. Play The Skeld, MIRA HQ or Polus with 4 to 15 friends: one hosts and the others join with the invite code. Only the free hats, visors and skins are there.",
    stardew: "You've inherited your grandfather's old farm plot in Stardew Valley. Clear the land, grow crops through the seasons, raise animals, fish, explore the mines and get to know the people of Pelican Town, maybe even marry one of them, while you bring the old Community Center back to life. Farms are saved in this browser, separately for each account, and you can bring farms over from the PC game. Co-op works with friends on the site: build cabins, and they join with your farm code. There's no music in this version (sound effects and ambience stay).",
    brotato: "You're a potato, the only survivor of a crash on an alien planet, holding up to six weapons at once. Survive wave after wave of aliens, pick up materials, then spend them in the shop between waves on weapons and items that stack into wild builds. Dozens of characters each change how a run plays. Runs and unlocks are saved in this browser, separately for each account. Single player.",
    escapists2: "You're a prisoner, and you're getting out. Fit in with the daily routine (roll call, meals, jobs) while you craft tools, dig tunnels, steal keys and pick up disguises, then make your break without the guards catching on. Every prison is a different puzzle with more than one way out. Your prisons are saved in this browser, separately for each account. Single player, with no sound; paid DLC prisons are only there if you own them.",
    peak: "You're a lost scout stranded on a mysterious island, and the only way off is up the mountain in the middle of it. Climb, manage your stamina, find food, use ropes and pitons, and survive the cold, the heat and everything else the mountain throws at you. Every day the mountain changes. Your progress is saved in this browser, separately for each account. Single player in the browser: there is no online play here.",
    balatro: "The poker roguelike. Play poker hands to score chips and beat each blind, then spend your money in the shop on Jokers that bend the rules of scoring, plus Tarot, Planet and Spectral cards that reshape your deck. Find the combination that breaks the game wide open, then push it through tougher decks and stakes. Your profiles and runs are saved in this browser, separately for each account. Single player.",
    landlord: "A slot machine is all that stands between you and eviction. Every spin pays out from the symbols you've added to your machine, and every few spins your landlord wants a bigger rent. Pick new symbols and items that feed off each other, and build a machine strong enough to pay the rent every time. Your runs and unlocks are saved in this browser, separately for each account. Single player.",
    badpiggies: "Build cars, planes and stranger machines from crates, wheels, fans, balloons and TNT, then ride them to the goal. Collect the stars along the way, hunt for the hidden skulls and statues, and try anything you like in the sandbox levels. Your progress is saved in this browser, separately for each account.",
    guitarhero: "A rhythm game: hit the notes as they come down the highway, on a keyboard or a gamepad. Add your own Clone Hero or Rock Band songs. It is a browser build of YARG, an open source game.",
    domekeeper: "Your dome stands alone on a hostile planet. Between attacks, dig down into the rock beneath it for iron, water and cobalt and carry them back up; when the next wave of monsters arrives, get back to the dome and defend it. Spend what you mine on upgrades for the dome, its weapons and your drill. Your saves are kept in this browser, separately for each account. Single player.",
    cookieclicker: "Click the big cookie. Then hire grandmas, plant cookie farms, open factories and portals, and keep going until you're baking more cookies a second than there are atoms in the universe. Hundreds of upgrades and achievements, the garden, the stock market, the pantheon and the grimoire, and ascension when it's time to start again even stronger. Full sound and music, and your bakery is saved in this browser, separately for each account.",
    henrystickmin: "All six Henry Stickmin games in one: Breaking the Bank, Escaping the Prison, Stealing the Diamond, Infiltrating the Airship, Fleeing the Complex and Completing the Mission. At every moment you pick what Henry does next from a handful of options, and most of them go hilariously wrong. Find every fail, every path and every ending. Your saves are kept in this browser, separately for each account. Single player.",
    btd6: "Pop every bloon before it gets through. Place monkey towers along the track, upgrade each one down its paths, and bring in heroes to turn the tide as the rounds get harder and the bloons get tougher. Your progress is saved in this browser, separately for each account.",
    fnaf1: "You're the night guard at Freddy Fazbear's Pizza, and the animatronics wander the building after dark. Watch them on the cameras, shut the doors when they get close and keep an eye on your power, because when it runs out, the doors open. Last from midnight to 6 AM for five nights, and more if you dare. Your progress is saved in this browser, separately for each account.",
    fnaf2: "A new, family-friendly Freddy Fazbear's Pizza, and no doors this time. Put on the empty Freddy head to fool the animatronics, use your flashlight on the dark hallway, and keep the music box wound so the Puppet stays put. Your progress is saved in this browser, separately for each account.",
    fnaf3: "Thirty years after the pizzeria closed, Fazbear's Fright is a horror attraction, and one real animatronic is somewhere inside. Track Springtrap through the cameras and vents, lure him away with sounds, and reboot the systems that keep failing while the phantoms try to get in your way. Your progress is saved in this browser, separately for each account.",
    fnaf4: "You're a child, alone in a bedroom at night. Listen at the doors for breathing before you dare to use the flashlight, check the closet and the bed behind you, and keep the nightmare animatronics away until 6 AM. Your progress is saved in this browser, separately for each account.",
    fnaf4he: "FNAF 4's Halloween update as its own game: the same nights in the bedroom, with Halloween nightmares like Jack-O-Bonnie, Jack-O-Chica, Nightmare Balloon Boy and Nightmare Mangle. Your progress is saved in this browser, separately for each account.",
    fnafworld: "The FNAF role-playing game. Build a party of animatronics from across the series, explore a bright overworld, and fight in turn-based battles with chips and bytes backing you up. Find the secrets and the different endings. Your progress is saved in this browser, separately for each account.",
    fnafsl: "You're a technician at Circus Baby's Entertainment and Rental, working nights in the facility under the ground. Each night brings a different job, given to you by a cheerful computer voice, and Circus Baby, Ballora and the Funtimes are never far away. Your progress is saved in this browser, separately for each account.",
    fnafucn: "Fifty animatronics from across the series, and you choose who comes and how hard each one plays. Doors, vents, a heater, a fan and a power generator all compete for your attention in the office as you try to survive the night. Your progress is saved in this browser, separately for each account.",
    angrybirds: "The pigs stole the birds' eggs, and the birds want them back. Fling them from the slingshot at the pigs' towers of wood, glass and stone, and use each bird's own power: Blue splits into three, Chuck speeds up, Bomb explodes and Matilda drops an egg. Pop every pig in as few birds as you can to earn all three stars. Your levels, stars and scores are saved in this browser, separately for each account.",
    angrybirdsspace: "Angry Birds in space. Planets pull your shots into curves and outside their gravity the birds fly in straight lines forever, so every level is a new puzzle in orbit. New birds like the Ice Bird join the flock, with secret levels hidden all over the galaxy. Your levels, stars and scores are saved in this browser, separately for each account.",
    angrybirdsstarwars: "The original Star Wars trilogy, Angry Birds style. Red swings a lightsaber, Obi-Wan uses the Force, Han Solo fires a blaster, and the pigs are stormtroopers. Fight from Tatooine to the Death Star, Hoth and Cloud City. Your levels, stars and scores are saved in this browser, separately for each account.",
    angrybirdsstarwars2: "The Star Wars prequels, Angry Birds style, and this time you can switch sides: play as the birds with the Jedi, or join the Pork Side and fling the pigs instead. Your levels, stars and scores are saved in this browser, separately for each account.",
    angrybirdsgo: "Downhill kart racing on Piggy Island. Pull back the slingshot to launch your kart, race the birds and pigs down winding tracks, set off your character's special power at the right moment, and upgrade your karts to go faster. Your progress is saved in this browser, separately for each account.",
  };
  const DISCLAIMER = {
    minecraft: "NOT AN OFFICIAL MINECRAFT PRODUCT OR SERVICE. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.",
    horizon: "NOT AN OFFICIAL MINECRAFT PRODUCT OR SERVICE. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.",
    gardendless: "PVZ2 GARDENDLESS IS A FAN GAME BY ITS OWN DEVELOPERS. NOT AFFILIATED WITH OR APPROVED BY ELECTRONIC ARTS OR POPCAP GAMES.",
    terraria: "NOT AN OFFICIAL TERRARIA PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH RE-LOGIC.",
    gettingoverit: "NOT AN OFFICIAL GETTING OVER IT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH BENNETT FODDY.",
    amongus: "NOT AN OFFICIAL AMONG US PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH INNERSLOTH.",
    stardew: "NOT AN OFFICIAL STARDEW VALLEY PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH CONCERNEDAPE.",
    brotato: "NOT AN OFFICIAL BROTATO PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH BLOBFISH.",
    escapists2: "NOT AN OFFICIAL THE ESCAPISTS 2 PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH TEAM17 OR MOULDY TOOTHBRUSH GAMES.",
    peak: "NOT AN OFFICIAL PEAK PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH AGGRO CRAB OR LANDFALL.",
    balatro: "NOT AN OFFICIAL BALATRO PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH LOCALTHUNK OR PLAYSTACK.",
    landlord: "NOT AN OFFICIAL LUCK BE A LANDLORD PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH TRAMPOLINE TALES.",
    badpiggies: "NOT AN OFFICIAL BAD PIGGIES PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH ROVIO ENTERTAINMENT.",
    guitarhero: "NOT AN OFFICIAL YARG PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH YARC.",
    domekeeper: "NOT AN OFFICIAL DOME KEEPER PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH BIPPINBITS OR RAW FURY.",
    cookieclicker: "NOT AN OFFICIAL COOKIE CLICKER PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH ORTEIL OR DASHNET.",
    henrystickmin: "NOT AN OFFICIAL HENRY STICKMIN PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH PUFFBALLSUNITED OR INNERSLOTH.",
  };
  for (const id of ["fnaf1", "fnaf2", "fnaf3", "fnaf4", "fnaf4he", "fnafworld", "fnafsl", "fnafucn"]) DISCLAIMER[id] = "NOT AN OFFICIAL FIVE NIGHTS AT FREDDY'S PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH SCOTT CAWTHON.";
  for (const id of ["angrybirds", "angrybirdsspace", "angrybirdsstarwars", "angrybirdsstarwars2", "angrybirdsgo"]) DISCLAIMER[id] = "NOT AN OFFICIAL ANGRY BIRDS PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH ROVIO ENTERTAINMENT.";
  function aboutText(game) {
    const out = [];
    if (ABOUT[game.id]) out.push(h("p.ls-sub", { text: ABOUT[game.id] }));
    if (DISCLAIMER[game.id]) out.push(h("p.lx-disclaimer", { text: DISCLAIMER[game.id] }));
    return out;
  }

  // Achievements on a game's page: progress, the latest unlocks, the next few to get.
  function achievementsCard(game, ach, err) {
    const card = h("div.lx-card.lx-ach-card");
    // ("View all" is there from the start, so the head doesn't change when the badges come)
    card.append(h("div.lx-card-head", null, h("h3", null, S.icon("trophy", 18), "Achievements"), h("span.ls-grow"),
      h("a.ls-btn.small.grey", { href: `#/library/${game.id}/achievements` }, "View all")));
    const body = filled("achcard:" + game.id, !ach && !err, h("div.lx-rows"));
    card.append(body);
    // The placeholder has the same parts as the card most games show: the count, the bar and two rows of badges.
    const sect = (text) => h("div.ls-sect", { text });
    if (!ach && err) { body.append(errorState("Couldn't load the achievements", err, retryLoad("game:" + game.id))); return card; }
    if (!ach) {
      body.append(h("div.lx-ach-progress", { "aria-hidden": "true" }, h("div.lx-ach-count", null, skel(".lx-skel-text.lx-ach-skel")), skel(".lx-skel-bar")),
        ...[0, 1].flatMap(() => [skel(".lx-skel-sect"), h("div.lx-ach-row", null, ...Array.from({ length: 10 }, () => skel(".lx-skel-ic")))]));
      return card;
    }
    const got = ach.filter((a) => a.at).sort((a, b) => b.at - a.at);
    const pct = Math.round((got.length / ach.length) * 100);
    body.append(h("div.lx-ach-progress", null, h("div.lx-ach-count", null, h("b", { text: got.length.toLocaleString() }), h("span", { text: ` of ${ach.length.toLocaleString()} unlocked` }), h("span.ls-grow"), h("span.lx-ach-pct", { text: `${pct}%` })),
      h("div.lx-bar.big", null, h("span", { style: { width: `${(got.length / ach.length) * 100}%` } }))));
    const tip = (a, locked) => (locked && a.hidden ? "Hidden achievement" : `${a.name}: ${a.descr}`) + ` · ${S.ach.pctText(a.pct)} of players`;
    if (got.length) {
      body.append(sect("Latest"), h("div.lx-ach-row", null, ...got.slice(0, 10).map((a) => h("span.lx-ach-cell", { title: tip(a) }, S.ach.icon(a, 46)))));
    }
    const next = ach.filter((a) => !a.at).sort((a, b) => b.pct - a.pct).slice(0, 10);
    if (next.length) body.append(sect("Locked · most players have these"), h("div.lx-ach-row.lx-ach-next", null, ...next.map((a) => h("span.lx-ach-cell", { title: tip(a, true) }, S.ach.icon(a, 46, true)))));
    return card;
  }

  // Every achievement of a game, Steam-style: unlocked first, then by rarity.
  let achievementGame;
  let achFilter = "all";
  let achQuery = "";
  function achievementsView(game) {
    if (achievementGame !== game.id) {
      achievementGame = game.id;
      achFilter = "all";
      achQuery = "";
    }
    const main = h("section.lx-lib-main");
    const gs = gameStats(game.id);
    main.append(h("div.lx-hero.lx-hero-slim", null, artFor(game, "banner")));
    const pane = h("div.lx-ach-page");
    main.append(pane);
    pane.append(h("a.lx-back", { href: `#/library/${game.id}` }, S.icon("chevronLeft", 16), game.name));
    // A failed load: the error card with Try again (the cache tries again on its own as well).
    const err = !gs && loadError("game:" + game.id);
    if (err) { pane.append(errorState("Couldn't load the achievements", err, retryLoad("game:" + game.id))); return main; }
    // Loading: the summary card, the filter row and the list's cards, in their final shapes.
    if (!gs) {
      pane.append(h("div.lx-ach-hero.lx-ach-hero-skel", { "aria-busy": "true", "aria-label": "Loading achievements" }, skel(".lx-skel-ring"),
        h("div.ls-grow", null, skel(".lx-skel-l1"), skel(".lx-skel-l2"), skel(".lx-skel-l2")), h("div.lx-ach-tiers", null, ...[0, 1, 2, 3].map(() => skel(".lx-skel-tier")))),
        h("div.lx-ach-tools", { "aria-hidden": "true" }, skel(".lx-skel-seg"), h("span.ls-grow"), skel(".lx-skel-search")),
        h("div.lx-ach-list", { "aria-hidden": "true" }, ...Array.from({ length: 6 }, () => skel(".lx-skel-ach"))));
      return main;
    }
    const ach = gs.achievements;
    const got = ach.filter((a) => a.at);
    // The summary: a ring with how much is done, the latest unlock, and the unlocks by rarity.
    const pct = ach.length ? (got.length / ach.length) * 100 : 0;
    const latest = got.reduce((x, a) => (!x || a.at > x.at ? a : x), null);
    const byTier = { ultra: 0, rare: 0, uncommon: 0, common: 0 };
    for (const a of got) byTier[S.ach.tier(a.rp ?? a.pct)]++;
    const ring = h("div.lx-ring" + (ach.length && got.length === ach.length ? ".done" : ""), { style: `--p: ${pct.toFixed(2)}`, role: "img", "aria-label": `${Math.floor(pct)}% unlocked` },
      h("i.lx-ring-track"), h("div.lx-ring-text", null, h("b", { text: `${Math.floor(pct)}%` }), h("span", { text: `${got.length} / ${ach.length}` })));
    pane.append(h("div.lx-ach-hero", null, ring,
      h("div.ls-grow.lx-ach-hero-id", null,
        h("div.lx-ach-hero-game", null, artFor(game, "icon"), h("span", { text: game.name })),
        h("h2", { text: "Achievements" }),
        h("div.ls-sub", { text: `${got.length} of ${ach.length} unlocked · rarity is the share of the ${gs.players} player${gs.players === 1 ? "" : "s"} here who have each one` }),
        latest ? h("div.lx-ach-latest", null, S.ach.icon(latest, 22), h("span.ls-ell", null, "Latest: ", h("b", { text: latest.name }), ` · ${core.ago(latest.at)}`)) : null),
      h("div.lx-ach-tiers", null, ...["ultra", "rare", "uncommon", "common"].map((t) => h("div.lx-ach-tier.t-" + t + (byTier[t] ? "" : ".none"), null,
        h("b", { text: String(byTier[t]) }), h("span", { text: S.ach.TIER_LABEL[t] }))))));
    const counts = { all: ach.length, got: got.length, locked: ach.length - got.length };
    const seg = h("div.ls-seg", null, ...[["all", "All"], ["got", "Unlocked"], ["locked", "Locked"]].map(([k, l]) =>
      btn("ls-seg-btn" + (achFilter === k ? ".on" : ""), [l, h("span.lx-seg-n", { text: String(counts[k]) })], () => { achFilter = k; render(); })));
    // Typing filters the list in place (a full repaint would take the focus away).
    const search = h("input.ls-input.lx-ach-search", { type: "search", placeholder: "Search achievements", "aria-label": "Search achievements", value: achQuery, oninput: (e) => { achQuery = e.target.value; paint(false); } });
    pane.append(h("div.lx-ach-tools", null, seg, h("span.ls-grow"), search));
    const list = h("div.lx-ach-list");
    pane.append(list);
    const item = (a, i, animate) => {
      const hide = !a.at && a.hidden;
      const t = S.ach.tier(a.rp ?? a.pct);
      const at = a.at ? new Date(a.at) : null;
      const el = h("div.lx-ach-item.t-" + t + (a.at ? ".got" : ""), null, S.ach.icon(a, 56, !a.at),
        h("div.ls-grow", null, h("div.lx-ach-name", { text: hide ? "Hidden achievement" : a.name }), h("div.ls-sub.lx-ach-descr", { text: hide ? "Keep playing to find out." : a.descr }),
          at ? h("div.lx-ach-when", { title: at.toLocaleString() }, S.icon("check", 13), `Unlocked ${at.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}`) : null),
        h("div.lx-ach-rarity.t-" + t, null, h("div.lx-rarity.t-" + t, { text: `${S.ach.pctText(a.pct)}` }), h("div.lx-bar.thin", null, h("span", { style: { width: `${Math.max(2, a.pct)}%` } })),
          h("div.lx-rarity-pill.t-" + t, { text: S.ach.TIER_LABEL[t] })));
      return animate ? rise(el, Math.min(i, 12)) : el;
    };
    // Unlocked (newest first), then locked (the ones most players have first).
    const paint = (animate) => {
      const q = achQuery.trim().toLowerCase();
      const match = (a) => !q || (!(a.hidden && !a.at) && `${a.name} ${a.descr || ""}`.toLowerCase().includes(q));
      list.replaceChildren();
      let i = 0;
      const section = (title, items) => {
        if (!items.length) return;
        list.append(h("div.lx-ach-sect", null, h("span", { text: title }), h("span.lx-seg-n", { text: String(items.length) })));
        for (const a of items) list.append(item(a, i++, animate));
      };
      if (achFilter !== "locked") section("Unlocked", got.filter(match).sort((a, b) => b.at - a.at));
      if (achFilter !== "got") section("Locked", ach.filter((a) => !a.at && match(a)).sort((a, b) => b.pct - a.pct));
      if (!list.children.length) list.append(q ? emptyState("search", `No achievements match "${achQuery.trim()}"`, "Try another word, or clear the search.")
        : achFilter === "got" ? emptyState("lock", "None unlocked yet", `Play ${game.name} and they show up here as you get them.`)
        : emptyState("trophy", "You've unlocked every one", "Nothing left to get. Well played!"));
      if (!i && q) list.append(btn("ls-btn.grey", "Clear search", () => {
        search.value = achQuery = "";
        paint(false);
        search.focus();
      }));
    };
    paint(true);
    return main;
  }

  // Friends who've launched this game before; the ones playing now first. The
  // first few show (the column stays in view as the page scrolls); the rest open with Show all.
  const FWP_SHOWN = 6;
  // ---- leaderboards: the games that keep one show it here, not on their (play-only) pages ----
  /** 1:23.45 / 1:02:03.45 (Getting Over It's clock) */
  const climbClock = (ms) => {
    const cs = Math.floor(ms / 10) % 100, s = Math.floor(ms / 1000) % 60, m = Math.floor(ms / 60000) % 60, hr = Math.floor(ms / 3600000);
    return hr ? `${hr}:${pad2(m)}:${pad2(s)}.${pad2(cs)}` : `${m}:${pad2(s)}.${pad2(cs)}`;
  };
  const cookieCount = (n) => (n < 1e15 ? n.toLocaleString() : n.toExponential(4));
  const BOARDS = {
    cookieclicker: { title: "Most Cookies", api: "cookies_board", body: {}, about: "all-time cookies, past ascensions included",
      score: (r) => cookieCount(r.cookies), sub: () => "All-time cookies, past ascensions included",
      none: "Bake cookies to get on the board.", empty: "No one has baked any cookies yet." },
    gettingoverit: { title: "Fastest climbs", api: "times_board", body: { game: "gettingoverit" }, about: "each player's best time to the top",
      score: (r) => climbClock(r.ms), sub: (r) => `${r.runs} climb${r.runs === 1 ? "" : "s"} to the top`,
      none: "Reach the top to get on the board.", empty: "No one has reached the top yet. Be the first." },
  };
  // The Angry Birds Collection: each player's best total, from the game's own save (server/times.js).
  for (const id of ["angrybirds", "angrybirdsspace", "angrybirdsstarwars", "angrybirdsstarwars2", "angrybirdsgo"]) {
    const go = id === "angrybirdsgo";
    const about = go ? "each player's total score, as the game counts it" : "each player's best score on every level, added up";
    const sub = go ? "Total score" : "Best score on every level, added up";
    BOARDS[id] = { title: "High scores", api: "scores_board", body: { game: id }, about, score: (r) => r.score.toLocaleString(), sub: () => sub,
      none: go ? "Score in a race to get on the board." : "Finish a level to get on the board.", empty: "No scores yet. Be the first." };
  }
  BOARDS.badpiggies = { title: "Most stars", api: "scores_board", body: { game: "badpiggies" }, about: "stars from every level, added up",
    score: (r) => `${r.score.toLocaleString()} star${r.score === 1 ? "" : "s"}`, sub: () => "Stars from every level",
    none: "Earn a star to get on the board.", empty: "No one has earned a star yet. Be the first." };
  const casinoMetrics = {
    net: ["Total winnings", "chips won minus chips bet"],
    best: ["Biggest win", "largest single win"],
    wins: ["Rounds won", "number of winning rounds"],
    chips: ["Chips", "regular wallet across all casino games"],
  };
  function casinoBoard(game, by, unlimited) {
    const [title, about] = casinoMetrics[by];
    return { title, about, api: "casino_board", body: { game, by, unlimited },
      score: (r) => BigInt(r.score).toLocaleString() + (by === "wins" ? (r.score === 1 ? " win" : " wins") : " chips"),
      sub: (r) => by === "chips" ? "" : r.hands.toLocaleString() + (r.hands === 1 ? " round played" : " rounds played"),
      none: by === "chips" ? "Open the regular casino to get a wallet." : "Play a round to get on the board.",
      empty: "No results on this board yet." };
  }
  for (const id of ["blackjack", "holdem", "roulette"]) BOARDS[id] = casinoBoard(id, "net", false);
  function boardPicker(id) {
    const { api, body } = BOARDS[id];
    if (api !== "casino_board") return null;
    const choose = (by, unlimited) => {
      BOARDS[id] = casinoBoard(id, by, unlimited);
      render();
    };
    return h("div.lx-casino-picker", null,
      h("select.ls-input", { "aria-label": "Casino leaderboard mode", onchange: (e) =>
        choose(body.by === "chips" ? "net" : body.by, e.target.value === "Unlimited") },
        ...["Regular", "Unlimited"].map((label) => h("option", { value: label, selected: body.unlimited === (label === "Unlimited"), text: label }))),
      h("select.ls-input", { "aria-label": "Rank players by", onchange: (e) => choose(e.target.value, body.unlimited) },
        ...Object.entries(casinoMetrics).filter(([key]) => !body.unlimited || key !== "chips")
          .map(([key, [label]]) => h("option", { value: key, selected: key === body.by, text: label }))));
  }
  const boardOf = (id) => BOARDS[id] || null;
  function boardKey(id) {
    const b = BOARDS[id];
    return "board:" + id + (b?.api === "casino_board" ? ":" + b.body.unlimited + ":" + b.body.by : "");
  }
  function boardData(id) {
    const b = BOARDS[id];
    return b ? cached(boardKey(id), () => core.api(b.api, b.body)) : null;
  }
  function moreScores(id, data) {
    if (!data.more || BOARDS[id].api !== "casino_board") return null;
    const key = boardKey(id), board = BOARDS[id];
    return btn("ls-btn.grey", "Show more", async (event) => {
      if (data.loading) return;
      const button = event.currentTarget;
      data.loading = button.disabled = true;
      button.textContent = "Loading…";
      try {
        const next = await core.api(board.api, { ...board.body, offset: data.top.length });
        if (cache.get(key)?.data !== data) return;
        data.top.push(...next.top);
        data.more = next.more;
        if (key === boardKey(id)) render();
      } catch (e) { toast(e.message, true); }
      finally {
        data.loading = button.disabled = false;
        button.textContent = "Show more";
      }
    });
  }
  /** For the console's card: what's loaded already (and starts the load). */
  const peekBoard = (id) => boardData(id);
  const canModerate = () => core.boot?.admin === "all" || (Array.isArray(core.boot?.admin) && core.boot.admin.includes("leaderboards"));
  async function removeFromBoard(game, name) {
    const b = BOARDS[game.id];
    if (b.api === "casino_board") {
      const { unlimited } = b.body;
      if (!(await S.manage.confirm(`Remove ${name}'s results?`, `Clears all ${unlimited ? "Unlimited" : "Regular"} ${game.name} scores for this player.`, { ok: "Remove", danger: true }))) return;
      try {
        await core.api("casino_remove_score", { game: game.id, name, unlimited });
        dropCache(`board:${game.id}:${unlimited}:`);
        render();
      } catch (e) { toast(e.message, true); }
      return;
    }
    if (!(await S.manage.confirm(`Take ${name} off ${b.title}?`, "Their score comes off the board. They get back on by playing again.", { ok: "Remove", danger: true }))) return;
    try {
      const data = await core.api("admin_times_remove", { game: game.id, name });
      cache.set(boardKey(game.id), { data, until: Date.now() + STATS_TTL_MS, busy: false, error: null, fails: 0 });
      toast(`${name} is off the board.`);
      render();
    } catch (e) { toast(e.message, true); }
  }
  function boardRow(game, r, { big = false, mod = false } = {}) {
    const b = BOARDS[game.id];
    const me = r.name === core.boot?.me?.name;
    return h("div.lx-lb-row" + (me ? ".me" : "") + (r.rank <= 3 ? `.top.p${r.rank}` : ""), null,
      h("span.lx-lb-rank", { text: String(r.rank) }),
      profileLink(r.name, avatar({ name: r.name, avatar: r.avatar }, big ? 36 : 30)),
      h("div.ls-grow.ls-ell", null, h("div.ls-ell", null, profileLink(r.name, h("b", { text: S.shownEl ? S.shownEl(r.name) : r.name })), me ? h("span.lx-lb-you", { text: "You" }) : null),
        big && b.sub(r) ? h("div.ls-sub.ls-ell", { text: b.sub(r) + (r.at && (b.api !== "casino_board" || b.body.by === "best") ? ` · best on ${dayText(r.at)}` : "") }) : null),
      h("span.lx-lb-score", { text: b.score(r) }),
      (b.api === "casino_board" ? big && core.boot?.me?.id === 1 && b.body.by !== "chips" : mod) ? btn("ls-btn.small.grey", "Remove", () => removeFromBoard(game, r.name)) : null);
  }
  const myBoardLine = (game, data) => {
    const b = BOARDS[game.id], mine = data?.me;
    return mine ? h("div.lx-lb-mine", null, h("span.lx-lb-mine-rank", null, "#", h("b", { text: String(mine.rank) })),
      h("div.ls-grow", null, h("div.ls-sub", { text: b.api === "casino_board" ? "Your score" : "Your best" }), h("b.lx-lb-mine-score", { text: b.score(mine) })))
      : h("div.lx-lb-mine.none", null, S.icon("trophy", 18), h("span", { text: b.none }));
  };
  /** The game view's card: your place and the top five, with View all. */
  function boardCard(game) {
    const b = BOARDS[game.id];
    const data = boardData(game.id);
    const err = !data && loadError(boardKey(game.id));
    const card = h("div.lx-card.lx-lb-card", null, h("div.lx-card-head", null, h("h3", null, S.icon("crown", 18), b.title), h("span.ls-grow"),
      h("a.ls-btn.small.grey", { href: `#/library/${game.id}/leaderboard` }, "View all")));
    const body = filled("lb:" + game.id, !data && !err, h("div.lx-rows"));
    const picker = boardPicker(game.id);
    if (picker) card.append(picker);
    card.append(body);
    if (err) { body.append(errorState("Couldn't load the leaderboard", err, retryLoad(boardKey(game.id)))); return card; }
    if (!data) { body.append(...personSkel(5)); return card; }
    if (core.boot?.me) body.append(myBoardLine(game, data));
    if (!data.top?.length) body.append(emptyState("crown", "Nobody yet", b.empty));
    else body.append(...data.top.slice(0, 5).map((r) => boardRow(game, r)));
    return card;
  }
  /** #/library/<id>/leaderboard: the whole board (admins can take scores off). */
  function leaderboardView(game) {
    const b = BOARDS[game.id];
    const main = h("section.lx-lib-main");
    main.append(h("div.lx-hero.lx-hero-slim", null, artFor(game, "banner")));
    const pane = h("div.lx-ach-page.lx-lb-page");
    main.append(pane);
    pane.append(h("a.lx-back", { href: `#/library/${game.id}` }, S.icon("chevronLeft", 16), game.name));
    const picker = boardPicker(game.id);
    if (picker) pane.append(picker);
    const data = boardData(game.id);
    const err = !data && loadError(boardKey(game.id));
    if (err) { pane.append(errorState("Couldn't load the leaderboard", err, retryLoad(boardKey(game.id)))); return main; }
    if (!data) { pane.append(h("div.lx-card", { "aria-busy": "true" }, ...personSkel(8))); return main; }
    const top = data.top || [];
    pane.append(h("div.lx-lb-hero", null,
      h("div.ls-grow", null, h("div.lx-ach-hero-game", null, artFor(game, "icon"), h("span", { text: game.name })),
        h("h2", { text: b.title }),
        h("div.ls-sub", { text: top.length ? `${top.length.toLocaleString()}${data.more ? "+" : ""} player${top.length === 1 ? "" : "s"} on the board · ${b.about}` : b.empty })),
      core.boot?.me ? myBoardLine(game, data) : null));
    if (top.length) {
      // The top three stand on a podium; everyone after them in a list.
      const podium = h("div.lx-lb-podium", null, ...[1, 0, 2].map((n) => top[n]).filter(Boolean).map((r) =>
        h("div.lx-lb-step.p" + r.rank, null, profileLink(r.name, avatar({ name: r.name, avatar: r.avatar }, r.rank === 1 ? 72 : 58)),
          h("b.ls-ell", null, profileLink(r.name, h("span", { text: S.shownEl ? S.shownEl(r.name) : r.name }))),
          h("span.lx-lb-score", { text: b.score(r) }),
          h("div.lx-lb-block", null, h("span", { text: String(r.rank) })))));
      pane.append(podium, h("div.lx-card.lx-lb-list", null, h("div.lx-rows", null, ...top.map((r) => boardRow(game, r, { big: true, mod: canModerate() })))));
      const more = moreScores(game.id, data);
      if (more) pane.append(more);
    }
    return main;
  }

  const fwpAll = new Set();
  function friendsWhoPlay(game, gs, layout) {
    const card = h("div.lx-card.lx-friend-activity", null, h("div.lx-card-head", null, h("h3", null, S.icon("users", 18), "Friends who play"), gs?.friends.length ? countPill(gs.friends.length) : null));
    const err = !gs && loadError("game:" + game.id);
    const body = filled("fwp:" + game.id, !gs && !err, h(layout ? "div.cxg-friend-list" : "div.lx-rows"));
    if (layout) {
      card.classList.add("cxg-panel", "cxg-friends");
    }
    card.append(body);
    if (err) { body.append(errorState("Couldn't load your friends here", err, retryLoad("game:" + game.id))); return card; }
    if (!gs) { body.append(...personSkel(4)); return card; }
    const live = new Map((core.data?.friends || []).map((f) => [f.name, f]));
    // (in it now first, then by hours)
    const rows = gs.friends.map((f) => ({ ...f, ...(live.get(f.name) || {}) }))
      .sort((a, b) => ((b.game === game.id && b.status !== "offline") - (a.game === game.id && a.status !== "offline")) || (b.ms || 0) - (a.ms || 0));
    if (!rows.length && !layout) card.classList.add("lx-fwp-empty");
    if (!rows.length) body.append(layout ? h("p", { text: "None of your friends have played this yet." })
      : emptyState("users", "No friends here yet", `None of your friends have played ${game.name} yet.`));
    const nowCount = rows.filter((f) => f.game === game.id && f.status !== "offline").length;
    // (how many have played is the count by the title; how many are in it now goes here)
    if (nowCount) body.append(h("div.lx-fwp-sum", null, h("span.lx-online-dot"), `${nowCount} playing now`));
    const all = fwpAll.has(game.id) || rows.length <= FWP_SHOWN + 1;
    for (const f of all ? rows : rows.slice(0, FWP_SHOWN)) {
      const now = f.game === game.id && f.status !== "offline";
      body.append(h("div.ls-friend-row.lx-fwp" + (now ? ".now" : ""), null, profileLink(f.name, avatar(f, layout ? 64 : 34, f.status)),
        h("div.ls-grow.ls-ell", null, h("div", null, profileLink(f.name, h("b", { text: S.shownEl(f.name) })), ...S.nametags(f.name, { max: 6 })),
          h("div.ls-sub.ls-ell", { text: now ? S.ui.helpers.statusText(f) : `Last played ${core.ago(f.played)}` })),
        now && f.worldCode && game.path ? btn("ls-btn.small.green", "Join", () => S.ui.joinWorld(f.name, f.worldCode, game.id))
          : f.ms > 0 ? h("div.lx-fwp-hrs", null, h("b", { text: hours(f.ms) }), h("span.ls-sub", { text: "on record" })) : null));
    }
    if (!all) card.append(btn("ls-btn.grey.lx-show-more", `Show all ${rows.length.toLocaleString()}`, () => { fwpAll.add(game.id); render(); }));
    return card;
  }

  // ---- profiles: Steam-style, for anyone you share a server with (everyone's in the General Server) ----
  const dayText = (ms) => new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  // "118 hrs" as a big number with a small unit after it (anything else as it is).
  const unitNum = (text) => {
    if (text === "under a minute") return ["<1", h("small", { text: " min" })];
    const m = /^([\d.,]+) (hrs|min)$/.exec(text);
    return m ? [m[1], h("small", { text: " " + m[2] })] : text;
  };
  // "Achievements" then the bar then the count, so the bars line up from game to game.
  const achProgress = (got, total) => h("div.lx-pgame-ach", null, h("span.ls-sub", { text: "Achievements" }),
    h("div.lx-bar", null, h("span", { style: { width: `${(got / total) * 100}%` } })), h("span.lx-pgame-n", { text: `${got}/${total}` }));
  function profileView(rest) {
    const name = decodeURIComponent(rest[0] || core.boot.me.name);
    const isMe = name.toLowerCase() === core.boot.me.name.toLowerCase();
    const p = profileData(name);
    const page = h("div.lx-profile-page");
    // No such person (or not one you can see): say so. A load that failed gets the error card with Try again.
    if (p?.error) {
      const gone = p.status === 404 || p.status === 403;
      page.append(h("div.lx-profile-wrap.lx-profile-missing", null, gone
        ? h("div.lx-card", null, emptyState("user", name, p.error), h("a.ls-btn.grey.small", { href: "#/library" }, "Back to the library"))
        : errorState("Couldn't load this profile", p.error, retryLoad("profile:" + name.toLowerCase()))));
      return page;
    }
    const friend = (core.data?.friends || []).find((f) => f.name.toLowerCase() === name.toLowerCase());
    const who = isMe ? { ...(core.data?.me || core.boot.me), status: core.shownStatus() } : { ...(p || { name }), ...(friend || {}) };
    const top = (p?.games || []).filter((g) => gameById(g.game)).reduce((a, g) => (!a || (g.ms || 0) > (a.ms || 0) ? g : a), null);
    // (the showcase: the cover art and pinned game they chose in Settings > My Account, server/social.js showcaseOf)
    const sc = isMe ? { cover: core.pref("cover") || null, pin: core.pref("pin") || null } : p?.showcase || {};
    const topGame = (sc.cover && gameById(sc.cover)) || (top && gameById(top.game));
    const pinned = sc.pin ? gameById(sc.pin) : null;
    const pinStat = pinned && p ? p.games.find((g) => g.game === pinned.id) : null;
    const banner = h("div.lx-profile-banner", null, topGame ? artFor(topGame, "banner") : h("div.lx-profile-banner-plain", { style: { background: `linear-gradient(135deg, hsl(${[...name].reduce((x, c) => (x * 31 + c.charCodeAt(0)) % 360, 7)} 40% 26%), var(--ls-bg))` } }));
    page.append(banner);
    const wrap = h("div.lx-profile-wrap");
    page.append(wrap);
    const actions = h("div.lx-profile-actions");
    if (!isMe && p) {
      actions.append(btn("ls-btn", [S.icon("chat", 16), "Message"], () => { go(`#/social/dm/${encodeURIComponent(name)}`); }));
      if (who.worldCode && who.playingWith !== core.boot.me.name) actions.append(btn("ls-btn.green", "Join game", () => S.ui.joinWorld(name, who.worldCode, who.game || "minecraft")));
      if (!friend && !core.data?.outgoing?.some((r) => r.name === name)) actions.append(btn("ls-btn.grey", [S.icon("userPlus", 16), "Add friend"], () => core.run("request", { name }).then(() => toast(`Friend request sent to ${name}.`)).catch((e) => toast(e.message, true))));
    } else if (isMe) actions.append(h("a.ls-btn.grey", { href: "#/settings/account" }, S.icon("edit", 16), "Edit profile"));
    const playingGame = who.game && who.status !== "offline" ? gameById(who.game) : null;
    // The ring round the picture and the status pill take the status colour (green while they play).
    const tone = playingGame ? "playing" : who.status || "offline";
    const total = p ? p.games.reduce((n, g) => n + g.ms, 0) : 0;
    // The four numbers run along the bottom of the header (the same cells as placeholders while it loads).
    const stat = (n, label, cls = "") => h("div.lx-pstat" + cls, null, h("div.lx-pstat-n", null, unitNum(n)), h("div.lx-pstat-l", { text: label }));
    const rare = p?.rarest[0] ? S.ach.tier(p.rarest[0].pct) : null;
    const stats = p ? [stat(String(p.games.length), p.games.length === 1 ? "Game played" : "Games played"), stat(total > 0 ? hours(total) : "—", "Played here"),
      stat(p.achCount.toLocaleString(), p.achCount === 1 ? "Achievement" : "Achievements"),
      stat(rare ? S.ach.pctText(p.rarest[0].pct) : "—", rare ? `Rarest · ${S.ach.TIER_LABEL[rare]}` : "Rarest unlock", rare ? ".t-" + rare : "")]
      : [0, 1, 2, 3].map(() => h("div.lx-pstat", null, skel(".lx-skel-pstat"), skel(".lx-skel-pstat-l")));
    const meta = p ? [["clock", `Member since ${dayText(p.joined)}`], p.since ? ["users", `Friends since ${dayText(p.since)}`] : null].filter(Boolean) : null;
    // (the name line and what goes under it: the same pieces in every layout)
    // (the admin-made name tags sit in the name line, like the Sequel tags: core.js S.nametags)
    const nameEl = h("h1", null, S.shownEl(who.name || name), S.nametags(who.name || name, { max: 12 }).map((el) => { el.classList.add("ls-ntag-big"); return el; }));
    // (the username under a display name)
    const userEl = S.shown(who.name || name) !== (who.name || name) ? h("div.ls-sub.lx-profile-user", { text: who.name || name }) : null;
    const statusEl = who.status ? h("div.lx-profile-status.s-" + tone, null, playingGame ? artFor(playingGame, "icon") : h("i.lx-profile-dot"), h("span.ls-ell", { text: S.ui.helpers.statusText(who) }))
      : p ? null : skel(".lx-skel-pill");
    // Their custom status (left out across a block, server/social.js), as a bubble under the status.
    const noteEl = core.noteOf(who) ? h("div.lx-profile-note", null, S.icon("smile", 15), h("span", { text: core.noteOf(who) })) : null;
    const metaEl = meta ? h("div.lx-profile-meta", null, ...meta.map(([icon, text]) => h("span", null, S.icon(icon, 14), text))) : skel(".lx-skel-text");
    // The console layouts draw their own profile: Row like a PS5 profile, Tiles like an Xbox one.
    if (consoleOn()) {
      page.replaceChildren();
      return consoleProfile({ page, name, tab: rest[1], isMe, p, who, tone, total, actions, topGame, pinned, pinStat, nameEl, userEl, statusEl, noteEl, metaEl });
    }
    wrap.append(rise(h("div.lx-profile-head", null,
      h("div.lx-profile-top", null,
        h("div.lx-profile-av.s-" + tone, null, avatar(who, 128, who.status)),
        h("div.ls-grow.lx-profile-id", null, nameEl, userEl, statusEl, noteEl, metaEl),
        actions),
      h("div.lx-pstats", p ? null : { "aria-busy": "true", "aria-label": "Loading profile" }, ...stats))));
    // Loading: the page's own outline (the showcase and activity cards; the side cards).
    if (!p) {
      wrap.append(h("div.lx-profile-cols", { "aria-hidden": "true" },
        h("div.lx-profile-main", null, skel(".lx-skel-card.tall"), skel(".lx-skel-card")),
        h("div.lx-profile-side", null, skel(".lx-skel-card.tall"), skel(".lx-skel-card"))));
      return page;
    }
    const left = h("div.lx-profile-main");
    const right = h("div.lx-profile-side");
    wrap.append(h("div.lx-profile-cols", null, left, right));
    // Their pinned game first, big, then the most played (unless it's the same one).
    if (pinned) {
      right.append(rise(h("a.lx-card.lx-fav.lx-pinned", { href: `#/library/${pinned.id}` }, h("h3", null, S.icon("pin", 18), "Pinned"),
        h("div.lx-fav-art", null, artFor(pinned, "banner"), gameLogo(pinned)),
        h("div.lx-fav-line", null, h("b", { text: pinned.name }), pinStat?.ms > 0 ? h("span.ls-sub", { text: hours(pinStat.ms) }) : null),
        pinStat?.achTotal ? achProgress(pinStat.ach, pinStat.achTotal) : null), 1));
    }
    const fav = p.games.filter((g) => gameById(g.game) && g.ms > 0 && g.game !== pinned?.id).sort((a, b) => b.ms - a.ms)[0];
    if (fav) {
      const fg = gameById(fav.game);
      right.append(rise(h("a.lx-card.lx-fav", { href: `#/library/${fg.id}` }, h("h3", null, S.icon("gamepad", 18), "Most played"),
        h("div.lx-fav-art", null, artFor(fg, "banner"), gameLogo(fg)),
        h("div.lx-fav-line", null, h("b", { text: fg.name }), h("span.ls-sub", { text: hours(fav.ms) })),
        fav.achTotal ? achProgress(fav.ach, fav.achTotal) : null), 1));
    }
    if (p.rarest.length) {
      left.append(rise(h("div.lx-card.lx-showcase", null, h("h3", null, S.icon("trophy", 18), "Rarest achievements"),
        // The name gets two lines; the rarity and the game each get their own. Each badge sits on a glow in its rarity's colour.
        h("div.lx-showcase-row", null, ...p.rarest.map((a) => {
          const t = S.ach.tier(a.rp ?? a.pct);
          return h("div.lx-showcase-item.t-" + t, { title: `${a.name}: ${a.descr}` }, h("div.lx-showcase-ic", null, S.ach.icon(a, 64)),
            h("div.lx-showcase-name", { text: a.name }), h("div.lx-rarity-pill.t-" + t, { text: S.ach.pctText(a.pct), title: `${S.ach.TIER_LABEL[t]}: ${S.ach.pctText(a.pct)} of players have it` }),
            h("div.ls-sub.ls-ell.lx-showcase-game", { text: core.gameName(a.game) }));
        }))), 1));
    }
    const games = h("div.lx-card", null, h("h3", null, S.icon("gamepad", 18), "Recent activity"));
    if (!p.games.length) games.append(emptyState("gamepad", "No games played yet", isMe ? "Play a game and it shows up here." : `${name} hasn't played anything here yet.`));
    for (const g of p.games) {
      const game = gameById(g.game);
      if (!game) continue;
      // The hours on record stand on the right (on a phone they join the line under the name).
      games.append(h("a.lx-pgame", { href: `#/library/${game.id}` }, h("div.lx-pgame-art", null, artFor(game, "banner"), gameLogo(game)),
        h("div.ls-grow.lx-pgame-body", null, h("div.lx-pgame-name", { text: game.name }),
          h("div.ls-sub", null, g.ms > 0 ? h("span.lx-pgame-hrs-m", { text: `${hours(g.ms)} · ` }) : null, `Last played ${core.ago(g.last)}`),
          g.achTotal ? achProgress(g.ach, g.achTotal) : null),
        g.ms > 0 ? h("div.lx-pgame-hrs", null, h("b", null, unitNum(hours(g.ms))), h("span", { text: "on record" })) : null));
    }
    left.append(rise(games, 2));
    // Their latest unlocks, compact in the side column (the description is in the tooltip).
    if (p.recentAch.length) {
      const recent = h("div.lx-card.lx-recent-ach", null, h("h3", null, S.icon("clock", 18), "Recent achievements"));
      for (const a of p.recentAch) {
        const t = S.ach.tier(a.rp ?? a.pct);
        recent.append(h("div.lx-ach-item.got.small", { title: `${a.name}: ${a.descr}` }, S.ach.icon(a, 40), h("div.ls-grow", null, h("div.lx-ach-name.ls-ell", { text: a.name }), h("div.ls-sub.ls-ell", { text: `${core.gameName(a.game)} · ${core.ago(a.at)}` })),
          h("div.lx-rarity-pill.t-" + t, { text: S.ach.pctText(a.pct) })));
      }
      right.append(rise(recent, 2));
    }
    if (!isMe && p.together?.length) {
      const t = h("div.lx-card", null, h("h3", null, S.icon("globe", 18), "Played together"));
      for (const w of p.together.slice(0, 6)) t.append(h("div.lx-side-line", null, h("b", { text: w.world || core.gameName(w.game) }), h("div.ls-sub", { text: `${core.gameName(w.game)} · ${w.host === core.boot.me.name ? "your world" : `${w.host}'s world`} · ${core.ago(w.last)}` })));
      right.append(rise(t, 2));
    }
    const people = isMe ? (core.data?.friends || []).map((f) => f.name) : p.mutual;
    const pc = h("div.lx-card", null, h("h3", null, S.icon("users", 18), isMe ? "Friends" : "Mutual friends", people.length ? countPill(people.length) : null));
    if (!people.length) pc.append(emptyState("userPlus", isMe ? "No friends yet" : "No mutual friends", isMe ? "Add friends from the Social tab." : null));
    const faces = h("div.lx-face-grid");
    for (const n of people.slice(0, 24)) {
      const f = (core.data?.friends || []).find((x) => x.name === n) || { name: n };
      faces.append(profileLink(n, h("div.lx-face", null, avatar(f, 40, f.status), h("span.ls-ell", { text: n }))));
    }
    pc.append(faces);
    right.append(rise(pc, 3));
    if (!isMe && p.mutualServers?.length) right.append(rise(h("div.lx-card", null, h("h3", null, S.icon("chat", 18), "Servers in common"), ...p.mutualServers.map((s) => h("div.lx-side-line", { text: s }))), 4));
    return page;
  }

  // ---- the console layouts' profiles ----
  // Row (PS5): the cover picture across the top, the round picture over its bottom edge, the
  // name big beside it with the trophy count on the right, then Games / Trophies / Friends tabs
  // over rows of square tiles, straight on the background (no cards).
  // Tiles (Xbox): the person down a column on the left (picture, gamertag, achievement count,
  // friends, the buttons stacked full width), pivot tabs across the right over tile grids, all
  // over the top game's picture, dimmed.
  let cxpTab = "games";
  function consoleProfile({ page, name, tab, isMe, p, who, tone, total, actions, topGame, pinned, pinStat, nameEl, userEl, statusEl, noteEl, metaEl }) {
    const xb = core.pref("layout") === "tiles";
    page.classList.add("cxp", xb ? "cxp-xb" : "cxp-ps");
    const plain = () => h("div.lx-profile-banner-plain", { style: { background: `linear-gradient(135deg, hsl(${[...name].reduce((x, c) => (x * 31 + c.charCodeAt(0)) % 360, 7)} 40% 26%), var(--t-color-05070c))` } });
    page.append(h("div.cxp-cover", { "aria-hidden": "true" }, topGame ? artFor(topGame, "hero") : plain()));
    const av = h("div.cxp-av.s-" + tone, null, avatar(who, xb ? 176 : 168, who.status));
    const people = p ? (isMe ? (core.data?.friends || []).map((f) => f.name) : p.mutual) : [];
    const hrs = total > 0 ? hours(total) : null;
    // (the numbers: on Row the trophy level and the four grades, as the PS5 shows them; on Tiles the
    // points with their round badge, like a gamerscore: achievements.js summary)
    const sum = p ? S.ach.summary(p) : null;
    const score = !p ? skel(".lx-skel-pill") : xb
      ? h("div.cxp-score", { title: `${sum.score.toLocaleString()} points from ${p.achCount.toLocaleString()} achievements` }, S.icon("trophy", 18),
        h("b", { text: sum.score.toLocaleString() }), h("span", { text: "Points" }))
      : h("div.cxp-trophies", { title: `${sum.points.toLocaleString()} achievement points` },
        h("div.cxp-level", null, S.ach.cup("gold", 26), h("div.cxp-level-text", null, h("span", { text: "Level" }), h("b", { text: String(sum.level) }))),
        h("div.cxp-level-bar", { title: `${sum.pct}% to level ${sum.level + 1}` }, h("i", { style: { width: sum.pct + "%" } })),
        h("div.cxp-grades", null, ...S.ach.GRADES.map((g) => h("span.cxp-grade", { title: `${sum.counts[g]} ${S.ach.GRADE_LABEL[g]}` }, S.ach.cup(g, 20), h("b", { text: sum.counts[g].toLocaleString() })))));
    const facts = p ? h("div.cxp-facts", null,
      h("span", null, h("b", { text: String(p.games.length) }), p.games.length === 1 ? " game" : " games"),
      hrs ? h("span", null, h("b", { text: hrs.replace(/\s.*$/, "") }), " " + hrs.replace(/^\S+\s*/, "") + " played") : null,
      h("span", null, h("b", { text: String(people.length) }), isMe ? (people.length === 1 ? " friend" : " friends") : " mutual")) : null;
    actions.classList.add("cxp-actions");
    const id = h("div.cxp-id", null, nameEl, userEl, statusEl, noteEl, metaEl);
    // Loading: the person's part only.
    if (!p) {
      page.append(h("div.cxp-wrap", null, h("div.cxp-head", null, av, id)));
      return page;
    }
    // The tabs (LT / RT switch them on a controller: role=tab, console.js stepTabs).
    const shots = FT?.profileExtras(name);
    const tabs = [["games", "Games"], ["trophies", "Achievements"], ["friends", isMe ? "Friends" : "Mutual friends"], ...(shots ? [["shots", "Screenshots"]] : [])];
    // (#/profile/name/trophies opens that tab: the home's trophy widgets link there)
    if (tab && tabs.some(([k]) => k === tab)) cxpTab = tab;
    if (!tabs.some(([k]) => k === cxpTab)) cxpTab = "games";
    const btns = {}, panels = {};
    const show = (k) => {
      cxpTab = k;
      // (the address follows the open tab, so a repaint or going back keeps it)
      const want = `#/profile/${encodeURIComponent(name)}/${k}`;
      if (location.hash !== want) history.replaceState(history.state, "", want);
      for (const [t] of tabs) { btns[t].classList.toggle("on", t === k); btns[t].setAttribute("aria-selected", String(t === k)); panels[t].hidden = t !== k; }
    };
    const bar = h("div.cxp-tabs", { role: "tablist", "aria-label": "Profile" }, ...tabs.map(([k, label]) => (btns[k] = h("button.cxp-tab", { type: "button", role: "tab", onclick: () => show(k) }, label))));
    // Games: a square tile each, its name, hours and achievement progress under it.
    // (the pinned game leads, with a pin on its tile, even one they haven't played yet)
    const played = p.games.filter((g) => gameById(g.game) && g.game !== pinned?.id);
    if (pinned) played.unshift(pinStat || { game: pinned.id, ms: 0, last: 0, ach: 0, achTotal: 0, pin: true });
    panels.games = h("div.cxp-panel", { role: "tabpanel" }, played.length ? h("div.cxp-grid", null, ...played.map((g) => {
      const game = gameById(g.game);
      const pct = g.achTotal ? Math.round((g.ach / g.achTotal) * 100) : null;
      const isPin = game.id === pinned?.id;
      return h("a.cxp-game" + (isPin ? ".cxp-pinned" : ""), { href: `#/library/${game.id}` }, h("div.cxp-game-art", null, artFor(game, "icon"), isPin ? h("span.cxp-pin", { title: "Pinned" }, S.icon("pin", 15)) : null),
        h("div.cxp-game-name.ls-ell", { text: game.name }),
        h("div.cxp-game-sub.ls-ell", { text: isPin && !g.last ? "Pinned" : g.ms > 0 ? `${hours(g.ms)} · ${core.ago(g.last)}` : `Last played ${core.ago(g.last)}` }),
        pct != null ? h("div.cxp-prog", { title: `${g.ach} of ${g.achTotal} achievements` }, h("i", { style: { width: pct + "%" } }), h("span", { text: pct + "%" })) : null);
    })) : emptyState("gamepad", "No games played yet", isMe ? "Play a game and it shows up here." : `${name} hasn't played anything here yet.`));
    // Trophies / achievements: the rarest as big tiles, the latest as a list.
    const achTile = (a) => {
      const t = S.ach.tier(a.rp ?? a.pct);
      return h("div.cxp-ach.t-" + t, { title: `${a.name}: ${a.descr}`, tabIndex: 0 }, h("div.cxp-ach-ic", null, S.ach.icon(a, 56), xb ? null : S.ach.cup(S.ach.grade(a.rp ?? a.pct), 20)),
        h("div.cxp-ach-name", { text: a.name }), h("div.cxp-ach-sub.ls-ell", { text: core.gameName(a.game) }),
        h("div.lx-rarity-pill.t-" + t, { text: S.ach.pctText(a.pct), title: `${S.ach.TIER_LABEL[t]}: ${S.ach.pctText(a.pct)} of players have it` }));
    };
    panels.trophies = h("div.cxp-panel", { role: "tabpanel" },
      p.rarest.length ? h("section.cxp-sect", null, h("h2", { text: "Rarest" }), h("div.cxp-grid.cxp-grid-ach", null, ...p.rarest.map(achTile))) : null,
      p.recentAch.length ? h("section.cxp-sect", null, h("h2", { text: "Latest" }), h("div.cxp-grid.cxp-grid-ach", null, ...p.recentAch.map(achTile))) : null,
      !p.rarest.length && !p.recentAch.length ? emptyState("trophy", "Nothing unlocked yet", isMe ? "Achievements you unlock show up here." : null) : null);
    // Friends: a round picture and the name each (a square tile with the picture in it on Xbox).
    panels.friends = h("div.cxp-panel", { role: "tabpanel" }, people.length ? h("div.cxp-grid.cxp-grid-people", null, ...people.slice(0, 48).map((n) => {
      const f = (core.data?.friends || []).find((x) => x.name === n) || { name: n };
      return h("a.cxp-person", { href: `#/profile/${encodeURIComponent(n)}`, title: `${n}'s profile` }, h("div.cxp-person-av", null, avatar(f, xb ? 72 : 96, f.status)),
        h("div.cxp-person-name.ls-ell", null, S.shownEl(n)), h("div.cxp-person-sub.ls-ell", { text: f.status ? S.ui.helpers.statusText(f) : "" }));
    })) : emptyState("userPlus", isMe ? "No friends yet" : "No mutual friends", isMe ? "Add friends from the Social tab." : null));
    if (!isMe && p.together?.length) panels.friends.append(h("section.cxp-sect", null, h("h2", { text: "Played together" }),
      ...p.together.slice(0, 6).map((w) => h("div.cxp-line", null, h("b", { text: w.world || core.gameName(w.game) }), h("span.ls-sub", { text: `${core.gameName(w.game)} · ${w.host === core.boot.me.name ? "your world" : `${w.host}'s world`} · ${core.ago(w.last)}` })))));
    if (shots) panels.shots = h("div.cxp-panel.cxp-shots", { role: "tabpanel" }, shots);
    show(cxpTab);
    const content = h("div.cxp-content", null, bar, ...tabs.map(([k]) => panels[k]));
    page.append(xb
      ? h("div.cxp-wrap", null, h("aside.cxp-card", null, av, id, score, facts, actions), content)
      : h("div.cxp-wrap", null, h("div.cxp-head", null, av, id, h("div.cxp-right", null, score, facts)), actions, content));
    return page;
  }

  // ---- patch notes: one entry per game build, newest first; admins write them here ----
  // The library re-renders on every presence change, so notes are cached for
  // a few minutes and which entries are open survives a re-render.
  const NOTES_TTL_MS = 5 * 60_000;
  const notesCache = new Map(); // game id -> { notes, canEdit, at }
  const notesOpen = new Set();
  const notesShowAll = new Set();
  const isoDate = (ms) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  function patchNotes(game, inHub = false) {
    // One card: the head, then a row per build (the newest open).
    const box = h("div.lx-card.lx-notes" + (inHub ? ".cxg-panel" : ""));
    const paint = (data) => {
      box.replaceChildren(h("div.lx-card-head.lx-notes-head", null, h("h3", null, S.icon("file", 18), "Patch notes"), data?.notes.length ? h("span.lx-count", { text: String(data.notes.length) }) : null, h("span.ls-grow"),
        data?.canEdit ? btn("ls-btn.small", [S.icon("plus", 16), "Add"], () => editNote(game, null, data, paint)) : null));
      if (!data) return void box.append(loadingRows(3, ".lx-skel-note"));
      // (none yet: players don't see an empty card; whoever can add notes still gets it, with its Add)
      if (!data.notes.length) {
        box.hidden = !inHub && !data.canEdit;
        return void box.append(inHub ? h("p", { text: "No patch notes yet." })
          : emptyState("file", "No patch notes yet", "What changes in each build of the game shows up here."));
      }
      box.hidden = false;
      if (!data.notes.some((n) => notesOpen.has(n.id))) notesOpen.add(data.notes[0].id);
      const shown = notesShowAll.has(game.id) ? data.notes : data.notes.slice(0, 5);
      for (const n of shown) box.append(noteRow(game, n, data, paint));
      if (data.notes.length > shown.length) {
        box.append(btn("ls-btn.small.grey.lx-notes-more", `Show all ${data.notes.length}`, () => { notesShowAll.add(game.id); paint(data); }));
      }
    };
    const cached = notesCache.get(game.id);
    paint(cached || null);
    if (!cached || Date.now() - cached.at > NOTES_TTL_MS) {
      core.api("patch_notes", { game: game.id }).then((data) => {
        notesCache.set(game.id, { ...data, at: Date.now() });
        paint(notesCache.get(game.id));
      }, (e) => { box.querySelector(".lx-loading-rows")?.remove(); box.append(h("div.ls-form-err", { text: e.message })); });
    }
    return box;
  }
  function noteRow(game, n, data, paint) {
    const body = h("div.lx-note-body");
    let bullets = null;
    for (const raw of n.body.split("\n")) {
      const line = raw.trim();
      if (!line) { bullets = null; continue; }
      if (/^[-*•]\s+/.test(line)) {
        if (!bullets) body.append(bullets = h("ul"));
        bullets.append(h("li", { text: line.replace(/^[-*•]\s+/, "") }));
      } else {
        bullets = null;
        body.append(h("p", { text: line }));
      }
    }
    if (data.canEdit) body.append(h("div.lx-note-actions", null, btn("ls-btn.small.grey", "Edit", () => editNote(game, n, data, paint))));
    const when = new Date(n.released).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    return h("details.lx-note", { open: notesOpen.has(n.id), ontoggle: (e) => { if (e.target.open) notesOpen.add(n.id); else notesOpen.delete(n.id); } },
      h("summary", null, h("span.lx-note-build", { text: `Build ${n.build}` }), h("span.ls-grow.ls-ell.lx-note-title", { text: n.title }),
        // The tag and date go together (on a phone they drop under the title, so it isn't cut short).
        h("span.lx-note-meta", null, n.reinstall === 3 ? h("span.lx-note-tag.opt", { text: "Recommended update", title: "A new game file worth loading for this build; the old one keeps working" })
          : n.reinstall === 2 ? h("span.lx-note-tag.opt", { text: "Optional update", title: "A new game file you can load if you want this build; the old one keeps working" })
          : n.reinstall ? h("span.lx-note-tag", { text: "New game file", title: "Players load a new game file for this build" }) : null, h("span.ls-sub.lx-note-date", { text: when }))),
      body);
  }
  function editNote(game, n, data, paint) {
    const build = h("input.ls-input", { type: "number", min: 1, value: n ? n.build : (data.notes[0]?.build || 0) + 1 });
    const title = h("input.ls-input", { value: n?.title || "", maxLength: 80, placeholder: "What's new" });
    const released = h("input.ls-input", { type: "date", value: isoDate(n?.released || Date.now()) });
    const body = h("textarea.ls-input.lx-note-edit", { value: n?.body || "", maxLength: 4000, rows: 10, placeholder: "- One change per line" });
    // patch_notes.reinstall: 0 none, 1 required (Update Needed), 2 optional (Update available), 3 optional and recommended.
    const reinstall = h("select.ls-input", null, ...[[0, "No new game file"], [1, "New game file, required: older ones see Update Needed"], [2, "New game file, optional: older ones see Update available"], [3, "New game file, optional but recommended: older ones see Recommended update"]]
      .map(([v, l]) => h("option", { value: String(v), text: l, selected: (n?.reinstall || 0) === v })));
    const err = h("div.ls-form-err");
    // Re-render rather than repaint: the box this opened from may have been
    // replaced by a presence re-render since.
    const done = (out, close) => {
      notesCache.set(game.id, { ...out, at: Date.now() });
      close();
      if (route().page === "library") render();
      else paint(notesCache.get(game.id));
    };
    S.manage.modal(n ? `${game.name}: build ${n.build}` : `${game.name}: new patch notes`, h("div.ls-form", null,
      field("Build", build, "The game's build number. One entry per build."), field("Title", title), field("Released", released),
      field("What changed", body, "Plain text. Start a line with - to make it a bullet."),
      field("Game file", reinstall), err), {
      actions: (close) => [
        n ? btn("ls-btn.red", "Delete", async () => {
          if (await S.manage.confirm("Delete patch notes", `Delete the patch notes for build ${n.build}?`, { ok: "Delete", danger: true })) attempt(err, async () => done(await core.api("patch_note_delete", { id: n.id }), close));
        }) : null,
        btn("ls-btn.grey", "Cancel", close),
        btn("ls-btn", "Save", () => attempt(err, async () => done(await core.api("patch_note_save", {
          game: game.id, id: n?.id || 0, build: Number(build.value), title: title.value, body: body.value, reinstall: Number(reinstall.value),
          released: released.value ? new Date(`${released.value}T12:00:00`).getTime() : Date.now(),
        }), close))),
      ].filter(Boolean),
    });
  }

  // ---- tutorial: how a game gets onto this site (one guide for every game) ----
  // Players kept double-clicking their game files. Nothing on a computer opens
  // them: each one is dropped into the launcher's INSTALL box. The
  // screenshots are of this site's own pages (web/launcher/tutorial/, published
  // by tools/stage-site.mjs); [width, height] keeps the page from jumping as they load.
  // They're cached for a day, so SHOTS_V changes whenever the pictures are retaken.
  const SHOTS = { downloads: [1000, 58], library: [1000, 487], load: [892, 215], loading: [892, 268], play: [892, 211], update: [1000, 487] };
  const SHOTS_V = "2026-10-31";
  const TUT_SECTIONS = [["when", "Do you need this?"], ["start", "Before you start"], ["steps", "Step by step"], ["update", "Updating a game"], ["know", "Good to know"], ["help", "Troubleshooting"]];
  function tutorialView() {
    const key = (label) => h("span.lx-tut-key" + (label.startsWith("PLAY") ? ".go" : label.startsWith("UPDATE") ? ".up" : label === "INSTALL" ? ".in" : ""), { text: label });
    const shot = (name, alt, caption) => {
      if (!SHOTS[name]) return null;
      const [width, height] = SHOTS[name];
      return h("figure.lx-tut-shot", null, h("img", { src: `/launcher/tutorial/${name}.webp?v=${SHOTS_V}`, alt, width, height, loading: "lazy", decoding: "async", draggable: false }),
        caption ? h("figcaption", { text: caption }) : null);
    };
    const tip = (...text) => h("p.lx-tut-tip", null, h("b", { text: "Tip" }), h("span", null, ...text));
    const jump = (id) => document.getElementById("tut-" + id)?.scrollIntoView({ behavior: calm.matches ? "auto" : "smooth", block: "start" });
    const section = (id, title, sub, ...kids) => h("section.lx-tut-sec", { id: "tut-" + id, "aria-labelledby": "tut-h-" + id },
      h("h3.lx-tut-h", { id: "tut-h-" + id, text: title }), sub ? h("p.lx-tut-sub", { text: sub }) : null, ...kids);
    const games = core.boot.games.filter((g) => GAME_FILE[g.id]);
    const downloads = !!core.boot.site.downloads;

    const quick = [
      ["download", "Get the file", "Download the game's file from Downloads and leave it in your Downloads folder. Don't open it."],
      ["folder", "Load it once", ["Open the game in your library, press ", h("b", { text: "Load game file" }), " and drop the file in."]],
      ["play", "Play", ["Press ", key("PLAY"), ". From then on, that's all it takes."]],
    ];
    const hero = h("header.lx-tut-hero", null,
      h("div.lx-tut-eyebrow", null, S.icon("library", 15), "Guide"),
      h("h2.lx-tut-title", { text: "Loading a game file yourself" }),
      h("p.lx-tut-lead", null, "You normally don't need this guide: press ", key("INSTALL"), " on a game and the site downloads and installs it for you. This is only for when the site has hit its limit on downloading the game files it hosts, so ", key("INSTALL"), " can't download a game for now. Then you download the file yourself and load it."),
      h("ol.lx-tut-quick", null, ...quick.map(([icon, title, text], i) => h("li.lx-tut-quick-card", null,
        h("span.lx-tut-quick-ic" + (i === quick.length - 1 ? ".go" : ""), null, S.icon(icon, 20)),
        h("div", null, h("div.lx-tut-quick-title", null, h("span.lx-tut-quick-n", { text: `${i + 1}` }), title), h("p", null, text))))));

    const when = h("div.lx-tut-card", null,
      h("p.lx-tut-ok", null, S.icon("check", 16), "Press INSTALL first. If the game downloads and installs, you're done: skip this guide."),
      h("p", null, "Only if the site has hit its download limit, and INSTALL can't download the game, follow the steps below. The limit resets after a while, so you can also just try INSTALL again later."));
    const warn = h("div.lx-tut-warn", { role: "note" }, h("span.lx-tut-warn-ic", null, S.icon("ban", 24)), h("div", null,
      h("div.lx-tut-warn-title", { text: "Don't open the game file on your computer" }),
      h("p", { text: "Double-clicking it won't start the game, and a Chromebook can't open it at all. That goes for an .exe too: don't run it. The file only works when you load it on this site." })));
    const files = games.length ? h("div.lx-tut-files-wrap", null,
      h("div.lx-tut-label", { text: "What game files look like" }),
      h("div.lx-tut-files", null, ...tutFiles(games).map(([g, name]) => h("div.lx-tut-file", null, artFor(g, "icon"),
        h("div.lx-tut-file-text", null, h("div.lx-tut-file-ext", { text: GAME_FILE[g.id] }), h("div.ls-sub.ls-ell", { text: name })))))) : null;

    const steps = [
      ["Get the game file", downloads
        ? [h("p", null, "Open the ", h("b", { text: "Downloads" }), " app: it's in the list on the left in Classic, to the left of Home on the Row home, and on the Apps shelf on the Tiles home. The download page opens in a new tab: download the file for your game and leave it in your ", h("b", { text: "Downloads" }), " folder."),
          tip("If the download page warns that the file is too big to scan for viruses, choose ", h("b", { text: "Download anyway" }), ". Don't unzip, rename or open the file.")]
        : [h("p", null, "Ask an admin for the game's file (send a request from the Feedback tab), and leave it in your ", h("b", { text: "Downloads" }), " folder."),
          tip("Don't unzip, rename or open the file.")]],
      ["Open the game in your library",
        [h("p", null, "Go to ", key("Library"), " and open the game's page. Under its ", key("INSTALL"), " button, press ", h("b", { text: "Load game file" }), ".")],
        shot("library", "A game in the library with its INSTALL button", "A game that isn't on this device yet shows INSTALL.")],
      ["Load the file",
        [h("p", null, "A box opens over the launcher. Drag your game file onto it, or click it to pick the file: go to ", h("b", { text: "Downloads" }), ", click your game file, then click ", h("b", { text: "Open" }), "."),
          tip("On a Chromebook the picker is the Files app, with Downloads in the list on the left. It only shows that game's kind of file, so if yours is missing, check you pressed INSTALL on the right game.")]],
      ["Wait for it to finish",
        [h("p", null, "INSTALL turns into a progress bar while the game is unpacked into this browser. Big games can take a few minutes. You can keep using the launcher (chat, other pages) meanwhile; just keep the tab open until it's done.")]],
      ["Play",
        [h("p", null, "When it's ready, the button turns into a green ", key("PLAY"), ". Press it and the game starts straight away. Next time, just press ", key("PLAY"), ": no file needed.")]],
    ];
    const stepList = h("ol.lx-tut-steps", null, ...steps.map(([title, body, fig], i) => h("li.lx-tut-step", null,
      h("span.lx-tut-n" + (i === steps.length - 1 ? ".go" : ""), { text: String(i + 1), "aria-hidden": "true" }),
      h("div.lx-tut-step-card", null, h("h4", null, h("span.lx-sr", { text: `Step ${i + 1}: ` }), title), ...body, fig))));

    const update = h("div.lx-tut-card", null,
      h("p", null, "When a game gets a new version, its button in the library turns into a yellow ", key("UPDATE"), ". Press it and the site downloads the new version for you. A blue UPDATE tag is an optional update: you can keep playing and update when you like."),
      h("p", null, "Only if the site has hit its download limit:"),
      h("ol.lx-tut-mini", null,
        h("li", null, "Get the new file from the ", h("b", { text: "Downloads" }), " app."),
        h("li", null, "On the game's page press ", h("b", { text: "Load game file" }), " and drop in the new file, just like the first time.")),
      h("p.lx-tut-ok", null, S.icon("check", 16), "Your saves stay when you update."),
      shot("update", "A game in the library that needs an update", "A game that needs a new file shows UPDATE in your library."));

    const know = [
      ["monitor", "Once on each device", "Loading is saved in this browser. On another computer, or in another browser, load the file there too."],
      ["shield", "Your saves", "Saves stay in this browser, under your account. Someone else signing in here gets their own."],
      ["globe", "Chrome or Edge", "Use Chrome or Edge; any Chromebook works. Private (incognito) windows forget the game when they close."],
      ["folder", "Room for the game", "A game takes about as much space as its file. Make sure the device has room before you load it."],
      ["trash", "The file afterwards", "Once a game has loaded, you can delete the downloaded file. On another device, try INSTALL there first."],
      ["lock", "Keep it private", "Your game file is yours: don't share it or upload it anywhere."],
    ];
    const knowGrid = h("div.lx-tut-know", null, ...know.map(([icon, title, text]) => h("div.lx-tut-know-card", null,
      h("span.lx-tut-know-ic", null, S.icon(icon, 18)), h("div", null, h("div.lx-tut-know-title", { text: title }), h("p", { text: text })))));

    const faq = [
      ["INSTALL won't download the game", [h("p", null, "The site may have hit its download limit for now. Try again later, or load the file yourself with the steps above.")]],
      ["I double-clicked the file and nothing happened", [h("p", null, "That's expected: computers can't open game files, and a Chromebook says it can't open it. Load it on the site with ", h("b", { text: "Load game file" }), " instead (step 3).")]],
      ["My file isn't in the file window", [h("p", { text: "Make sure the download finished: a file that's still downloading ends in .crdownload. Check you pressed Load game file on the right game, since the window only shows that game's kind of file. Look in Downloads, or wherever your browser saves files." })]],
      ["Loading stopped or showed an error", [h("p", null, "Make sure the device has free space and the tab stayed open. Press ", h("b", { text: "Load game file" }), " again and drop the file in. If it keeps failing, download the file again: it may not have downloaded fully.")]],
      ["The library says UPDATE", [h("p", null, "The game has a newer version that needs a new file. ", h("button.lx-tut-inline", { type: "button", onclick: () => jump("update") }, "See Updating a game"), ".")]],
      ["A game I loaded is gone", [h("p", { text: "Clearing this site's data (cookies and site data), or playing in a private window, removes games you've loaded, and saves kept in this browser. Press INSTALL to get the game back." })]],
      ["None of this fixed it", [h("p", null, "Send a support request from the ", h("a.lx-tut-link", { href: "#/feedback", text: "Feedback" }), " tab. Say which game, what device you're on, and what you see (an error message helps most). An admin replies there, and you get a notification.")]],
    ];
    const faqList = h("div.lx-tut-faq", null, ...faq.map(([q, a]) => h("details.lx-tut-q", null,
      h("summary", null, h("span.ls-grow", { text: q }), h("span.lx-tut-q-chev", null, S.icon("chevronDown", 18))), h("div.lx-tut-a", null, ...a))));

    const cta = h("div.lx-tut-cta", null,
      h("div.ls-grow", null, h("div.lx-tut-cta-title", { text: "Ready to play?" }), h("p.ls-sub", { text: "Pick a game in your library to get started. Stuck? Send a support request from the Feedback tab and an admin will reply there." })),
      h("div.lx-tut-cta-btns", null, h("a.ls-btn.grey", { href: "#/feedback" }, S.icon("hand", 16), "Ask for help"), h("a.ls-btn", { href: "#/library" }, S.icon("library", 16), "Open your library")));

    const content = h("div.lx-tut-main", null,
      hero,
      section("when", "Do you need this?", null, when),
      section("start", "Before you start", null, warn, files),
      section("steps", "Step by step", "Loading a game file yourself takes these five steps.", stepList),
      section("update", "Updating a game", null, update),
      section("know", "Good to know", null, knowGrid),
      section("help", "Troubleshooting", null, faqList),
      cta);

    const tocLinks = TUT_SECTIONS.map(([id, label]) => h("button.lx-tut-toc-link", { type: "button", "data-sec": id, onclick: () => jump(id) }, label));
    tocLinks[0].classList.add("on");
    const toc = h("nav.lx-tut-toc", { "aria-label": "On this page" }, h("div.lx-tut-label", { text: "On this page" }), ...tocLinks);
    return h("div.lx-tut-page", null, h("div.lx-tut", null, toc, content));
  }
  // The side list follows the reader: the last section whose title has passed
  // the top bar is marked (the last one once the page is scrolled to the end).
  let tutFrame = 0;
  addEventListener("scroll", () => {
    if (tutFrame || !document.querySelector(".lx-tut-toc")) return;
    tutFrame = requestAnimationFrame(() => {
      tutFrame = 0;
      const secs = [...document.querySelectorAll(".lx-tut-sec")];
      if (!secs.length) return;
      const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
      const on = end ? secs[secs.length - 1] : secs.filter((s) => s.getBoundingClientRect().top <= 140).pop() || secs[0];
      for (const a of document.querySelectorAll(".lx-tut-toc-link")) a.classList.toggle("on", a.dataset.sec === on.id.slice(4));
    });
  }, { passive: true });

  // ---- social ----
  function socialView(rest) {
    if (!socialMounted) {
      S.ui.mount(socialEl, { mode: "page" });
      socialMounted = true;
      // A toast's Open (or anything else that opens a chat) from another page comes here.
      S.ui.goPage = () => { if (!location.hash.startsWith("#/social")) go("#/social"); };
    }
    // Coming back from another page (not a repaint of this one): load what arrived meanwhile.
    const returning = !socialEl.isConnected;
    if (rest[0] === "dm" && rest[1]) S.ui.openDm(decodeURIComponent(rest[1]));
    else if (rest[0] === "lfg") { S.extras?.refreshLfg(); S.ui.openHome("lfg"); }
    else if (rest[0] === "friends") { S.ui.friendsTab = "pending"; S.ui.openHome(); }
    // (once: a repaint of this page doesn't jump back to it)
    if (rest[0] === "lfg" || rest[0] === "friends") history.replaceState(null, "", "#/social");
    setTimeout(() => { S.ui.render(); if (returning) S.ui.refresh?.(); }, 0);
    return socialEl;
  }

  // ---- Social on top of the Streaming page (like the overlay in a game) ----
  // The hotkey (or the Social button) opens the Social page in a panel over the stream, so the
  // stream keeps running. Only when you're not tabbed into the stream (see the keydown below).
  let streamSocial = null;
  function toggleStreamSocial(open = !streamSocial) {
    if (!open) { streamSocial?.remove(); streamSocial = null; return; }
    if (streamSocial) return;
    if (document.pointerLockElement) document.exitPointerLock();
    const close = () => toggleStreamSocial(false);
    streamSocial = h("div.lx-stream-social.ls-theme", { role: "dialog", "aria-label": "Social" },
      h("div.lx-stream-social-win", null,
        h("div.ls-overlay-bar", null, h("b", { text: "Social" }), h("span.ls-grow"),
          h("span.ls-overlay-hint", null, h("kbd", { text: core.keyLabel(core.pref("hotkey")) }), " to close"),
          btn("ls-x", "✕", close, "Close (Esc)")),
        socialView([])));
    // (keys and clicks in the panel stay out of the stream)
    for (const type of ["keydown", "keyup", "pointerdown", "mousedown", "wheel", "contextmenu"]) streamSocial.addEventListener(type, (e) => e.stopPropagation());
    streamSocial.addEventListener("keydown", (e) => { if (e.key === "Escape" && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !document.querySelector(".ls-modal")) close(); });
    streamSocial.addEventListener("mousedown", (e) => { if (e.target === streamSocial) close(); });
    (document.fullscreenElement || document.body).append(streamSocial);
  }
  globalThis.LauncherStreamSocial = toggleStreamSocial; // (streaming.js: the Social button)
  {
    let swallow = null;
    addEventListener("keydown", (e) => {
      if (!location.hash.startsWith("#/streaming") || !core.boot || S.binding) return;
      const hk = core.pref("hotkey");
      if (e.code !== hk || e.repeat || e.ctrlKey || e.altKey || e.metaKey || (/^Key[A-Z]$/.test(hk) && e.shiftKey)) return;
      const t = e.target;
      // Tabbed into the stream (it has the keyboard or the mouse is locked to it): the key goes to
      // the PC like any other, so a game there can't pop Social open. Click outside the stream (or
      // use the Social button) to open it.
      if (document.pointerLockElement || (t instanceof Element && t.closest(".lx-stream-surface"))) return;
      if (t instanceof Element && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault(); e.stopPropagation();
      swallow = e.code;
      toggleStreamSocial();
    }, true);
    addEventListener("keyup", (e) => { if (e.code === swallow) { swallow = null; e.preventDefault(); e.stopPropagation(); } }, true);
    addEventListener("hashchange", () => { if (!location.hash.startsWith("#/streaming")) toggleStreamSocial(false); });
    document.addEventListener("fullscreenchange", () => { if (streamSocial) (document.fullscreenElement || document.body).append(streamSocial); });
  }

  // ---- settings ----
  // ---- feedback: support requests, suggestions and bug reports ----
  // Players send them here and see their own (#/feedback, #/feedback/mine,
  // #/feedback/<id>); admins with the feedback permission answer them in
  // Admin > Feedback. Each one is a short thread both sides add to (server/feedback.js).
  const FB_KINDS = [
    ["support", "Get help", "hand", "Something isn't working for you, or you're stuck.", "Which game, what device (Chromebook, Windows…), and what happened. Any error message helps."],
    ["game", "Suggest a game", "gamepad", "A game you'd like to see in the library.", "Which game, and where it's from (Steam, Epic, a website…)."],
    ["feature", "Suggest a feature", "plus", "An idea for the site or a game.", "What you'd like, and what it would help with."],
    ["bug", "Report a bug", "alert", "Something is broken or looks wrong.", "What you did, what happened, and what you expected. Which game and device."],
    ["other", "Something else", "chat", "Anything that doesn't fit the rest.", "Tell us what's on your mind."],
  ];
  const FB_KIND = Object.fromEntries(FB_KINDS.map(([id, label, icon]) => [id, { label, icon }]));
  const FB_STATUS = { open: "Open", progress: "In progress", done: "Done", declined: "Declined" };
  const fbWhen = (t) => (Date.now() - t < 86_400_000 ? new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : shortDate(t));
  const fbStatus = (s) => h("span.lx-fb-status", { "data-s": s, text: FB_STATUS[s] || s });
  const fbKind = (k) => h("span.lx-fb-kind-chip", null, S.icon(FB_KIND[k]?.icon || "chat", 13), FB_KIND[k]?.label || k);
  /** A submission's row in a list: what it is, its title, who (for admins), its status. */
  function fbRow(f, href, staff) {
    const unread = staff ? f.adminUnread : f.unread;
    return h("a.lx-trow.ls-click.lx-fb-row" + (unread ? ".unread" : ""), { href },
      h("span.lx-trow-ic.lx-fb-ic", { "data-k": f.kind }, S.icon(FB_KIND[f.kind]?.icon || "chat", 16)),
      h("div.ls-grow", null, h("span.lx-trow-name", { text: f.title }),
        h("div.ls-sub.ls-ell", { text: `${staff && f.by ? `${f.by.name} · ` : ""}${FB_KIND[f.kind]?.label || f.kind} · ${fbWhen(f.updated)}${f.msgs ? ` · ${f.msgs} repl${f.msgs === 1 ? "y" : "ies"}` : ""}` })),
      h("div.lx-trow-flags", null, unread ? h("span.lx-fb-dot", { title: staff ? "New" : "New reply", "aria-label": staff ? "New" : "New reply" }) : null, fbStatus(f.status)));
  }
  /** One submission and its replies, with a box to add to it. */
  function fbThread(pane, id, staff, back) {
    const box = h("div.lx-fb-thread", null, h("div.lx-skel.lx-skel-card"));
    pane.append(box);
    const msg = (who, staffMsg, at, body, av) => h("div.lx-fb-msg" + (staffMsg ? ".staff" : ""), null,
      avatar({ name: who, avatar: av }, 30),
      h("div.ls-grow", null, h("div.lx-fb-msg-head", null, h("b", { text: who }), staffMsg ? h("span.lx-tag", { text: "Admin" }) : null,
        h("span.ls-sub", { text: new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) })),
        h("div.lx-fb-body", { text: body })));
    let draft = "";
    let gen = 0;
    let curItem = null;
    const load = async () => {
      const mine = ++gen;
      let out;
      try { out = await core.api("feedback_thread", { id }); } catch (e) {
        if (mine !== gen) return;
        box.replaceChildren(h("a.lx-fb-back", { href: back }, S.icon("chevronLeft", 15), staff ? "All feedback" : "My feedback"),
          errorState("Couldn't load this", e.message, () => { box.replaceChildren(h("div.lx-skel.lx-skel-card")); load(); }));
        return;
      }
      if (mine !== gen) return;
      if (!staff && out.item.unread) { core.boot.feedbackUnread = Math.max(0, (core.boot.feedbackUnread || 0) - 1); updateBadges(); }
      curItem = out.item;
      paint(out.item, out.msgs);
    };
    const paint = (f, msgs) => {
      const err = h("div.ls-form-err");
      const reply = h("textarea.ls-input.lx-fb-reply", { rows: 3, maxLength: 4000, value: draft, oninput: () => { draft = reply.value; },
        placeholder: staff ? `Reply to ${f.by?.name || "the player"}` : "Add more details, or answer an admin", "aria-label": "Reply" });
      const send = btn("ls-btn", [S.icon("send", 15), "Send"], () => busy(send, () => attempt(err, async () => {
        if (!reply.value.trim()) throw new Error("Write a message first.");
        const out = await core.api("feedback_reply", { id, body: reply.value });
        draft = "";
        gen++;
        if (!staff && (f.status === "done" || f.status === "declined")) f.status = "open";
        if (out?.msgs) paint(f, out.msgs);
        else await load();
      })));
      reply.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send.click(); });
      const tools = [];
      if (staff) {
        const status = h("select.ls-input.lx-inline-select", { "aria-label": "Status", onchange: () => attempt(err, async () => {
          await core.api("admin_feedback_status", { id, status: status.value });
          toast(`Marked ${FB_STATUS[status.value].toLowerCase()}. ${f.by?.name || "The player"} was told.`);
          f.status = status.value;
          paint(f, msgs);
        }) }, ...Object.entries(FB_STATUS).map(([v, l]) => h("option", { value: v, text: l, selected: f.status === v })));
        tools.push(h("div.lx-fb-tools-row", null, h("label.lx-fb-statuspick", null, h("span.ls-sub", { text: "Status" }), status),
          btn("ls-btn.small.grey", [S.icon("trash", 14), "Delete"], async () => {
            if (await S.manage.confirm("Delete feedback", `Delete "${f.title}" and its replies? This can't be undone.`, { ok: "Delete", danger: true })) attempt(err, async () => { await core.api("admin_feedback_delete", { id }); toast("Deleted"); location.hash = back; });
          })));
      }
      const closed = f.status === "done" || f.status === "declined";
      const answered = msgs.some((m) => m.staff);
      const first = !!box.querySelector(":scope > .lx-skel");
      // (replaceChildren would show a null as the word "null", so the parts go in through h())
      box.replaceChildren(...h("div", null,
        h("a.lx-fb-back", { href: back }, S.icon("chevronLeft", 15), staff ? "All feedback" : "My feedback"),
        h("div.lx-fb-head", null, h("div.ls-grow", null, h("h2", { text: f.title }), h("div.lx-fb-meta", null, fbKind(f.kind), fbStatus(f.status),
          h("span.ls-sub", { text: `Sent ${shortDate(f.created)}` }))), ...tools),
        h("div.lx-fb-msgs", null, msg(f.by?.name || core.boot.me.name, false, f.created, f.body, f.by?.avatar ?? null),
          ...msgs.map((m) => msg(m.name, m.staff, m.at, m.body, m.avatar))),
        !staff && !answered && !closed ? h("p.ls-sub.lx-fb-wait", { text: "An admin will read this and reply here. You'll get a notification when they do." }) : null,
        h("div.lx-fb-compose", null, reply, h("div.lx-fb-compose-row", null, err, h("span.ls-grow"),
          !staff && closed ? h("span.ls-sub", { text: "Writing again opens it again." }) : null, send))).childNodes);
      if (first) arrive(box, 1);
    };
    // (a reply or status change pushed while this is open shows at once)
    const onEv = (ev) => {
      if (!box.isConnected) { off1?.(); off2?.(); return; }
      if (ev.id === id) load();
    };
    const off1 = core.on("ev:feedback", onEv);
    const off2 = core.on("ev:feedback_new", onEv);
    load();
  }
  function feedbackView(rest) {
    const sec = rest[0] === "mine" ? "mine" : /^\d+$/.test(rest[0] || "") ? "thread" : "new";
    const unread = core.boot.feedbackUnread || 0;
    const nav = h("nav.lx-sub-nav", { "aria-label": "Feedback" }, h("div.ls-sect", { text: "Feedback" }),
      subRow("#/feedback", "Send feedback", "send", sec === "new"),
      h("a.ls-side-row" + (sec !== "new" ? ".on" : ""), { href: "#/feedback/mine", "aria-current": sec !== "new" ? "page" : null },
        h("span.ls-side-icon", null, S.icon("inbox", 18)), h("span.ls-grow.ls-ell", { text: "My feedback" }), unread ? h("span.ls-pill.inline", { text: String(unread) }) : null));
    const pane = h("section.lx-pane");
    if (sec === "thread") fbThread(pane, Number(rest[0]), false, "#/feedback/mine");
    else if (sec === "mine") feedbackMine(pane);
    else feedbackNew(pane);
    showTab(nav);
    return h("div.lx-split", null, nav, pane);
  }
  // (what's being written survives a repaint of the page)
  const fbDraft = { kind: "support", title: "", body: "" };
  function feedbackNew(pane) {
    const err = h("div.ls-form-err");
    const title = h("input.ls-input", { maxLength: 100, placeholder: "A few words about it", value: fbDraft.title, oninput: () => { fbDraft.title = title.value; } });
    const body = h("textarea.ls-input.lx-fb-body-input", { rows: 7, maxLength: 4000, value: fbDraft.body, oninput: () => { fbDraft.body = body.value; } });
    const hint = h("p.ls-sub.lx-fb-hint");
    const kinds = h("div.lx-fb-kinds", { role: "radiogroup", "aria-label": "What is it?" });
    const pick = (id) => {
      fbDraft.kind = id;
      for (const el of kinds.children) { const on = el.dataset.k === id; el.classList.toggle("on", on); el.setAttribute("aria-checked", String(on)); el.tabIndex = on ? 0 : -1; }
      body.placeholder = FB_KINDS.find(([v]) => v === id)[4];
      hint.textContent = id === "support" ? "An admin replies right here, and you get a notification. For a quick question you can also ask a friend in Social." : "";
      hint.hidden = !hint.textContent;
    };
    for (const [id, label, icon, sub] of FB_KINDS) {
      kinds.append(h("button.lx-fb-kind", { type: "button", role: "radio", "data-k": id, onclick: () => pick(id),
        onkeydown: (e) => {
          const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          const i = FB_KINDS.findIndex(([v]) => v === id);
          const next = FB_KINDS[(i + step + FB_KINDS.length) % FB_KINDS.length][0];
          pick(next);
          kinds.querySelector(`[data-k="${next}"]`).focus();
        } },
        h("span.lx-fb-kind-ic", { "data-k": id }, S.icon(icon, 18)), h("div.ls-grow", null, h("b", { text: label }), h("div.ls-sub", { text: sub }))));
    }
    pick(fbDraft.kind);
    const send = btn("ls-btn", [S.icon("send", 16), "Send"], () => busy(send, () => attempt(err, async () => {
      const out = await core.api("feedback_submit", { kind: fbDraft.kind, title: title.value, body: body.value });
      fbDraft.title = fbDraft.body = "";
      toast("Sent. Thanks! Replies show up under My feedback.");
      location.hash = `#/feedback/${out.id}`;
    })));
    pane.append(paneHead("Send feedback", "Ask for help, suggest a game or a feature, or report a bug. The site's admins read every one."),
      h("div.ls-form.lx-fb-form", null, h("div.ls-field", null, h("span.ls-field-label", { text: "What is it?" }), kinds),
        field("Title", title), field("Details", body), hint, err, h("div.lx-form-actions", null, send)));
  }
  async function feedbackMine(pane) {
    pane.append(paneHead("My feedback", "Everything you've sent, and the admins' replies."));
    const list = h("div.lx-table.lx-fb-list", null, skelRows(4));
    pane.append(list);
    let gen = 0;
    const load = async () => {
      const mine = ++gen;
      try {
        const out = await core.api("feedback_mine");
        if (mine !== gen || !list.isConnected) return;
        list.replaceChildren(...(out.items.length ? out.items.map((f) => fbRow(f, `#/feedback/${f.id}`, false))
          : [emptyState("inbox", "Nothing sent yet", "What you send from Send feedback shows up here, with the admins' replies.")]));
        arrive(list);
        const n = out.items.filter((f) => f.unread).length;
        if (n !== (core.boot.feedbackUnread || 0)) { core.boot.feedbackUnread = n; updateBadges(); }
      } catch (e) {
        if (mine !== gen || !list.isConnected) return;
        list.replaceChildren(errorState("Couldn't load your feedback", e.message, () => { list.replaceChildren(skelRows(4)); load(); }));
      }
    };
    const off = core.on("ev:feedback", () => { if (!list.isConnected) { off?.(); return; } load(); });
    load();
  }
  // Admin > Feedback: everyone's, newest activity first, by status and kind.
  const fbFilter = { status: "open", kind: "" };
  function adminFeedback(pane, rest) {
    if (/^\d+$/.test(rest[0] || "")) { fbThread(pane, Number(rest[0]), true, "#/admin/feedback"); return; }
    pane.append(paneHead("Feedback", "Players' support requests, suggestions and bug reports. Reply to answer the player; they get a notification."));
    const tabs = h("div.lx-fb-filters", { role: "group", "aria-label": "Status" });
    const kind = h("select.ls-input.lx-inline-select", { "aria-label": "Kind", onchange: () => { fbFilter.kind = kind.value; reload(); } },
      h("option", { value: "", text: "Every kind" }), ...FB_KINDS.map(([v, l]) => h("option", { value: v, text: l, selected: fbFilter.kind === v })));
    const list = h("div.lx-table.lx-fb-list", null, skelRows(6));
    const more = btn("ls-btn.small.grey.lx-load-more", "Load older", () => busy(more, () => load(true)));
    more.hidden = true;
    pane.append(h("div.lx-fb-tools", null, tabs, h("span.ls-grow"), kind), list, more);
    let before = 0;
    let beforeId = 0;
    let gen = 0;
    const paintTabs = (counts) => {
      tabs.replaceChildren(...[["", "All"], ...Object.entries(FB_STATUS)].map(([v, l]) => {
        const n = v ? counts[v]?.n || 0 : Object.values(counts).reduce((sum, x) => sum + x.n, 0);
        const fresh = v ? counts[v]?.unread || 0 : Object.values(counts).reduce((sum, x) => sum + x.unread, 0);
        return h("button.lx-fb-filter" + (fbFilter.status === v ? ".on" : ""), { type: "button", "aria-pressed": String(fbFilter.status === v), onclick: (e) => {
          // (the pressed one lights at once, not when the list's answer comes)
          for (const b of tabs.children) { b.classList.toggle("on", b === e.currentTarget); b.setAttribute("aria-pressed", String(b === e.currentTarget)); }
          fbFilter.status = v; reload();
        } },
          l, h("span.lx-fb-count" + (fresh ? ".new" : ""), { text: String(n), title: fresh ? `${fresh} new` : null }));
      }));
    };
    const reload = () => { before = 0; beforeId = 0; list.replaceChildren(skelRows(6)); more.hidden = true; load(false); };
    const load = async (older) => {
      const mine = ++gen;
      try {
        const out = await core.api("admin_feedback", { status: fbFilter.status, kind: fbFilter.kind, before, beforeId });
        if (mine !== gen) return;
        list.querySelector(".lx-loading-rows")?.remove();
        paintTabs(out.counts);
        const from = list.children.length;
        for (const f of out.items) { list.append(fbRow(f, `#/admin/feedback/${f.id}`, true)); before = f.updated; beforeId = f.id; }
        arrive(list, from);
        more.hidden = out.items.length < 50;
        if (!list.querySelector(".lx-trow")) list.append(emptyState("inbox", fbFilter.status === "open" ? "Nothing open" : "Nothing here", "New feedback from players shows up here."));
      } catch (e) {
        if (mine !== gen) return;
        list.querySelector(".lx-loading-rows")?.remove();
        if (!older) list.replaceChildren(errorState("Couldn't load feedback", e.message, reload));
        else toast(e.message, true);
      }
    };
    // (new feedback while this is open: the list catches up)
    const off = core.on("ev:feedback_new", () => { if (!list.isConnected) { off?.(); return; } reload(); });
    load(false);
  }

  const SETTINGS = [["account", "My Account", "user"], ["devices", "Devices", "monitor"], ["appearance", "Appearance", "image"], ["notifications", "Notifications", "bell"], ["voice", "Voice", "mic"], ["games", "In-game", "gamepad"], ["storage", "Storage", "folder"], ["privacy", "Privacy", "shield"], ["about", "About", "hand"]];
  // A row of the settings and admin side menus, with its icon.
  const subRow = (href, label, icon, on) => h("a.ls-side-row" + (on ? ".on" : ""), { href, "aria-current": on ? "page" : null },
    h("span.ls-side-icon", null, S.icon(icon, 18)), h("span.ls-grow.ls-ell", { text: label }));
  function settingsView(rest) {
    const sec = SETTINGS.some(([id]) => id === rest[0]) ? rest[0] : "account";
    const nav = h("nav.lx-sub-nav", { "aria-label": "Settings" }, h("div.ls-sect", { text: "User settings" }),
      ...SETTINGS.map(([id, label, icon]) => subRow(`#/settings/${id}`, label, icon, sec === id)),
      h("div.lx-hr"), h("button.ls-side-row.danger", { type: "button", onclick: () => core.logout() }, h("span.ls-side-icon", null, S.icon("logout", 18)), h("span.ls-grow", { text: "Sign out" })));
    const pane = h("section.lx-pane");
    ({ account: accountSettings, devices: deviceSettings, appearance: appearanceSettings, notifications: notifySettings, voice: voiceSettings, games: gameSettings, storage: storageSettings, privacy: privacySettings, about: (el) => FT?.aboutSettings(el) })[sec](pane);
    showTab(nav);
    return h("div.lx-split", null, nav, pane);
  }
  // A switch row; `after` runs once the choice is made (the page shows more or less with it).
  const toggle = (key, label, hint, onBefore, after) => h("label.ls-perm", null, h("div.ls-grow", null, h("div.lx-row-label", { text: label }), hint ? h("div.ls-sub", { text: hint }) : null),
    h("input.ls-switch", { type: "checkbox", role: "switch", checked: !!core.pref(key), onchange: async (e) => {
      const want = e.target.checked;
      if (onBefore && !(await onBefore(want))) { e.target.checked = !want; return; }
      core.setPrefs({ [key]: want }).catch((x) => toast(x.message, true));
      after?.();
    } }));
  // A label on the left, a control on the right (the same row a switch has).
  const setRow = (label, hint, control) => h("div.ls-perm.lx-set-row", null, h("div.ls-grow", null, h("div.lx-row-label", { text: label }), hint ? h("div.ls-sub", { text: hint }) : null), control);
  // A key binding button: the key as a keycap, or "Press a key…" while it listens.
  const keyButton = (pref) => btn("ls-btn.grey.small.lx-keybtn", S.binding === pref ? "Press a key… (Esc cancels)" : [h("kbd.lx-kbd", { text: core.keyLabel(core.pref(pref)) }), "Change"], () => S.manage.bindKey(pref, render),
    null, { "data-focus": pref });
  // Picking from a few choices saves at once (the theme and the setting apply right away).
  const choose = (patch) => {
    const saved = core.setPrefs(patch);
    // (a new layout: the whole launcher crossfades into it, not swapping in one frame)
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("lx-low");
    if (patch.layout && document.startViewTransition && !calm) {
      document.documentElement.classList.add("lx-relayout");
      const vt = document.startViewTransition(() => render());
      vt.ready.catch(() => {}); vt.updateCallbackDone.catch(() => {});
      vt.finished.catch(() => {}).finally(() => document.documentElement.classList.remove("lx-relayout"));
    } else render();
    saved.catch((x) => toast(x.message, true));
  };

  function accountSettings(pane) {
    const me = core.data?.me || core.boot.me;
    const err = h("div.ls-form-err");
    pane.append(paneHead("My Account", "Your name, picture and password."),
      h("div.lx-account-card", null, avatar(me, 88, core.shownStatus()), h("div.ls-grow", null,
        h("div.lx-account-name", null, S.shownEl(me.name), ...S.nametags(me.name, { max: 6 })), h("div.ls-sub", { text: `Username ${me.name} (can't be changed) · member since ${shortDate(me.created)}` }),
        h("div.ls-row-gap.lx-account-btns", null,
          // Display name: anyone, any time (server/social.js display_name); the username stays.
          btn("ls-btn.small", "Change display name", async () => {
            const name = await S.manage.ask("Display name", "What everyone sees instead of your username. Change it whenever you like; leave it empty to show your username. Your username stays the same for signing in, friends and games.", { value: core.data?.me?.displayName || core.boot.me.displayName || "", ok: "Save", maxLength: 32, label: "Display name", placeholder: me.name });
            if (name === null) return;
            try {
              const out = await core.run("display_name", { name });
              core.boot.me.displayName = out.displayName;
              if (core.data?.me) core.data.me.displayName = out.displayName;
              await core.sync?.();
              render();
              toast(out.displayName ? `Display name set to ${out.displayName}.` : "Display name cleared.");
            } catch (e) { toast(e.message || "That didn't save.", true); }
          }),
          btn("ls-btn.small", "Change picture", () => S.ui.pickFile("image/*", async (file) => {
            try {
              const bmp = await createImageBitmap(file);
              const side = Math.min(bmp.width, bmp.height);
              const canvas = h("canvas", { width: 256, height: 256 });
              canvas.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
              let url = canvas.toDataURL("image/webp", 0.85);
              if (!url.startsWith("data:image/webp")) url = canvas.toDataURL("image/jpeg", 0.85);
              await core.run("avatar", { avatar: url });
              await core.reboot();
              render();
            } catch (e) { toast(e.message || "That picture couldn't be read.", true); }
          })),
          me.avatar ? btn("ls-btn.small.grey", "Remove picture", async () => { await core.run("avatar", { avatar: null }); await core.reboot(); render(); }) : null)),
        h("a.ls-btn.small.grey.lx-account-view", { href: `#/profile/${encodeURIComponent(me.name)}` }, S.icon("user", 15), "View profile")));
    const pw = h("input.ls-input", { type: "password", autocomplete: "new-password" });
    const pw2 = h("input.ls-input", { type: "password", autocomplete: "new-password" });
    const save = btn("ls-btn", "Change password", () => attempt(err, async () => {
      if (pw.value !== pw2.value) throw new Error("The new passwords don't match.");
      await busy(save, () => core.api("password", { password: pw.value }));
      pw.value = pw2.value = "";
      toast("Password changed. Your other devices were signed out.");
    }));
    pane.append(group("Change password", "Set a new password any time, even if you've forgotten the old one. Changing it signs out every other device.",
      h("div.lx-narrow.ls-form.lx-flush", null, pwField("New password", pw), pwField("New password again", pw2), err, h("div.lx-form-actions", null, save))));
    if (FT) pane.append(FT.codesGroup());
    // Your profile's showcase: the cover art across its top and a pinned game at the front (everyone who can see your profile sees them).
    const gameOpts = (none, cur) => [h("option", { value: "", text: none, selected: !cur }), ...[...core.boot.games].sort((a, b) => a.name.localeCompare(b.name)).map((g) => h("option", { value: g.id, text: g.name, selected: g.id === cur }))];
    const pickPref = (key, none, label) => h("select.ls-input.lx-inline-select", { "aria-label": label, onchange: (e) => core.setPrefs({ [key]: e.target.value }).then(() => toast("Saved. It shows on your profile.")).catch((x) => toast(x.message, true)) }, ...gameOpts(none, core.pref(key)));
    pane.append(group("Profile showcase", "What everyone sees on your profile, in every layout.",
      setRow("Cover", "The game whose art goes across the top of your profile.", pickPref("cover", "Most played (automatic)", "Profile cover")),
      setRow("Pinned game", "Shown first on your profile, with a pin.", pickPref("pin", "Nothing pinned", "Pinned game"))));
    pane.append(group("Site tour", "A walk through everything the launcher can do: games, installs, streaming, themes, friends and more.",
      h("div.ls-row-gap", null, btn("ls-btn.small", [S.icon("play", 15), "Take the tour"], () => withTour((t) => t.show("full"))),
        btn("ls-btn.small.grey", "What's new", () => withTour((t) => t.show("new"))))));
  }
  async function deviceSettings(pane) {
    pane.append(paneHead("Devices", "Browsers signed in to your account. Sign out any you don't recognize, then change your password."));
    const list = h("div", null, skelRows(3, ".lx-skel-sq"));
    const box = group("Signed-in devices", null, list);
    // Signing out everywhere else sits apart, in its own red-edged card under the list.
    const danger = h("div");
    pane.append(box, danger);
    const paint = (out) => {
      danger.replaceChildren(...(out.sessions.length > 1 ? [dangerZone("Sign out every other device", "Everywhere but this browser. Do it if you see a device you don't recognize, then change your password.",
        btn("ls-btn.red.small", "Sign out all other devices", async () => { if (await S.manage.confirm("Sign out every other device", "Every browser but this one is signed out of your account.", { ok: "Sign out", danger: true })) paint(await core.api("session_revoke", { all: true })); }))] : []));
      box.querySelector(".lx-group-head h3").replaceChildren("Signed-in devices", countPill(out.sessions.length));
      clearFor(list);
      for (const s of out.sessions) {
        list.append(h("div.ls-friend-row.lx-device" + (s.current ? ".cur" : ""), null, h("div.lx-device-ic", null, S.icon(/Android|iOS/.test(s.agent) ? "phoneDevice" : "monitor", 20)),
          h("div.ls-grow", null, h("b", { text: s.agent }), s.current ? h("span.lx-tag", { text: "This device" }) : null,
            h("div.ls-sub", { text: `Signed in ${shortDate(s.created)} · last active ${core.ago(s.lastUsed)}` })),
          s.current ? null : btn("ls-btn.small.grey", "Sign out", async () => paint(await core.api("session_revoke", { id: s.id })))));
      }
    };
    const fill = async () => { try { paint(await core.api("sessions")); } catch (e) { list.replaceChildren(errorState("Couldn't load your devices", e.message, () => { list.replaceChildren(skelRows(3, ".lx-skel-sq")); fill(); })); } };
    fill();
  }
  // ---- the site tour (tour.js): once per account after this update, and for every new account ----
  // (its script and styles load only when it's going to show: most visits are by people who've seen
  // it, and every page used to download and parse both. Same seen check as tour.js.)
  let TOUR = null, tourLoad = null;
  // (must match tour.js TOUR_VERSION: a newer version shows the tour to everyone again)
  const TOUR_V = "4";
  const tourSeen = () => { if (core.pref("tour") === TOUR_V) return true; try { return localStorage.getItem("lx-tour-seen") === TOUR_V; } catch { return false; } };
  // (the layout poll, shown by tour.js after the tour: same check as its polled())
  const pollDone = () => { if (core.pref("layoutPoll")) return true; try { return localStorage.getItem("lx-layout-poll") === String(core.boot?.me?.id ?? core.boot?.me?.name ?? ""); } catch { return false; } };
  const loadTour = () => (tourLoad ||= new Promise((ok) => {
    const css = h("link", { rel: "stylesheet", href: "/launcher/tour.css" });
    const js = h("script", { src: "/launcher/tour.js" });
    let left = 2; const one = () => { if (--left === 0) ok(); };
    css.onload = css.onerror = one; js.onload = js.onerror = one;
    document.head.append(css, js);
  }).then(() => (TOUR ||= globalThis.LauncherTour?.({ h, S, core, avatar, artFor, choose, toast, route }) || null)));
  const withTour = (fn) => { loadTour().then((t) => { if (t) fn(t); }); };
  // ---- the secret hunt (secret.js, server/hunt.js): its script loads only for players who entered
  // the Konami code (boot.vx), or the moment someone enters it. Nobody else downloads anything. ----
  let SECRET = null, secretLoad = null;
  const loadSecret = () => (secretLoad ||= new Promise((ok) => {
    const css = h("link", { rel: "stylesheet", href: "/launcher/secret.css" });
    const js = h("script", { src: "/launcher/secret.js" });
    let left = 2; const one = () => { if (--left === 0) ok(); };
    css.onload = css.onerror = one; js.onload = js.onerror = one;
    document.head.append(css, js);
  }).then(() => (SECRET ||= globalThis.LauncherSecret?.({ h, S, core, toast, route, choose }) || null)));
  const withSecret = (fn) => { loadSecret().then((x) => { if (x) fn(x); }); };
  {
    // Up Up Down Down Left Right Left Right B A; on touch screens: swipes for the arrows, then two taps.
    const CODE = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
    let at = 0;
    const step = (k) => {
      at = k === CODE[at] ? at + 1 : k === CODE[0] ? (at === 2 ? 2 : 1) : 0;
      if (at === CODE.length) { at = 0; if (core.boot?.me) withSecret((x) => x.konami()); }
    };
    addEventListener("keydown", (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t instanceof Element && t.closest("input, textarea, select, [contenteditable='true']")) return;
      step(e.key.length === 1 ? e.key.toLowerCase() : e.key);
    });
    // Breadcrumb for everyone who hasn't found it: on about 1 visit in 20, the arrows drift past once,
    // faintly, along the bottom of the launcher. Nothing else changes.
    if (Math.random() < 0.05 && !matchMedia("(prefers-reduced-motion: reduce)").matches) setTimeout(() => {
      if (!core.boot?.me || core.boot.vx) return;
      const a = h("div", { "aria-hidden": "true", text: "↑ ↑ ↓ ↓ ← → ← → B A",
        style: "position:fixed;left:0;bottom:10px;z-index:5;pointer-events:none;font:600 13px ui-monospace,Consolas,monospace;letter-spacing:.3em;color:currentColor;opacity:0;white-space:nowrap" });
      document.body.append(a);
      a.animate([{ opacity: 0, transform: "translateX(-40vw)" }, { opacity: 0.22, offset: 0.3 }, { opacity: 0.22, offset: 0.7 }, { opacity: 0, transform: "translateX(110vw)" }],
        { duration: 9000, easing: "linear" }).onfinish = () => a.remove();
    }, 20_000 + Math.random() * 40_000);
    let sx = 0, sy = 0;
    addEventListener("touchstart", (e) => { if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } }, { passive: true });
    addEventListener("touchend", (e) => {
      const t = e.changedTouches[0]; if (!t) return;
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 40) { if (at >= 8) step(at === 8 ? "b" : "a"); return; }
      step(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "ArrowRight" : "ArrowLeft") : (dy > 0 ? "ArrowDown" : "ArrowUp"));
    }, { passive: true });
  }
  function appearanceSettings(pane) {
    // (the launcher is dark only: the Dark / Light / Match device choice was removed on 2026-12-01)
    pane.append(paneHead("Appearance", "How the launcher looks on this account, on every device."));
    // The colour theme: a live swatch each. Pointing at one (or focusing it) shows it on the whole
    // launcher; leaving puts the saved one back; picking saves it.
    const pal = core.pref("palette");
    const root = document.documentElement;
    const peek = (k) => { core.previewPalette = k; core.showPalette(k || core.pref("palette")); };
    addEventListener("hashchange", () => peek(null), { once: true });
    const PALETTES = [["deepblue", "Deep Blue", "The default"], ["aurora", "Aurora", "Northern lights"], ["midnight", "Midnight", "Nearly black"], ["sunset", "Sunset", "Warm dusk"],
      ["ocean", "Ocean Depths", "Light from above"], ["ember", "Ember", "Campfire at night"], ["forest", "Forest", "Sun through leaves"], ["rose", "Rose Quartz", "Soft and frosted"],
      ["mono", "Monochrome", "Grays only"], ["accent", "Custom Color", "Pick any color"], ["starfield", "Starfield", "Drifting stars"], ["nebula", "Nebula", "A turning space cloud"],
      ["horizon", "Grid Horizon", "Neon synthwave"], ["bokeh", "Bokeh", "Soft city lights"], ["timeofday", "Time of Day", "Follows your clock"]];
    const accent = core.accentVars(core.pref("accent"));
    pane.append(group("Color theme", "Colors across the launcher, and the moving background on the console layouts.",
      h("div.lx-themes.lx-palettes", { role: "radiogroup", "aria-label": "Color theme", onpointerleave: () => peek(null), onfocusout: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) peek(null); } },
        ...PALETTES.map(([k, l, sub]) => h("button.lx-theme-opt" + (pal === k ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(pal === k), "data-palette": k,
          onpointerenter: () => peek(k), onfocus: () => peek(k),
          onclick: () => { core.previewPalette = null; if (core.pref("palette") !== k) choose({ palette: k }); } },
          h("span.lx-theme-prev.lx-pal-prev", { "aria-hidden": "true", "data-theme": k, style: k === "accent" ? `--g: ${accent["--t-glow-1"]}; --a: ${accent["--t-accent"]}` : null }, h("i.sky"), h("i.glow"), h("i.card"), h("i.chip")),
          h("span.lx-theme-name", null, h("span.lx-theme-tick", null, S.icon("check", 12)), l),
          h("span.lx-layout-from", { text: sub }))))),
      pal === "accent" ? group("Custom Color", "Pick the color the whole launcher uses: buttons, highlights, glows and the console background. Very dark colors are lightened a little so text still reads.",
        h("div.lx-accent-row", { role: "radiogroup", "aria-label": "Custom color" },
          ...["#4b7bff", "#22c3ee", "#2fd27a", "#a3e635", "#ffc53d", "#ff8a3d", "#ff4d5e", "#f472b6", "#b06cff", "#94a3b8"].map((c) =>
            h("button.lx-accent-sw" + (core.pref("accent").toLowerCase() === c ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(core.pref("accent").toLowerCase() === c), "aria-label": c, title: c,
              style: "--c: " + c, onclick: () => choose({ accent: c }) })),
          h("label.lx-accent-more", { title: "Any other color" }, h("input.lx-accent-pick", { type: "color", value: core.pref("accent"), "aria-label": "Any other color",
            oninput: (e) => { for (const [k, v] of Object.entries(core.accentVars(e.target.value))) root.style.setProperty(k, v); },
            onchange: (e) => choose({ accent: e.target.value }) }), h("span", { text: "Any color…" })))) : "",
      group("Background motion", null, toggle("bgMotion", "Animated backgrounds", "The console layouts' backgrounds drift slowly. Off: they hold still. (Always still when the device asks for less motion.)")));
    // The library home's layout: the normal one, or one of the two console-style homes (console.js).
    const lay = core.pref("layout");
    pane.append(group("Layout", "How the library's home screen looks. Every layout works with a controller: the D-pad or stick moves, A opens, B goes back, LB / RB switch pages, LT / RT switch a page's tabs.",
      h("div.lx-themes", { role: "radiogroup", "aria-label": "Layout" }, ...[["classic", "Classic", "Inspired by Steam"], ["row", "Console: Row", "Inspired by PS5"], ["tiles", "Console: Tiles", "Inspired by Xbox"]].map(([k, l, from]) =>
        h("button.lx-theme-opt" + (lay === k ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(lay === k), onclick: () => { if (core.pref("layout") !== k) choose({ layout: k }); } },
          h("span.lx-theme-prev.lx-layout-prev.l-" + k, { "aria-hidden": "true" }, ...(k === "classic" ? [h("i.bar"), h("i.side"), h("i.card"), h("i.card")]
            : k === "row" ? [h("i.bg"), h("i.t"), h("i.t"), h("i.t"), h("i.t"), h("i.t"), h("i.name"), h("i.go")]
            : [h("i.bg"), h("i.big"), h("i.s"), h("i.s"), h("i.s"), h("i.s"), h("i.s"), h("i.s")])),
          h("span.lx-theme-name", null, h("span.lx-theme-tick", null, S.icon("check", 12)), l),
          h("span.lx-layout-from", { text: from }))))));
  }
  function notifySettings(pane) {
    const desktopOk = async (want) => {
      if (!want) return true;
      if (!("Notification" in globalThis)) { toast("This browser can't show desktop notifications.", true); return false; }
      if (Notification.permission === "granted") return true;
      const p = await Notification.requestPermission();
      if (p !== "granted") toast("Notifications are blocked for this site in the browser.", true);
      return p === "granted";
    };
    pane.append(paneHead("Notifications", "What makes a sound or pops up."),
      group("Messages", "Do Not Disturb (from your status) hides all pop-ups.",
        toggle("sounds", "Sounds", "Short sounds for messages, mentions and voice."),
        // (the console layouts' menu sounds: console.js lxSound; a sample plays as it's turned on)
        toggle("uiSounds", "Console menu sounds", "Soft clicks as you move around the Row and Tiles layouts, like a console's menus.", null, () => { if (core.pref("uiSounds")) globalThis.lxSound?.("select", true); }),
        toggle("dmToasts", "Pop-ups for direct and group messages"),
        toggle("mentionsOnly", "Only pop up for @mentions")),
      group("Desktop", null, toggle("desktop", "Desktop notifications", "When this tab is in the background.", desktopOk)));
    if (FT) pane.append(FT.pushGroup());
  }
  function voiceSettings(pane) {
    pane.append(paneHead("Voice", "Voice chat connects you straight to the other people in the call (peer-to-peer). Nothing is recorded or stored. Some networks block this, and then calls can't connect."),
      group("Talking", null, toggle("ptt", "Push to talk", "Only send your voice while you hold a key.", null, render),
        core.pref("ptt") ? setRow("Talk key", "Hold it to talk.", keyButton("pttKey")) : null));
    const meter = h("div.lx-meter", null, h("span"));
    let stream = null;
    let timer = null;
    let ctx = null;
    const stop = () => {
      clearInterval(timer);
      removeEventListener("pagehide", stop);
      for (const track of stream?.getTracks() || []) track.stop();
      stream = null;
      ctx?.close().catch(() => {});
      ctx = null;
      test.textContent = "Test microphone";
      meter.firstChild.style.width = "0";
    };
    const test = btn("ls-btn.grey", "Test microphone", async () => {
      if (stream) { stop(); return; }
      test.disabled = true;
      test.textContent = "Opening microphone…";
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        if (!meter.isConnected) return stop();
        addEventListener("pagehide", stop, { once: true });
        ctx = new AudioContext();
        const a = ctx.createAnalyser();
        ctx.createMediaStreamSource(stream).connect(a);
        const buf = new Uint8Array(512);
        test.textContent = "Stop test";
        timer = setInterval(() => {
          if (!meter.isConnected || !stream.active) { stop(); return; }
          a.getByteTimeDomainData(buf);
          let sum = 0;
          for (const b of buf) sum += ((b - 128) / 128) ** 2;
          meter.firstChild.style.width = Math.min(100, Math.sqrt(sum / buf.length) * 400) + "%";
        }, 80);
      } catch {
        stop();
        if (meter.isConnected) toast("Couldn't open the microphone. Check the browser's site settings.", true);
      } finally { test.disabled = false; }
    });
    pane.append(group("Microphone", "Talk and the bar moves if the browser hears you.", h("div.lx-mic", null, test, meter)));
  }
  function quickLinkSettings() {
    const input = h("input.ls-input", { type: "url", placeholder: "https://example.com", value: core.pref("quickLink") || "",
      "aria-label": "Quick redirect URL", spellcheck: false, autocomplete: "off", maxLength: 2048 });
    const status = h("div.ls-sub", { role: "status", id: "quick-link-status" });
    input.setAttribute("aria-describedby", status.id);
    const save = h("button.ls-btn", { type: "submit", text: "Save" });
    const clear = btn("ls-btn.grey", "Disable", () => submit(""));
    async function submit(value) {
      const url = core.quickLinkURL(value);
      if (value && !url) {
        status.textContent = "Enter a full http:// or https:// link without a username or password.";
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      input.removeAttribute("aria-invalid");
      input.disabled = save.disabled = clear.disabled = true;
      status.textContent = "Saving…";
      try {
        await core.saveQuickLink(url);
        input.value = url;
        status.textContent = url ? "Shortcut saved." : "Shortcut disabled.";
      } catch (error) { status.textContent = error.message; }
      finally {
        input.disabled = save.disabled = false;
        clear.disabled = !core.pref("quickLink");
      }
    }
    clear.disabled = !input.value;
    input.oninput = () => {
      input.removeAttribute("aria-invalid");
      status.textContent = "";
    };
    const form = h("form.lx-inline-form.lx-quick-link", { noValidate: true, onsubmit: (event) => {
      event.preventDefault();
      if (!save.disabled) submit(input.value.trim());
    } }, input, save, clear);
    return group("Quick redirect", "Press Shift + Backslash (\\) to open this link in the current tab from the launcher or a game. Games may ask before you leave.", form, status);
  }
  function gameSettings(pane) {
    pane.append(paneHead("In-game", "Shortcuts, social controls and activity status."),
      quickLinkSettings(),
      group("Social hotkey", null, setRow("Open social in a game", "Opens chat, friends and voice on top of the game.", keyButton("hotkey"))),
      group("Auto-away", "After this long without touching anything, you show as Away. Friends can still join your game.",
        h("div.ls-seg", { role: "radiogroup", "aria-label": "Auto-away" }, ...[5, 10, 15, 30, 0].map((m) => btn("ls-seg-btn" + (core.pref("afk") === m ? ".on" : ""), m ? `${m} min` : "Off",
          () => { if (core.pref("afk") !== m) choose({ afk: m }); }, null, { role: "radio", "aria-checked": String(core.pref("afk") === m) })))));
  }
  // ---- Storage: the games loaded in this browser, what they take, keeping them, installing from the site ----
  const sizeText = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
  async function storageInfo() {
    const [names, est, kept] = await Promise.all([
      cacheDirectory(),
      navigator.storage?.estimate?.().catch(() => null),
      navigator.storage?.persisted?.().catch(() => null),
    ]);
    const available = core.boot.games.filter((g) => g.path && GAME_FILE[g.id]);
    const games = await Promise.all(available.map(async (g) => {
      const have = await installedBuild(g.id, names);
      let bytes = null;
      if (have !== false && names?.has(g.id + "-meta")) {
        try {
          const res = await caches.match("/games/" + g.id + "/__install.json", { cacheName: g.id + "-meta" });
          if (res) bytes = Number((await res.json()).bytes) || 0;
        } catch {}
      }
      const loaded = have !== undefined ? have !== false : bytes !== null ||
        [...(names || [])].some((n) => n.startsWith(g.id + "-") && n !== g.id + "-meta");
      if (have !== undefined) installed.set(g.id, have);
      return { g, bytes: loaded ? bytes : null, loaded };
    }));
    return { est, kept, games };
  }
  function storageSettings(pane) {
    const body = h("div.lx-store", null, h("div.lx-skel.lx-store-skel"));
    pane.append(paneHead("Storage", "Games are kept in this browser, on this device. Here's what they take."), body);
    const paint = async () => {
      const [{ est, kept, games }] = await Promise.all([storageInfo(), checkPartial()]);
      if (!body.isConnected) return;
      const loaded = games.filter((x) => x.loaded).sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
      const ready = games.filter((x) => !x.loaded && hosted.has(x.g.id) && !partial[x.g.id]).sort((a, b) => a.g.name.localeCompare(b.g.name));
      const used = est?.usage || 0;
      const keepBtn = btn("ls-btn.small", "Keep my games", async () => {
        const ok = await navigator.storage?.persist?.().catch(() => false);
        toast(ok ? "Done: this browser will keep your games." : "This browser said no for now. It usually allows it once the site is used more, or installed as an app.", !ok);
        paint();
      });
      const row = (x, ...actions) => h("div.lx-store-row", null, h("span.lx-store-ic", null, artFor(x.g, "icon")),
        h("div.ls-grow", null, h("div.lx-row-label", { text: x.g.name }), h("div.ls-sub", { text: x.loaded ? (x.bytes ? sizeText(x.bytes) : "Loaded") : "Not loaded" })), ...actions);
      body.replaceChildren(
        group("Space", null,
          // (only what the site uses: the browser's "room left" number was wrong too often, the user 2026-11-27)
          used ? h("p.lx-group-text", { text: `This site uses ${sizeText(used)} in this browser.` }) : "",
          setRow("Keep my games", kept ? "On: the browser won't clear them when the device runs low on space." : "Off: if the device runs very low on space, the browser may clear games, and you'd load them again.",
            kept ? h("span.lx-store-on", null, S.icon("check", 16), "Kept") : keepBtn)),
        group(["Loaded in this browser", countPill(loaded.length)], null,
          ...(loaded.length ? loaded.map((x) => row(x, jobOf(x.g.id) ? jobBox(x.g, ".small") : h("a.ls-btn.small.grey", { href: `#/library/${x.g.id}`, text: "Open" }),
            jobOf(x.g.id) ? null : btn("ls-btn.small.grey", "Remove…", async () => {
              if (!(await S.manage.confirm(`Remove ${x.g.name}?`, `This frees ${x.bytes ? sizeText(x.bytes) : "the space it takes"} in this browser. Your saves stay, and you can install it again any time.`, { ok: "Remove", danger: true }))) return;
              INST?.remove(x.g);
            })))
            : [emptyState("folder", "No games loaded here yet", "Games you install show up here with the space they take.")])),
        // Downloads that stopped part way: their pieces wait here (up to a week) so RESUME carries on.
        ...(() => {
          const stopped = (core.boot.games || []).filter((g) => partial[g.id] && !jobOf(g.id));
          return stopped.length ? [group(["Unfinished downloads", countPill(stopped.length)], "Saved so the download can carry on where it stopped. They're deleted by themselves after a week, or once the game is installed.",
            ...stopped.map((g) => h("div.lx-store-row", null, h("span.lx-store-ic", null, artFor(g, "icon")),
              h("div.ls-grow", null, h("div.lx-row-label", { text: g.name }), h("div.ls-sub", { text: hostedSize[g.id] ? `${sizeText(partial[g.id])} of ${sizeText(hostedSize[g.id])} (${pctOf(g.id)}%)` : sizeText(partial[g.id]) })),
              btn("ls-btn.small", [S.icon("download", 15), "Resume"], () => startInstall(g)),
              btn("ls-btn.small.grey", "Delete…", async () => {
                if (!(await S.manage.confirm(`Delete ${g.name}'s unfinished download?`, `This frees ${sizeText(partial[g.id])}. Installing it later starts the download from the beginning.`, { ok: "Delete", danger: true }))) return;
                await clearPartial(g.id);
                toast(`${g.name}'s unfinished download was deleted.`);
                paint();
              }))))] : [];
        })(),
        ...(ready.length ? [group(["Install from the site", countPill(ready.length)], "No game file needed: these download straight from this site.",
          ...ready.map((x) => row(x, jobOf(x.g.id) ? jobBox(x.g, ".small") : btn("ls-btn.small", [S.icon("download", 15), "Install"], () => startInstall(x.g)))))] : []));
    };
    paint();
  }

  function privacySettings(pane) {
    const d = core.data;
    const blocked = d?.blocked || [];
    pane.append(paneHead("Privacy", "Blocked people can't find you, send you requests or message you, and their messages in servers are hidden for you."),
      group(["Blocked", countPill(blocked.length)], null, ...(blocked.length ? blocked.map((n) => h("div.ls-friend-row", null, avatar({ name: n }, 32), h("b.ls-grow", { text: n }),
        btn("ls-btn.small.grey", "Unblock", async () => { await core.run("unblock", { name: n }); render(); }))) : [emptyState("shield", "You haven't blocked anyone", "People you block show up here.")])),
      group("Direct messages", null, h("p.lx-group-text", { text: "Friends and people who share a server with you can message you." })));
  }

  // ---- admin ----
  const ADMIN_EXTRA = [["health", "Game health", "activity"], ["online", "Who's online", "users"], ["lookup", "Player lookup", "search"], ["reports", "Reports", "alert"], ["errors", "Errors", "alert"], ["announce", "Announcements", "megaphone"], ["digest", "Weekly digest", "file"], ["collections", "Collections", "library"], ["hosted", "Hosted servers", "monitor"], ["mods", "Balatro mods", "plus"], ["tests", "Test accounts", "user"]];
  const ADMIN = [["overview", "Overview", "home"], ["usage", "Usage", "activity"], ["accounts", "Accounts", "users"], ["games", "Game library", "library"], ["servers", "Servers", "chat"], ["site", "Site", "globe"], ["feedback", "Feedback", "inbox"], ["horizon", "Horizon", "gamepad"], ["tags", "Name tags", "crown"], ["admins", "Admins", "shield"], ["audit", "Audit log", "file"], ...ADMIN_EXTRA];
  // The admin pages in four groups (the menu's headings and the Overview's cards).
  const ADMIN_GROUPS = [["People", ["accounts", "lookup", "online", "reports", "admins", "tests"]], ["Games", ["games", "health", "collections", "mods", "hosted", "horizon"]],
    ["Community", ["servers", "feedback", "tags", "announce"]], ["Site", ["usage", "digest", "errors", "site", "audit"]]];
  // What each admin page is for, on the Overview's tiles.
  const ADMIN_HINT = { health: "Installs, players and failed starts per game", online: "Who's on, open rooms and calls", lookup: "One player's account, history and reports", reports: "Players' reports", errors: "Browser errors, grouped",
    announce: "Site notices and status page problems", digest: "This week against last week", collections: "Groups of games on the Collections page", hosted: "Minecraft servers players run themselves", mods: "One-press mods from your Google Drive", tests: "Your TEST accounts", usage: "Plan allowances left, and who uses the most", accounts: "Find anyone; suspend, ban or recover", games: "Add, edit and schedule library games",
    servers: "Every social server and its size", feedback: "Players' support requests and suggestions", horizon: "The Sequel: border tiers, tribute and rewards", tags: "Tags people wear by their name on the website", site: "Banner, sign-up phrase, invite codes and links", admins: "Who has which admin permissions", audit: "Every admin action and sign-in event" };
  // Colour themes and layouts by id (Admin: an account's look, Usage's Themes and layouts).
  const LOOK_NAMES = { deepblue: "Deep Blue", aurora: "Aurora", midnight: "Midnight", sunset: "Sunset", ocean: "Ocean Depths", ember: "Ember", forest: "Forest", rose: "Rose Quartz",
    mono: "Monochrome", accent: "Custom Color", starfield: "Starfield", nebula: "Nebula", horizon: "Grid Horizon", bokeh: "Bokeh", timeofday: "Time of Day", classic: "Classic", row: "Row", tiles: "Tiles" };
  const lookText = (l) => `${LOOK_NAMES[l.palette] || l.palette}${l.accent ? ` (${l.accent})` : ""} theme · ${LOOK_NAMES[l.layout] || l.layout} layout · ${l.mode === "light" ? "light" : l.mode === "system" ? "follows the device" : "dark"} mode`;
  let adminInfo = null;
  function adminView(rest) {
    const sec = ADMIN.some(([id]) => id === rest[0]) ? rest[0] : "overview";
    const pane = h("section.lx-pane.lx-pane-wide.lx-admin");
    // (the first time, the menu's rows are placeholders until the answer comes)
    const nav = h("nav.lx-sub-nav.lx-admin-nav", { "aria-label": "Admin" }, h("div.ls-sect", { text: "Admin" }),
      ...ADMIN.slice(0, 5).map(() => h("div.lx-skel-side", { "aria-hidden": "true" }, h("i.lx-skel"), h("i.lx-skel"))));
    // The menu paints from the last answer at once (no pop-in), then again with the new one.
    let navKey = null;
    const paintNav = () => {
      const can = (p) => adminInfo?.head || adminInfo?.perms.includes(p);
      const shown = { ...ADMINX?.shown(can, !!adminInfo?.head), overview: true, usage: can("view_usage"), accounts: can("view_accounts"), games: can("game_registry"), servers: can("servers"), site: adminInfo?.head || can("site_settings") || can("banner") || can("invite_codes"), feedback: can("feedback"), horizon: can("horizon"), tags: can("name_tags"), admins: adminInfo?.head, audit: can("view_audit") };
      // (painted again only when the answer changes what it shows, so a focused row stays put)
      const key = ADMIN.filter(([id]) => shown[id]).map(([id]) => id).join();
      if (key === navKey) return;
      navKey = key;
      nav.replaceChildren(h("div.ls-sect", { text: core.boot.head ? "Admin · head admin" : "Admin" }), subRow("#/admin/overview", "Overview", "home", sec === "overview"));
      const byId = Object.fromEntries(ADMIN.map((a) => [a[0], a]));
      const grouped = new Set(ADMIN_GROUPS.flatMap(([, ids]) => ids));
      for (const [name, ids] of [...ADMIN_GROUPS, ["More", ADMIN.map((a) => a[0]).filter((id) => id !== "overview" && !grouped.has(id))]]) {
        const rows = ids.filter((id) => shown[id] && byId[id]);
        if (!rows.length) continue;
        nav.append(h("div.ls-sect.lx-admin-sect", { text: name }), ...rows.map((id) => subRow(`#/admin/${id}`, byId[id][1], byId[id][2], sec === id)));
      }
      showTab(nav);
    };
    // Boot brings this account's admin permissions, so the menu and any page
    // but Overview (which shows admin_overview's numbers) open at once, with
    // admin_overview asked for beside them instead of before them.
    adminInfo ||= { head: !!core.boot.head, perms: Array.isArray(core.boot.admin) ? core.boot.admin : [] };
    paintNav();
    const early = sec !== "overview";
    const open = () => {
      pane.replaceChildren();
      ({ overview: adminOverview, usage: adminUsage, accounts: adminAccounts, games: adminGames, servers: adminServers, site: adminSite, feedback: adminFeedback, horizon: (el) => SQ.admin(el), tags: adminNametags, admins: adminAdmins, audit: adminAudit, ...(ADMINX?.pages || {}) })[sec](pane, rest.slice(1));
    };
    const load = async () => {
      if (early) open();
      try {
        adminInfo = await core.api("admin_overview");
        paintNav();
        if (!early) { open(); arrive(pane, 1); }
      } catch (e) {
        if (early) return; // (the page's own call shows what went wrong)
        pane.replaceChildren(paneHead("Admin", null), errorState("Couldn't load the admin pages", e.message, () => { pane.replaceChildren(paneHead(label, null), skelRows(4)); load(); })); }
    };
    const label = ADMIN.find(([id]) => id === sec)[1];
    // While it loads: the page's own shape (number cards and cards, or a list).
    const head = paneHead(label, null);
    head.firstChild.append(h("div.lx-skel.lx-skel-sub")); // (where the page's description goes, so nothing jumps)
    pane.append(head, ...adminSkel(sec));
    load();
    return h("div.lx-split", null, nav, pane);
  }
  const can = (p) => adminInfo?.head || adminInfo?.perms.includes(p);
  // The admin pages (other than Overview) this admin can open.
  const adminShown = () => ({ ...ADMINX?.shown(can, !!adminInfo?.head), usage: can("view_usage"), accounts: can("view_accounts"), games: can("game_registry"), servers: can("servers"), site: !!(adminInfo?.head || can("site_settings") || can("banner") || can("invite_codes")), feedback: can("feedback"), horizon: can("horizon"), tags: can("name_tags"), admins: !!adminInfo?.head, audit: can("view_audit") });
  const skelStats = (n, cls = "") => h("div.lx-stats" + cls, { "aria-busy": "true", "aria-label": "Loading" }, ...Array.from({ length: n }, () => h("div.lx-skel.lx-skel-stat")));
  const adminSkel = (sec) => sec === "overview" ? [skelStats(4), h("div.lx-agrps", { "aria-hidden": "true" }, ...Array.from({ length: 4 }, () => h("div.lx-skel.lx-skel-agrp")))]
    : sec === "usage" ? [skelStats(3, ".lx-usage-stats"), h("div.lx-skel.lx-skel-card"), h("div.lx-skel.lx-skel-card")]
      : sec === "site" || sec === "horizon" ? [h("div.lx-skel.lx-skel-card"), h("div.lx-skel.lx-skel-card")]
        : [h("div.lx-table", null, skelRows(5))];
  function adminOverview(pane) {
    const c = adminInfo.counts;
    // (online now carries a meter: the share of all accounts that are on right now)
    const onlinePct = c.users ? Math.min(100, (c.online / c.users) * 100) : 0;
    const stat = (n, label, icon, extra) => h("div.lx-stat", null, h("span.lx-stat-ic", null, S.icon(icon, 16)), h("div.lx-stat-n", { text: Number(n).toLocaleString() }), h("div.ls-sub", { text: label }), extra);
    // Where to go from here: one tile per admin page this admin can open.
    const shown = adminShown();
    // (one card per group, its pages as compact rows: name and what it's for)
    const byId = Object.fromEntries(ADMIN.map((a) => [a[0], a]));
    const grouped = new Set(ADMIN_GROUPS.flatMap(([, ids]) => ids));
    const tiles = [...ADMIN_GROUPS, ["More", ADMIN.map((a) => a[0]).filter((id) => id !== "overview" && !grouped.has(id))]].map(([name, ids]) => {
      const rows = ids.filter((id) => shown[id] && byId[id]);
      return rows.length ? h("section.lx-agrp", null, h("div.lx-agrp-h", { text: name }), ...rows.map((id) => h("a.lx-arow", { href: `#/admin/${id}` },
        h("span.lx-arow-ic", null, S.icon(byId[id][2], 16)), h("span.lx-arow-t", null, h("b", { text: byId[id][1] }), h("span.ls-sub", { text: ADMIN_HINT[id] || "" }))))) : null;
    }).filter(Boolean);
    pane.append(paneHead("Overview", "Admins never see anyone's messages."),
      h("div.lx-stats", null, stat(c.users, "accounts", "users"),
        stat(c.online, `online now · ${onlinePct >= 10 || !onlinePct ? Math.round(onlinePct) : onlinePct.toFixed(1)}% of accounts`, "activity", h("div.lx-bar.lx-stat-bar", null, h("span", { style: { width: `${Math.max(onlinePct, c.online ? 1 : 0)}%` } }))),
        stat(c.servers, "servers", "chat"), stat(c.sessions, "signed-in devices", "monitor")),
      ...(tiles.length ? [h("div.lx-agrps", null, ...tiles)] : []),
      // (the permission list folds away: it's long and rarely read)
      h("details.lx-group.lx-perm-fold", null, h("summary.lx-perm-sum", null, S.icon("shield", 16), h("b", { text: adminInfo.head ? "You are the head admin" : "Your admin permissions" }), countPill(adminInfo.perms.length), h("span.ls-grow"), S.icon("chevronDown", 16)),
        h("div.lx-group-body", null, adminInfo.head ? h("p.ls-sub.lx-perm-note", { text: "You have every permission, and only you can manage admins, the banner and the sign-up phrase. Nobody can act on your account from here." }) : null,
          h("ul.lx-perm-list", null, ...adminInfo.perms.map((p) => h("li", null, h("span.lx-perm-tick", null, S.icon("check", 14)), h("span", { text: adminInfo.permInfo[p] || p })))))));
  }
  // Usage: what's left of the Workers Paid plan's monthly allowances this billing
  // cycle (server/usage.js), with what going over would cost
  async function adminUsage(pane) {
    const fmt = (n, unit) => {
      if (unit === "bytes") return n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e11 ? 0 : 2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`;
      const s = n >= 1e9 ? `${+(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : String(Math.round(n));
      return unit && unit !== "rows" ? `${s} ${unit}` : s;
    };
    const day = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
    const skel = () => adminSkel("usage");
    const body = h("div.lx-usage", null, ...skel()), err = h("div.ls-form-err.lx-usage-msg");
    // Players using the most (server/usage.js playerUsage): counted by the site
    // itself, since Cloudflare's numbers are for the whole account.
    let span = "week", everyone = false;
    const SPANS = [["today", "Today"], ["week", "Last 7 days"], ["cycle", "This cycle"]];
    const playersCard = (p) => {
      const list = h("div.lx-players");
      const card = group("Players using the most", "Each player's requests to the site, database rows read and written, and messages on the live connection. The share weighs each one by how much of the plan's allowance it uses.", list);
      const draw = () => {
        const rows = p.players.filter((x) => x[span].requests || x[span].live).sort((a, b) => b[span].share - a[span].share);
        const since = p.since ? Date.parse(p.since) : Date.now();
        const days = (Date.now() - Math.max(p.starts[span], since)) / 86_400_000;
        const seg = h("div.ls-seg.lx-players-seg", { role: "radiogroup", "aria-label": "Period" }, ...SPANS.map(([k, label]) =>
          btn("ls-seg-btn" + (span === k ? ".on" : ""), label, () => { span = k; everyone = false; draw(); }, null, { role: "radio", "aria-checked": String(span === k) })));
        const row = (x, i) => {
          const n = x[span], pct = n.share * 100;
          const name = can("view_accounts") && !x.gone ? h("a.lx-player-name", { href: `#/admin/accounts/${x.id}`, text: x.name }) : h("b.lx-player-name", { text: x.name });
          const rate = span !== "today" && days >= 1.5 ? ` (about ${fmt(n.requests / days)} a day)` : "";
          // Each count as a bold number with its label, so a row reads at a glance.
          const metric = (v, label) => h("span.lx-metric", null, h("b", { text: fmt(v) }), " " + label);
          return h("div.lx-player" + (i < 3 ? ".top" : ""), null,
            h("span.lx-player-rank", { text: String(i + 1) }), avatar(x, 32),
            h("div.ls-grow", null,
              h("div.lx-usage-top", null, name, h("b.lx-player-share", { text: pct >= 10 || pct === 0 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%` })),
              h("div.lx-bar", null, h("span", { style: { width: `${Math.max(pct, 0.5)}%` } })),
              h("div.ls-sub.lx-metrics", null, metric(n.requests, "requests" + rate), metric(n.read, "rows read"), metric(n.written, "written"), metric(n.live, "live messages"))));
        };
        const shown = everyone ? rows : rows.slice(0, 10);
        // (replaceChildren would write a missing part out as "null")
        list.replaceChildren(...[seg,
          rows.length ? h("div.lx-players-rows", null, ...shown.map(row))
            : emptyState("users", span === "today" ? "Nobody has used the site yet today" : "Nobody has used the site in this period",
              p.since ? `The site has counted each player's usage since ${day(Date.parse(p.since))}.` : "The site counts each player's usage from now on. It shows up here once players use the site."),
          rows.length > shown.length ? h("div.lx-group-foot", null, btn("ls-btn.grey.small", `Show all ${rows.length}`, () => { everyone = true; draw(); })) : null,
          h("p.ls-sub.lx-players-note", { text: [
            p.since ? `Counted by the site since ${day(Date.parse(p.since))}.` : null,
            "CPU time can't be split by player, and a few seconds can go uncounted when the server restarts, so these are close estimates.",
            p.liveCounted ? null : "Live messages couldn't be read from the hub just now.",
          ].filter(Boolean).join(" ") })].filter(Boolean));
        refill(list.querySelector(".lx-players-rows"));
      };
      draw();
      return card;
    };
    // Most hours (server/usage.js playerHours): play time from the game tabs'
    // heartbeats, per UTC day (today, 7 and 30 days) and all time.
    let hSpan = "week", hEveryone = false, hGame = ""; // ("" = every game together)
    const HSPANS = [["today", "Today"], ["week", "Last 7 days"], ["month", "Last 30 days"], ["all", "All time"]];
    const hoursCard = (p) => {
      const list = h("div.lx-players");
      const card = group("Most hours", "Time each player spent with a game open and playing. Pick a game to rank players by that game alone.", list);
      const games = p.games || [];
      if (hGame && !games.some((g) => g.id === hGame)) hGame = "";
      const msOf = (x) => (hGame ? x[hSpan].by?.[hGame] || 0 : x[hSpan].ms);
      const draw = () => {
        const rows = p.players.filter((x) => msOf(x) >= 60_000).sort((a, b) => msOf(b) - msOf(a));
        const most = rows[0] ? msOf(rows[0]) : 1;
        const seg = h("div.ls-seg.lx-players-seg", { role: "radiogroup", "aria-label": "Period" }, ...HSPANS.map(([k, label]) =>
          btn("ls-seg-btn" + (hSpan === k ? ".on" : ""), label, () => { hSpan = k; hEveryone = false; draw(); }, null, { role: "radio", "aria-checked": String(hSpan === k) })));
        const pick = h("select.ls-input.lx-inline-select", { "aria-label": "Game" }, h("option", { value: "", text: "All games", selected: !hGame }),
          ...games.map((g) => h("option", { value: g.id, text: g.name, selected: hGame === g.id })));
        pick.addEventListener("change", () => { hGame = pick.value; hEveryone = false; draw(); });
        const filters = h("div.lx-hours-filters", null, seg, games.length > 1 ? pick : null);
        // everyone's play time added up (every account, not just the players listed), for the period and game picked
        const t = p.totals?.[hSpan];
        const tMs = t ? (hGame ? t.by[hGame] || 0 : t.ms) : 0, tWho = t ? (hGame ? t.who?.[hGame] || 0 : t.players) : 0;
        const tStat = (n, label, icon) => h("div.lx-stat", null, h("span.lx-stat-ic", null, S.icon(icon, 16)), h("div.lx-stat-n", { text: n }), h("div.ls-sub", { text: label }));
        const totalRow = t ? h("div.lx-stats.lx-hours-total", null,
          tStat(tMs >= 60_000 ? hours(tMs) : "0 hrs", `played site-wide${hGame ? ` in ${games.find((g) => g.id === hGame)?.name || "this game"}` : ""}, by everyone`, "clock"),
          tStat(tWho.toLocaleString(), tWho === 1 ? "player" : "players", "users"),
          tStat(tWho ? hours(tMs / tWho) : "0 hrs", "on average each", "activity")) : null;
        const row = (x, i) => {
          const n = x[hSpan], ms = msOf(x);
          const name = can("view_accounts") && !x.gone ? h("a.lx-player-name", { href: `#/admin/accounts/${x.id}`, text: x.name }) : h("b.lx-player-name", { text: x.name });
          const others = n.games > 1 ? ` and ${n.games - 1} other game${n.games > 2 ? "s" : ""}` : "";
          return h("div.lx-player" + (i < 3 ? ".top" : ""), null,
            h("span.lx-player-rank", { text: String(i + 1) }), avatar(x, 32),
            h("div.ls-grow", null,
              h("div.lx-usage-top", null, name, h("b.lx-player-share", { text: hours(ms) })),
              h("div.lx-bar", null, h("span", { style: { width: `${Math.max((ms / most) * 100, 0.5)}%` } })),
              h("div.ls-sub.lx-metrics", null, hGame
                ? (n.ms > ms ? h("span.lx-metric", null, h("b", { text: `${Math.round((ms / n.ms) * 100)}%` }), " of their play time") : h("span.lx-metric", { text: "All of their play time" }))
                : n.top ? h("span.lx-metric", null, "Mostly ", h("b", { text: n.top }), others) : null)));
        };
        const shown = hEveryone ? rows : rows.slice(0, 10);
        const since = p.since ? day(Date.parse(p.since)) : null;
        const gameName = hGame ? games.find((g) => g.id === hGame)?.name : null;
        list.replaceChildren(...[filters, totalRow,
          rows.length ? h("div.lx-players-rows", null, ...shown.map(row))
            : emptyState("clock", gameName ? `Nobody played ${gameName} in this period` : hSpan === "today" ? "Nobody has played yet today" : "Nobody played in this period",
              hSpan === "all" ? "Play time shows up here once players play a game." : since ? `Play time per day has been counted since ${since}.` : "Play time per day is counted from now on."),
          rows.length > shown.length ? h("div.lx-group-foot", null, btn("ls-btn.grey.small", `Show all ${rows.length}`, () => { hEveryone = true; draw(); })) : null,
          h("p.ls-sub.lx-players-note", { text: hSpan === "all" ? "All time counts every game session since play time was first counted."
            : `Days are UTC.${since ? ` Daily play time has been counted since ${since}, so earlier days aren't in these totals.` : ""}` })].filter(Boolean));
        refill(list.querySelector(".lx-players-rows"));
      };
      draw();
      return card;
    };
    // Sign-ups (server/usage.js signups): new accounts per day, by this browser's calendar days.
    let jSpan = "30d";
    let jLine = false;
    const JSPANS = [["7d", "7 days", 7], ["14d", "14 days", 14], ["month", "This month"], ["30d", "30 days", 30], ["3m", "3 months", 91], ["6m", "6 months", 182], ["1y", "1 year", 365], ["all", "All time"]];
    // Themes and layouts: how many accounts use each (seen in the last 30 days, and everyone).
    // A count opens the list of accounts behind it.
    // ("_none": accounts that never picked one, so they get the default)
    const LOOK_DEFAULT = { layout: "classic", palette: "deepblue" };
    // (layoutPoll: the main layout picked in the layout poll; "_none" there is "hasn't answered")
    const lookName = (kind, id) => id === "_none" ? (kind === "layoutPoll" ? "Hasn't answered yet" : `Never picked (${LOOK_NAMES[LOOK_DEFAULT[kind]]})`) : LOOK_NAMES[id] || id;
    const LOOK_WHO = [["week", "Last 7 days", " seen in the last 7 days"], ["active", "Last 30 days", " seen in the last 30 days"], ["all", "Everyone", " in all"]];
    const lookPeople = (kind, r, who) => {
      const name = lookName(kind, r.id);
      const id = r.id === "_none" ? LOOK_DEFAULT[kind] || "classic" : r.id;
      // (the same little picture the Appearance settings show for it)
      const prev = kind !== "palette"
        ? h("span.lx-theme-prev.lx-layout-prev.l-" + id, { "aria-hidden": "true" }, ...(id === "classic" ? [h("i.bar"), h("i.side"), h("i.card"), h("i.card")]
          : id === "row" ? [h("i.bg"), h("i.t"), h("i.t"), h("i.t"), h("i.t"), h("i.t"), h("i.name"), h("i.go")] : [h("i.bg"), h("i.big"), h("i.s"), h("i.s"), h("i.s"), h("i.s"), h("i.s"), h("i.s")]))
        : h("span.lx-theme-prev.lx-pal-prev", { "aria-hidden": "true", "data-theme": id }, h("i.sky"), h("i.glow"), h("i.card"), h("i.chip"));
      const count = h("b.lx-lp-n", { text: r[who].toLocaleString() });
      const head = h("div.lx-lp-head", null, h("div.lx-lp-prev", null, prev),
        h("div.ls-grow", null, h("div.lx-lp-kind", { text: kind === "layoutPoll" ? "Layout poll" : kind === "layout" ? "Layout" : "Color theme" }), h("div.lx-lp-name", { text: name }),
          h("div.ls-sub", null, count, ` ${r[who] === 1 ? "account" : "accounts"}${LOOK_WHO.find(([k]) => k === who)[2]}`)));
      const search = h("input.ls-input.lx-lp-search", { type: "search", placeholder: "Find a name", "aria-label": "Find a name", hidden: true, spellcheck: false });
      const list = h("div.lx-lp-list", null, skelRows(4));
      const box = h("div.lx-lp", null, head, search, list);
      const m = S.manage.modal(kind === "layoutPoll" ? (r.id === "_none" ? "Hasn't answered the layout poll" : `Picked ${name} in the layout poll`)
        : r.id === "_none" ? `Never picked a ${kind === "layout" ? "layout" : "color theme"}` : `Who uses ${name}`, box);
      core.api("admin_look_users", { kind, id: r.id, who }).then((d) => {
        count.textContent = `${d.users.length.toLocaleString()}${d.capped ? "+" : ""}`;
        const paint = () => {
          const q = search.value.trim().toLowerCase();
          const shown = d.users.filter((u) => !q || u.name.toLowerCase().includes(q));
          list.replaceChildren(...(shown.length ? shown.map((u) => h("a.lx-lp-row", { href: `#/admin/accounts/${u.id}`, onclick: () => m.close() },
            avatar(u, 34), h("span.lx-lp-who", null, h("b.ls-ell", { text: u.name }), h("span.ls-sub", { text: u.lastSeen ? `Last seen ${core.ago(u.lastSeen)}` : "Never signed in" })),
            h("span.lx-lp-go", null, S.icon("chevronRight", 16))))
            : [h("div.lx-lp-empty.ls-sub", { text: q ? "No names match." : "No account uses this right now." })]));
        };
        search.hidden = d.users.length < 10;
        search.oninput = paint;
        paint();
      }, (e) => list.replaceChildren(h("div.ls-form-err", { text: e.message })));
    };
    const looksCard = (lk) => {
      let who = "week";
      const box = h("div.lx-looks");
      const seg = h("div.ls-seg.lx-players-seg", { role: "radiogroup", "aria-label": "Who to count" });
      const list = (title, rows, kind) => {
        const total = rows.reduce((s, r) => s + (r[who] || 0), 0) || 1;
        // (picks first, biggest first; "never picked" last, since it isn't a choice)
        const sorted = [...rows].filter((r) => r[who]).sort((a, b) => (a.id === "_none") - (b.id === "_none") || b[who] - a[who]);
        return h("div.lx-looks-col", null, h("div.lx-looks-h", { text: title }),
          ...sorted.map((r) => h("button.lx-looks-row" + (r.id === "_none" ? ".none" : ""), { type: "button", title: "See who uses it", onclick: () => lookPeople(kind, r, who) },
            h("span.lx-looks-name", { text: lookName(kind, r.id) }),
            h("span.lx-looks-n", { text: `${r[who].toLocaleString()} · ${Math.round((r[who] / total) * 100)}%` }),
            h("div.lx-bar.lx-looks-bar", null, h("span", { style: { width: `${(r[who] / total) * 100}%` } })))));
      };
      const draw = () => {
        seg.replaceChildren(...LOOK_WHO.map(([k, l]) => btn("ls-seg-btn" + (who === k ? ".on" : ""), l, () => { who = k; draw(); }, null, { role: "radio", "aria-checked": String(who === k) })));
        box.replaceChildren(seg, h("div.lx-looks-cols", null, list("Color theme", lk.palettes || [], "palette"), list("Layout", lk.layouts || [], "layout"),
          list("Layout poll: main layout", lk.poll || [], "layoutPoll")));
      };
      draw();
      return group("Themes and layouts", "How many accounts use each color theme and layout, and which main layout each account picked in the layout poll. Accounts that never picked one are counted on their own, last.", box);
    };
    // The secret hunt (server/hunt.js): who has started, which lock they're on, and the finishers in order.
    const secretCard = () => {
      const box = h("div.lx-vxlog", null, h("div.ls-sub", { text: "Loading..." }));
      core.api("vx_admin").then((r) => {
        const rows = r.rows || [];
        if (!rows.length) { box.replaceChildren(h("div.ls-sub", { text: "Nobody has entered the code yet." })); return; }
        const when = (t) => (t ? core.ago(t) : "");
        const span = (ms) => { const m = Math.max(1, Math.round(ms / 60000)), d = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60); return d ? `${d}d ${hh}h` : hh ? `${hh}h ${m % 60}m` : `${m}m`; };
        const bar = (lock) => h("div.lx-bar.lx-looks-bar", null, h("span", { style: { width: `${(Math.min(lock - 1, 16) / 16) * 100}%` } }));
        box.replaceChildren(h("div.ls-sub", { text: `${rows.length} started · ${rows.filter((x) => x.n).length} finished` }),
          ...rows.map((x) => h("div.lx-looks-row", null,
            h("span.lx-looks-name", null, x.name, ...(x.n ? [S.finishBadge(x.n)] : [])),
            h("span.lx-looks-n", { text: x.n ? `Finished in ${span(x.finished - x.started)} · ${x.hints} hints · ${x.traps} traps`
              : `Lock ${x.lock} of 16 · on it since ${when(x.lockAt)} · ${x.hints} hints · ${x.traps} traps${x.paused ? " · quiet" : ""}` }),
            bar(x.lock))));
      }).catch((e) => box.replaceChildren(h("div.ls-form-err", { text: e.message })));
      return group("Secret hunt", "Everyone who entered the Konami code: the lock they're on, hints used and traps fallen for. Finishers first, in the order they finished.", box);
    };
    const signupsCard = (sg) => {
      const box = h("div.lx-joins");
      const card = group("Sign-ups", "New accounts made on the site, by the day they signed up.", box);
      const perDay = new Map(sg.days);
      const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const atDay = (k) => { const [y, m, dd] = k.split("-").map(Number); return new Date(y, m - 1, dd); };
      const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
      const today = atDay(ymd(new Date()));
      const firstDay = sg.days.length ? atDay(sg.days[0][0]) : today;
      const startOf = (k) => {
        if (k === "month") return new Date(today.getFullYear(), today.getMonth(), 1);
        if (k === "all") return firstDay < today ? firstDay : today;
        return addDays(today, 1 - JSPANS.find((x) => x[0] === k)[2]);
      };
      const sumRange = (a, b) => { let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) n += perDay.get(ymd(d)) || 0; return n; };
      const short = (d, opts) => d.toLocaleDateString(undefined, opts || { month: "short", day: "numeric" });
      let observer;
      const draw = () => {
        const start = startOf(jSpan);
        const days = Math.round((today - start) / 86_400_000) + 1;
        // (daily up to a month, weekly up to half a year, monthly past that)
        const unit = jLine || days <= 31 ? "day" : days <= 190 ? "week" : "month";
        const keyOf = (d) => (unit === "day" ? ymd(d) : unit === "week" ? ymd(addDays(d, -((d.getDay() + 6) % 7))) : `${d.getFullYear()}-${d.getMonth()}`);
        const buckets = [];
        for (let d = start; d <= today; d = addDays(d, 1)) {
          const k = keyOf(d);
          if (!buckets.length || buckets.at(-1).k !== k) buckets.push({ k, from: d, to: d, n: 0 });
          const b = buckets.at(-1); b.to = d; b.n += perDay.get(ymd(d)) || 0;
        }
        const total = buckets.reduce((t, b) => t + b.n, 0);
        const label = (b) => (unit === "day" ? short(b.from, { weekday: "short", month: "short", day: "numeric" })
          : unit === "week" ? `Week of ${short(b.from)}` : short(b.from, { month: "long", year: "numeric" }));
        // (against the same length of time just before; "This month" against last month's same days)
        let prev = null;
        if (jSpan !== "all") {
          const pTo = addDays(start, -1);
          const pFrom = jSpan === "month" ? new Date(pTo.getFullYear(), pTo.getMonth(), 1) : addDays(start, -days);
          const pEnd = jSpan === "month" ? new Date(pTo.getFullYear(), pTo.getMonth(), Math.min(today.getDate(), pTo.getDate())) : pTo;
          if (pEnd >= firstDay) prev = sumRange(pFrom, pEnd);
        }
        const change = prev == null ? null : prev === 0 ? (total ? "Up from none" : "Same as before")
          : (() => { const c = (total - prev) / prev; return Math.abs(c) < 0.005 ? "Same as before" : `${c > 0 ? "Up" : "Down"} ${Math.round(Math.abs(c) * 100)}%`; })();
        const best = buckets.reduce((a, b) => (b.n > (a?.n || 0) ? b : a), null);
        const seg = h("div.ls-seg.lx-players-seg.lx-joins-seg", { role: "radiogroup", "aria-label": "Period" }, ...JSPANS.map(([k, text]) =>
          btn("ls-seg-btn" + (jSpan === k ? ".on" : ""), text, () => { jSpan = k; draw(); }, null, { role: "radio", "aria-checked": String(jSpan === k) })));
        const view = h("div.ls-seg.lx-players-seg.lx-joins-seg", { role: "group", "aria-label": "Sign-ups chart type" },
          ...[[false, "Bars"], [true, "Daily line"]].map(([line, text]) =>
            btn("ls-seg-btn" + (jLine === line ? ".on" : ""), text, () => {
              if (jLine === line) return;
              jLine = line;
              draw();
              box.querySelector('[aria-pressed="true"]')?.focus();
            }, null, { "aria-pressed": String(jLine === line) })));
        const fig = (v, text, cls = "") => h("div.lx-joins-fig" + cls, null, h("b", { text: v }), h("span.ls-sub", { text }));
        const figs = h("div.lx-joins-figs", null, ...[
          fig(fmt(total), total === 1 ? "sign-up in this period" : "sign-ups in this period"),
          change ? fig(change, `vs ${fmt(prev)} ${jSpan === "month" ? "on the same days last month" : "in the period before"}`, change.startsWith("Up") ? ".up" : change.startsWith("Down") ? ".down" : "") : null,
          best?.n ? fig(fmt(best.n), `busiest ${unit}: ${label(best)}`) : null,
          fig(fmt(sg.total), "accounts in all"),
        ].filter(Boolean));
        // The bars, drawn at the card's own width (so the text stays its real size); pointing at one says its count.
        const plot = h("div.lx-joins-plot");
        const readout = h("div.lx-joins-read", { "aria-live": "polite" });
        const say = (b) => { readout.textContent = b ? `${label(b)}: ${b.n} sign-up${b.n === 1 ? "" : "s"}` : jLine ? "Point at the line or use the arrow keys to see daily counts" : "Point at a bar to see its count"; readout.classList.toggle("on", !!b); };
        const chart = () => {
        const W = Math.max(240, plot.clientWidth - 20 || 720), H = 190, top = 10, bottom = 24, left = 34;
        const max = buckets.reduce((peak, b) => Math.max(peak, b.n), 1);
        const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, max / 4))));
        const step = max <= 4 ? 1 : Math.ceil(max / 4 / mag) * mag;
        const ceil = Math.ceil(max / step) * step;
        const ns = "http://www.w3.org/2000/svg";
        const el = (tag, attrs, text) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); if (text != null) e.textContent = text; return e; };
        const svg = el("svg", { class: "lx-joins-chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${fmt(total)} sign-ups in this period` });
        const y = (v) => top + (H - top - bottom) * (1 - v / ceil);
        for (let v = 0; v <= ceil; v += step) {
          svg.append(el("line", { class: "lx-joins-grid" + (v ? "" : " base"), x1: left, x2: W, y1: y(v), y2: y(v) }));
          svg.append(el("text", { class: "lx-joins-ax", x: left - 8, y: y(v) + 4, "text-anchor": "end" }, fmt(v)));
        }
        const slot = (W - left) / buckets.length, bw = Math.max(1.5, Math.min(slot * 0.7, 30));
        const center = (i) => left + (i + 0.5) * slot;
        if (jLine) {
          svg.append(el("polyline", { class: "lx-joins-line", points: buckets.map((b, i) => `${center(i)},${y(b.n)}`).join(" ") }));
          const marker = el("circle", { class: "lx-joins-dot", r: 4, visibility: "hidden" });
          const select = (i) => {
            if (i === selected) return;
            selected = i;
            const b = buckets[i];
            marker.setAttribute("visibility", b ? "visible" : "hidden");
            if (b) { marker.setAttribute("cx", center(i)); marker.setAttribute("cy", y(b.n)); }
            say(b);
          };
          let selected = -1;
          if (buckets.length === 1) svg.append(el("circle", { class: "lx-joins-dot", r: 3, cx: center(0), cy: y(buckets[0].n) }));
          svg.append(marker);
          const hit = el("rect", { class: "lx-joins-hit", x: left, y: top, width: W - left, height: H - top - bottom });
          svg.append(hit);
          hit.addEventListener("pointermove", (event) => {
            const bounds = svg.getBoundingClientRect();
            const x = (event.clientX - bounds.left) * W / bounds.width;
            select(Math.max(0, Math.min(buckets.length - 1, Math.floor((x - left) / slot))));
          });
          svg.setAttribute("tabindex", "0");
          svg.addEventListener("focus", () => { if (selected < 0) select(0); });
          svg.addEventListener("blur", () => select(-1));
          svg.addEventListener("pointerleave", () => { if (document.activeElement !== svg) select(-1); });
          svg.addEventListener("keydown", (event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            select(Math.max(0, Math.min(buckets.length - 1, selected + (event.key === "ArrowRight" ? 1 : -1))));
          });
        } else buckets.forEach((b, i) => {
          const x = left + i * slot + (slot - bw) / 2, ht = b.n ? Math.max(2, y(0) - y(b.n)) : 0;
          const g = el("g", { class: "lx-joins-bar" });
          g.append(el("rect", { class: "lx-joins-hit", x: left + i * slot, y: top, width: slot, height: H - top - bottom }));
          g.append(el("rect", { class: "lx-joins-col", x, y: y(0) - ht, width: bw, height: ht, rx: Math.min(3, bw / 3) }));
          g.addEventListener("pointerenter", () => say(b));
          svg.append(g);
        });
        if (!jLine) svg.addEventListener("pointerleave", () => say(null));
        // (about six dates along the bottom)
        const every = Math.max(1, Math.ceil(buckets.length / Math.max(2, Math.floor(W / 90))));
        buckets.forEach((b, i) => {
          if (i % every) return;
          const t = unit === "month" ? short(b.from, { month: "short", year: "2-digit" }) : short(b.from);
          svg.append(el("text", { class: "lx-joins-ax", x: center(i), y: H - 6, "text-anchor": "middle" }, t));
        });
        plot.replaceChildren(svg);
        };
        say(null);
        chart();
        let lastW = 0;
        observer?.disconnect();
        observer = new ResizeObserver(() => { const w = plot.clientWidth; if (w && Math.abs(w - lastW) > 2) { lastW = w; say(null); chart(); } });
        observer.observe(plot);
        box.replaceChildren(seg, view, figs, plot, readout,
          h("p.ls-sub.lx-players-note", { text: `${jLine ? "One point per day" : `One bar per ${unit}${unit === "week" ? " (weeks start on Monday)" : ""}`}, in your time zone. Deleted accounts aren't counted.` }));
      };
      draw();
      return card;
    };
    // Active users through the day (server/usage.js activeSlots): accounts on the site in each
    // 15 minutes, the last 7 days drawn over each other on one 24-hour axis, in this browser's time.
    const hiddenDays = new Set();
    const activeCard = (a) => {
      const box = h("div.lx-joins.lx-active");
      const card = group("Active users through the day", "How many accounts had the site open in each 15 minutes. The last 7 days are drawn over each other, so you can compare the same time of day.", box);
      const SLOT = a.slot || 900_000, PER = 96;
      const ymd = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      const now = new Date();
      const days = [...Array(7)].map((_, i) => {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        return { i, start, key: ymd(start), v: Array(PER).fill(null), name: i === 0 ? "Today" : i === 1 ? "Yesterday" : start.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) };
      });
      const byKey = new Map(days.map((d) => [d.key, d]));
      const idxOf = (d) => d.getHours() * 4 + Math.floor(d.getMinutes() / 15);
      // (zero where the site was counting but nobody was on; blank before it started counting, and after now)
      const since = a.since != null ? a.since * SLOT : Infinity;
      for (const d of days) for (let k = 0; k < PER; k++) {
        const t = new Date(d.start.getFullYear(), d.start.getMonth(), d.start.getDate(), Math.floor(k / 4), (k % 4) * 15).getTime();
        if (t + SLOT > since && t <= now.getTime()) d.v[k] = 0;
      }
      for (const [slot, n] of a.rows || []) {
        const t = new Date(slot * SLOT), d = byKey.get(ymd(t));
        if (d) d.v[idxOf(t)] = Math.max(d.v[idxOf(t)] || 0, n);
      }
      const clock = (k) => new Date(2000, 0, 1, Math.floor(k / 4), (k % 4) * 15).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      const peak = (vs) => vs.reduce((b, v, k) => (v != null && v > (b?.n ?? -1) ? { n: v, k } : b), null);
      if (a.missing || a.since == null) {
        box.replaceChildren(emptyState("activity", "Nothing counted yet", a.missing ? "The site starts counting once the database update (migrate-59) has run." : "The site counts active users from now on. The graph fills in as people use the site."));
        return card;
      }
      const tPeak = peak(days[0].v), wPeak = days.reduce((b, d) => { const p = peak(d.v); return p && p.n > (b?.n ?? -1) ? { ...p, d } : b; }, null);
      const nowK = idxOf(now), nowN = days[0].v[nowK] ?? days[0].v[nowK - 1] ?? 0;
      const fig = (v, text) => h("div.lx-joins-fig", null, h("b", { text: v }), h("span.ls-sub", { text }));
      const figs = h("div.lx-joins-figs", null, fig(fmt(nowN), "on in the last 15 minutes"),
        tPeak ? fig(fmt(tPeak.n), `busiest today, at ${clock(tPeak.k)}`) : null,
        wPeak ? fig(fmt(wPeak.n), `busiest in 7 days: ${wPeak.d.name}, ${clock(wPeak.k)}`) : null);
      const legend = h("div.lx-active-legend");
      const plot = h("div.lx-joins-plot");
      const readout = h("div.lx-joins-read");
      const say = (k) => {
        readout.classList.toggle("on", k != null);
        if (k == null) { readout.textContent = "Point at the graph to see each day's count at that time"; return; }
        readout.replaceChildren(h("b", { text: `${clock(k)}  ` }), ...days.filter((d) => !hiddenDays.has(d.i) && d.v[k] != null)
          .map((d) => h("span.lx-active-read.d" + d.i, null, h("i"), `${d.name} ${d.v[k]}`)));
      };
      const chart = () => {
        const W = Math.max(280, plot.clientWidth - 20 || 720), H = 220, top = 10, bottom = 24, left = 34;
        const shown = days.filter((d) => !hiddenDays.has(d.i));
        const max = Math.max(1, ...shown.flatMap((d) => d.v.filter((v) => v != null)));
        const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, max / 4))));
        const step = max <= 4 ? 1 : Math.ceil(max / 4 / mag) * mag;
        const ceil = Math.ceil(max / step) * step;
        const ns = "http://www.w3.org/2000/svg";
        const el = (tag, attrs, text) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); if (text != null) e.textContent = text; return e; };
        const svg = el("svg", { class: "lx-joins-chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Active users per 15 minutes, last 7 days. ${fmt(nowN)} now.` });
        const y = (v) => top + (H - top - bottom) * (1 - v / ceil);
        const x = (k) => left + (k / (PER - 1)) * (W - left - 4);
        for (let v = 0; v <= ceil; v += step) {
          svg.append(el("line", { class: "lx-joins-grid" + (v ? "" : " base"), x1: left, x2: W, y1: y(v), y2: y(v) }));
          svg.append(el("text", { class: "lx-joins-ax", x: left - 8, y: y(v) + 4, "text-anchor": "end" }, fmt(v)));
        }
        const hoursEvery = W < 420 ? 6 : 3;
        for (let hr = 0; hr <= 24; hr += hoursEvery) {
          const k = Math.min(hr * 4, PER - 1);
          if (hr && hr < 24) svg.append(el("line", { class: "lx-joins-grid", x1: x(hr * 4), x2: x(hr * 4), y1: top, y2: y(0) }));
          if (hr < 24) svg.append(el("text", { class: "lx-joins-ax", x: x(k), y: H - 6, "text-anchor": hr ? "middle" : "start" }, new Date(2000, 0, 1, hr).toLocaleTimeString(undefined, { hour: "numeric" })));
        }
        // oldest first, so today is drawn on top
        for (const d of [...shown].reverse()) {
          let path = "", pen = false;
          d.v.forEach((v, k) => { if (v == null) { pen = false; return; } path += `${pen ? "L" : "M"}${x(k).toFixed(1)} ${y(v).toFixed(1)}`; pen = true; });
          if (path) svg.append(el("path", { class: "lx-active-line d" + d.i, d: path }));
        }
        const cursor = el("line", { class: "lx-active-cursor", x1: 0, x2: 0, y1: top, y2: y(0), visibility: "hidden" });
        svg.append(cursor);
        const hit = el("rect", { class: "lx-joins-hit", x: left, y: top, width: W - left, height: H - top - bottom });
        hit.addEventListener("pointermove", (e) => {
          const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W;
          const k = Math.max(0, Math.min(PER - 1, Math.round(((px - left) / (W - left - 4)) * (PER - 1))));
          cursor.setAttribute("x1", x(k)); cursor.setAttribute("x2", x(k)); cursor.setAttribute("visibility", "visible");
          say(k);
        });
        hit.addEventListener("pointerleave", () => { cursor.setAttribute("visibility", "hidden"); say(null); });
        svg.append(hit);
        plot.replaceChildren(svg);
      };
      const drawLegend = () => legend.replaceChildren(...days.map((d) => btn("lx-active-key.d" + d.i + (hiddenDays.has(d.i) ? ".off" : ""), [h("i"), d.name], () => {
        if (hiddenDays.has(d.i)) hiddenDays.delete(d.i); else if (hiddenDays.size < 6) hiddenDays.add(d.i);
        drawLegend(); chart();
      }, null, { "aria-pressed": String(!hiddenDays.has(d.i)), title: "Show or hide this day" })));
      drawLegend();
      say(null);
      chart();
      let lastW = 0;
      new ResizeObserver(() => { const w = plot.clientWidth; if (w && Math.abs(w - lastW) > 2) { lastW = w; chart(); } }).observe(plot);
      box.replaceChildren(figs, legend, plot, readout,
        h("p.ls-sub.lx-players-note", { text: "Each account counts once per 15 minutes while it has the site open, in any tab. Test accounts aren't counted. Times are in your time zone. Click a day to hide or show it." }));
      return card;
    };
    const paint = (u) => {
      body.replaceChildren();
      if (u.cfError) {
        body.append(h("div.lx-usage-err", { role: "status" }, h("span.lx-usage-err-ic", null, S.icon("wifiOff", 18)), h("div", null,
          h("b", { text: "Cloudflare's numbers can't be shown right now" }), h("div.lx-usage-err-why", { text: u.cfError }),
          h("div.ls-sub", { text: "The players below are counted by the site itself, so they still show. Try Refresh in a few minutes." }))));
        if (u.active) body.append(activeCard(u.active));
      if (u.signups) body.append(signupsCard(u.signups));
        if (u.players) body.append(playersCard(u.players));
        if (u.hours) body.append(hoursCard(u.hours));
        if (u.looks) body.append(looksCard(u.looks));
      body.append(secretCard());
        return;
      }
      const left = Math.max(0, Math.ceil((u.end - Date.now()) / 86_400_000));
      const stat = (n, label, icon, cls = "", extra = null) => h("div.lx-stat" + cls, null, h("span.lx-stat-ic", null, S.icon(icon, 16)), h("div.lx-stat-n", { text: n }), h("div.ls-sub", { text: label }), extra);
      const usd = (n) => `$${n.toFixed(2)}`;
      // The cycle's own meter (how far through it we are), and how many allowances need watching.
      const through = Math.min(100, Math.max(0, ((Date.now() - u.start) / (u.end - u.start)) * 100));
      const over = u.rows.filter((r) => !r.error && r.used > r.included).length;
      const watch = u.rows.filter((r) => !r.error && r.used <= r.included && ((r.projected != null && r.projected > r.included) || r.used / r.included >= 0.8)).length;
      // (could go over: the top of the likely range passes it, though the most likely point doesn't)
      const maybe = u.rows.filter((r) => !r.error && r.used <= r.included && !(r.projected > r.included) && r.used / r.included < 0.8 && r.high > r.included).length;
      const bill = u.bill || { projected: u.base + u.extra, low: u.base + u.extra, high: u.base + u.extra };
      const billCls = bill.projected > u.base + 0.005 ? ".over" : bill.high > u.base + 0.005 ? ".warn" : "";
      const rough = u.rows.some((r) => !r.error && r.rough && !r.size);
      const crowd = u.crowd;
      body.append(h("div.lx-stats.lx-usage-stats", null,
        stat(usd(bill.projected), [
          bill.high - bill.low >= 0.01 ? `likely ${usd(bill.low)} to ${usd(bill.high)} at renewal` : bill.projected > u.base + 0.005 ? "expected at renewal" : "expected at renewal: just the plan",
          `${usd(u.base + u.extra)} so far`,
          `about ${usd(bill.projected * 12)} a year at this pace`,
        ].join(" · ") + (rough ? " (early guess: only a few days to go on)" : ""), "activity", billCls),
        stat(day(u.end), `renews in ${left} day${left === 1 ? "" : "s"} (cycle began ${day(u.start)})`, "clock", "", h("div.lx-bar.lx-stat-bar", { title: `${Math.round(through)}% through this cycle` }, h("span", { style: { width: `${through}%` } }))),
        stat(over ? `${over} over` : watch ? `${watch} to watch` : "All clear", over ? `allowance${over === 1 ? "" : "s"} past the limit${watch ? `, ${watch} more to watch` : ""}` : watch ? `allowance${watch === 1 ? "" : "s"} near the limit or on pace to pass it` : maybe ? `on pace to last the cycle, but ${maybe} could go over on a busy stretch` : "every allowance is on pace to last the cycle",
          over ? "alert" : watch ? "clock" : "check", over ? ".over" : watch || maybe ? ".warn" : ".ok"),
        crowd && crowd.daily >= 1
          ? stat(`${fmt(crowd.daily)} a day`, [
            crowd.fits != null ? (crowd.fits >= crowd.daily ? `players lately; the plan fits about ${fmt(crowd.fits)} daily players before charges (${crowd.fitsBy} runs out first)` : `players lately: more than the plan's ${fmt(crowd.fits)} (${crowd.fitsBy} runs out first)`) : "players lately",
            crowd.per100 != null && crowd.per100 >= 0.01 ? `each 100 more daily players adds about ${usd(crowd.per100)} a month` : crowd.per100 != null ? "100 more daily players would still fit the plan" : null,
          ].filter(Boolean).join(" · "), "users", crowd.fits != null && crowd.fits < crowd.daily ? ".over" : crowd.fits != null && crowd.fits < crowd.daily * 1.5 ? ".warn" : "")
          : null));
      // A row's last two weeks, as a little bar chart (one bar a day, the newest on the right).
      const spark = (vs, unit) => {
        if (!vs || vs.length < 2) return null;
        const top = Math.max(...vs) || 1, w = 3, gap = 1.5;
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("class", "lx-spark");
        svg.setAttribute("viewBox", `0 0 ${vs.length * (w + gap)} 20`);
        svg.setAttribute("aria-hidden", "true");
        vs.forEach((v, i) => {
          const r = document.createElementNS("http://www.w3.org/2000/svg", "rect"), ht = Math.max(v > 0 ? 1.5 : 0.6, (v / top) * 20);
          r.setAttribute("x", String(i * (w + gap))); r.setAttribute("y", String(20 - ht)); r.setAttribute("width", String(w)); r.setAttribute("height", String(ht)); r.setAttribute("rx", "1");
          svg.append(r);
        });
        const box = h("span.lx-spark-box", { title: `Last ${vs.length} days: ${vs.map((v) => fmt(v, unit)).join(", ")}` });
        box.append(svg);
        return box;
      };
      // What going past an allowance costs, the plan's price: "$0.15 per 1M requests".
      const priceOf = (r) => {
        if (r.price == null) return "";
        const p = r.price < 0.01 ? String(r.price) : r.price.toFixed(2);
        const what = r.unit === "bytes" ? (r.size ? "GB a month" : "GB") : `1M${r.unit ? " " + r.unit : r.label.includes("Class") ? " operations" : " requests"}`;
        return `$${p} per ${what}`;
      };
      const upDown = (c) => (c == null ? "" : Math.abs(c) < 0.05 ? ", steady on last week" : `, ${c > 0 ? "up" : "down"} ${Math.round(Math.abs(c) * 100)}% on last week`);
      // One card per group of allowances.
      let name = null, rows = null;
      for (const r of u.rows) {
        if (r.group !== name) { const card = group((name = r.group), null); body.append(card); rows = card.lastChild; }
        if (r.error) {
          rows.append(h("div.lx-usage-row.err", null, h("div.lx-usage-top", null, h("b", { text: r.label }), h("span.ls-sub", { text: `${fmt(r.included, r.unit)} included${r.price != null ? " · past it: " + priceOf(r) : ""}` })),
            h("div.lx-bar.big"), h("div.lx-usage-row-err", null, S.icon("wifiOff", 14), h("span", { text: `Couldn't read this from Cloudflare: ${r.error}` }))));
          continue;
        }
        const pct = Math.min(100, (r.used / r.included) * 100), late = r.projected != null && r.projected > r.included;
        const ranged = r.projected != null && r.high - r.low > r.included * 0.005;
        const parts = [];
        parts.push(r.used > r.included ? `Over by ${fmt(r.used - r.included, r.unit)}: about $${r.cost.toFixed(2)} extra` : `${fmt(r.left, r.unit)} left (${(100 - pct).toFixed(pct > 99 ? 1 : 0)}%)`);
        if (r.size) {
          if (r.perDay != null && Math.abs(r.perDay) * 30 > r.included * 0.001) parts.push(`${r.perDay > 0 ? "growing" : "shrinking"} about ${fmt(Math.abs(r.perDay), r.unit)} a day`);
          if (r.projected != null) parts.push(`about ${fmt(r.projected, r.unit)} at renewal${late ? ", past the allowance" : ""}`);
        } else {
          if (r.perDay != null && r.perDay > 0) parts.push(`about ${fmt(r.perDay, r.unit)} a day${upDown(r.change)}`);
          if (r.projected != null) parts.push(ranged ? `likely ${fmt(r.low, r.unit)} to ${fmt(r.high, r.unit)} by renewal (most likely ${fmt(r.projected, r.unit)})` : `on pace for ${fmt(r.projected, r.unit)} by renewal`);
          if (r.runsOut) parts.push(`runs out around ${day(r.runsOut)}`);
          else if (late && r.used <= r.included) parts.push("past the allowance");
        }
        if (r.used <= r.included && r.projectedCost > 0) parts.push(`about $${r.projectedCost.toFixed(2)} extra if it does`);
        else if (r.used > r.included && r.projectedCost > r.cost + 0.005) parts.push(`about $${r.projectedCost.toFixed(2)} extra by renewal`);
        else if (r.used <= r.included && !late && r.high > r.included) parts.push("could pass the allowance on a busy stretch");
        if (r.rough && !r.size) parts.push("early guess");
        const line = parts.join(" · ");
        const at = (v) => `${Math.min(100, Math.max(0, (v / r.included) * 100))}%`;
        rows.append(h("div.lx-usage-row" + (r.used > r.included ? ".over" : late || pct >= 80 ? ".warn" : ""), null,
          h("div.lx-usage-top", null, h("b", { text: r.label }), h("span.lx-usage-amt", null, spark(r.daily, r.unit), h("b", { text: fmt(r.used, r.unit) }), ` of ${fmt(r.included, r.unit)}`)),
          // (a band on the bar shows the likely range at renewal, a tick the most likely point)
          h("div.lx-bar.big", null,
            ranged && r.used <= r.included && r.high > r.used ? h("i.lx-bar-range", { style: { left: at(Math.max(r.low, r.used)), width: `calc(${at(r.high)} - ${at(Math.max(r.low, r.used))})` }, title: `Likely ${fmt(r.low, r.unit)} to ${fmt(r.high, r.unit)} at renewal` }) : null,
            h("span", { style: { width: `${Math.max(pct, r.used > 0 ? 0.5 : 0)}%` } }),
            r.projected != null && r.used <= r.included && r.projected > r.used ? h("i.lx-bar-pace", { style: { left: at(r.projected) }, title: `Most likely ${fmt(r.projected, r.unit)} at renewal` }) : null),
          h("div.ls-sub", { text: r.note ? `${line}. ${r.note}` : line }),
          r.price != null ? h("div.ls-sub.lx-usage-price", { text: `Past the allowance: ${priceOf(r)}` }) : null));
      }
      body.append(h("p.ls-sub.lx-pane-note", { text: u.perDay
        ? "Forecasts come from the last four weeks, day by day: recent days count most, busy and quiet weekdays are taken into account, and a trend is followed but eased off so it can't run away. The likely range is where about 8 in 10 cycles like this one would land."
        : "Cloudflare's numbers per day couldn't be read, so forecasts are a straight line from the cycle's start." }));
      body.append(h("p.ls-sub.lx-pane-note", { text: `Read from Cloudflare's analytics ${core.ago(u.at)}. They're sampled estimates a few minutes behind, so the bill can differ a little. Static pages are free and not counted, and downloading game files out of R2 is free (only the reads count).` }));
      if (u.active) body.append(activeCard(u.active));
      if (u.signups) body.append(signupsCard(u.signups));
      if (u.players) body.append(playersCard(u.players));
      if (u.hours) body.append(hoursCard(u.hours));
      if (u.looks) body.append(looksCard(u.looks));
      body.append(secretCard());
      if (adminInfo.head) {
        const pick = h("select.ls-input.lx-inline-select", { "aria-label": "Renewal day" }, ...Array.from({ length: 28 }, (_, i) => h("option", { value: String(i + 1), text: String(i + 1), selected: u.billingDay === i + 1 })));
        body.append(group("Renewal day", "The allowances reset on the day of the month your Workers Paid plan renews. It's in Cloudflare's dashboard under Manage account > Billing.",
          h("div.ls-row-gap", null, pick, btn("ls-btn", "Save", () => attempt(err, async () => { paint(await core.api("admin_usage", { billingDay: Number(pick.value), tz: new Date().getTimezoneOffset() })); toast("Renewal day saved."); })))));
      }
    };
    const refresh = btn("ls-btn.grey.small", [S.icon("refresh", 15), "Refresh"], () => attempt(err, () => busy(refresh, async () => paint(await core.api("admin_usage", { refresh: true, tz: new Date().getTimezoneOffset() })))));
    pane.append(paneHead("Usage", "What the site has used of the Workers Paid plan this billing cycle, and what's left before Cloudflare charges extra.", refresh), err, body);
    const first = async () => {
      try { paint(await core.api("admin_usage", { tz: new Date().getTimezoneOffset() })); } catch (e) { body.replaceChildren(errorState("Couldn't load the usage numbers", e.message, () => { body.replaceChildren(...skel()); first(); })); }
    };
    await first();
  }
  async function adminAccounts(pane, rest) {
    const q = h("input.ls-input.lx-search", { type: "search", placeholder: "Search usernames", "aria-label": "Search usernames", spellcheck: false });
    const list = h("div.lx-table", null, skelRows(8));
    const detail = h("div.lx-detail");
    // Quick filters; the server filters and counts every account (the list comes 100 at a time).
    const FILTERS = [["all", "All"], ["online", "Online"], ["admins", "Admins"], ["held", "Held"]];
    let view = "all", users = null, counts = null, more = false, seq = 0;
    const seg = h("div.ls-seg.lx-acct-seg", { role: "radiogroup", "aria-label": "Show" });
    pane.append(paneHead("Accounts", "Pick an account to see its details and what you can do with it."),
      h("div.lx-admin-cols", null, h("div.ls-grow", null, h("div.lx-acct-tools", null, h("div.lx-search-wrap", null, q), seg), list), detail));
    let selected = Number(rest[0]) || null;
    const paintSeg = () => seg.replaceChildren(...FILTERS.map(([k, label]) => btn("ls-seg-btn" + (view === k ? ".on" : ""), [label, h("span.lx-seg-n", { text: counts ? counts[k].toLocaleString() : "–" })],
      () => { if (view !== k) { view = k; paintSeg(); fill().then(() => refill(list)); } }, null, { role: "radio", "aria-checked": String(view === k) })));
    paintSeg();
    // fill() loads the first page again (search or filter), fill(true) adds the next page, fill(false, true) reloads what is shown (after a change to an account).
    const fill = async (next, keep) => {
      const my = ++seq;
      try {
        const out = await core.api("admin_users", { q: q.value.trim(), view, after: next && users?.length ? users[users.length - 1].id : 0, limit: keep && users ? users.length : 0 });
        if (my !== seq) return;
        users = next && users ? users.concat(out.users) : out.users;
        counts = out.counts; more = out.more;
        draw();
      } catch (e) {
        if (my !== seq) return;
        if (next) { toast(e.message); return; }
        users = null; paintSeg(); list.replaceChildren(errorState("Couldn't load the accounts", e.message, () => fill()));
      }
    };
    const draw = () => {
      paintSeg();
      const shownUsers = users;
      clearFor(list);
      for (const u of shownUsers) {
        const flags = [u.admin === "head" ? "Head admin" : u.admin ? "Admin" : null, u.banned ? "Banned" : null, u.disabled ? "Disabled" : null, u.suspendedUntil ? "Suspended" : null].filter(Boolean);
        const pick = () => {
          selected = u.id;
          history.replaceState(null, "", `#/admin/accounts/${u.id}`);
          for (const r of list.children) { r.classList.toggle("on", r === row); if (r.getAttribute("role") === "button") r.setAttribute("aria-current", String(r === row)); }
          showUser(u.id, true);
        };
        // A row works like a button: click it, or Enter / Space with the keyboard.
        const row = h("div.lx-trow.lx-acct-row.ls-click" + (selected === u.id ? ".on" : ""), { role: "button", tabIndex: 0, "aria-current": String(selected === u.id), onclick: pick,
          onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } } },
          avatar(u, 32, u.online ? "online" : "offline"), h("div.ls-grow", null, h("b.lx-trow-name", { text: u.name }), h("div.ls-sub.ls-ell", { text: `#${u.id} · joined ${shortDate(u.created)}` })),
          flags.length ? h("span.lx-trow-flags", null, ...flags.map((f) => h("span.lx-tag" + (/Ban|Disab|Susp/.test(f) ? ".bad" : ""), { text: f }))) : null,
          // (when they were last here, in its own column on the right)
          h("span.lx-trow-seen" + (u.online ? ".on" : ""), { text: u.online ? "Online" : core.ago(u.lastSeen) }));
        list.append(row);
      }
      if (more) {
        const moreBtn = btn("ls-btn.grey.lx-show-more", `Show more (${((counts?.[view] ?? 0) - users.length).toLocaleString()} left)`, () => busy(moreBtn, () => fill(true)));
        list.append(moreBtn);
      }
      if (!shownUsers.length) list.append(counts?.all ? emptyState("users", "Nobody in this filter", "Pick All to see every account the search found.") : emptyState("search", "No accounts match", "Try part of the username."));
    };
    let t;
    q.oninput = () => { clearTimeout(t); t = setTimeout(() => fill(), 250); };
    const detailSkel = () => [h("div.lx-detail-head", { "aria-busy": "true" }, h("div.lx-skel.lx-skel-av"), h("div.ls-grow", null, h("div.lx-skel.lx-skel-l1"), h("div.lx-skel.lx-skel-l2"))),
      h("div.lx-skel-facts", null, ...Array.from({ length: 5 }, () => [h("i.lx-skel"), h("i.lx-skel")]))];
    const showUser = async (id, reveal) => {
      detail.replaceChildren(...detailSkel());
      let out;
      try { out = await core.api("admin_user", { id }); } catch (e) { detail.replaceChildren(errorState("Couldn't load this account", e.message, () => showUser(id))); return; }
      const u = out.user;
      const err = h("div.ls-form-err");
      const act = (label, cls, fn) => btn("ls-btn.small" + cls, label, () => attempt(err, async () => { await fn(); await fill(false, true); await showUser(id); }));
      const protectedAcct = u.admin === "head" || u.id === core.boot.me.id || (u.admin && !adminInfo.head);
      const sect = (...label) => h("div.ls-sect.lx-detail-sect", null, ...label);
      let dangerBox = null;
      detail.replaceChildren(h("div.lx-detail-head", null, avatar(u, 56, u.online ? "online" : "offline"), h("div.ls-grow", null, h("h3", { text: u.name }),
        h("div.ls-sub", { text: `Account #${u.id} · joined ${new Date(u.created).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` }))));
      // (the status reads green when the account is fine, red when it's held)
      const facts = [
        ["Status", u.banned ? `Banned${u.reason ? ` (${u.reason})` : ""}` : u.disabled ? "Disabled" : u.suspendedUntil ? `Suspended until ${new Date(u.suspendedUntil).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${u.reason ? ` (${u.reason})` : ""}` : "Active",
          u.banned || u.disabled || u.suspendedUntil ? ".bad" : ".ok"],
        ["Last seen", u.online ? "Online now" : core.ago(u.lastSeen)],
        ["Friends", String(out.friends)],
        ["Servers", `owns ${out.servers.owned.map((s) => s.name).join(", ") || "none"} · in ${out.servers.joined}`],
        ["Admin", u.admin === "head" ? "Head admin" : out.grants.length ? out.grants.join(", ") : "No"],
        ...(out.look ? [["Look", lookText(out.look)]] : []),
      ];
      detail.append(h("dl.lx-facts", null, ...facts.flatMap(([k, v, cls]) => [h("dt", { text: k }), h("dd" + (cls ? ".lx-fact-state" + cls : ""), { text: v })])));
      if (adminInfo.head && !protectedAcct && !u.disabled && !u.banned) {
        const status = h("p.ls-sub", { role: "status" });
        detail.append(sect("Casino"), btn("ls-btn.small.grey", "Grant chips…", () => {
          const amount = h("input.ls-input", { type: "number", min: 1, step: 1, required: true });
          const grantError = h("div.ls-form-err");
          S.manage.modal(`Grant chips to ${u.name}`, h("div.ls-form.lx-modal-form", null, field("Chips", amount), grantError), {
            actions: (close) => {
              const grant = btn("ls-btn", "Grant chips", () => busy(grant, () => attempt(grantError, async () => {
                const count = amount.valueAsNumber;
                if (!amount.reportValidity()) return;
                const { chips } = await core.api("admin_grant_chips", { id, amount: count });
                status.textContent = `Granted ${count.toLocaleString()} chips. New balance: ${chips.toLocaleString()}.`;
                close();
              })));
              return [btn("ls-btn.grey", "Cancel", close), grant];
            },
          });
        }), status);
      }
      detail.append(sect("Signed-in devices", countPill(out.sessions.length)));
      if (out.sessions.length) detail.append(h("div.lx-detail-devices", null, ...out.sessions.map((s) => h("div.lx-detail-device", null,
        h("span.lx-detail-device-ic", null, S.icon(/Android|iOS/.test(s.agent) ? "phoneDevice" : "monitor", 15)), h("span.ls-grow.ls-ell", { text: s.agent }), h("span.ls-sub", { text: core.ago(s.lastUsed) })))));
      else detail.append(h("p.ls-sub.lx-detail-none", { text: "Not signed in anywhere." }));
      if (protectedAcct) {
        detail.append(h("div.lx-detail-note", null, S.icon("lock", 15), h("span", { text: u.admin === "head" ? "Nobody can change the head admin's account here." : u.id === core.boot.me.id ? "This is you. Use your own settings." : "Only the head admin can act on another admin." })));
      } else {
        const tools = h("div.lx-tools");
        // Ban and Disable go in a red-edged box of their own at the bottom of the card.
        const harsh = h("div.lx-tools");
        if (can("suspend")) {
          if (u.suspendedUntil) tools.append(act("Lift suspension", ".grey", () => core.api("admin_suspend", { id, lift: true })));
          else tools.append(btn("ls-btn.small.grey", "Suspend…", () => {
            const days = h("input.ls-input", { type: "number", min: 1, max: 365, value: 1 });
            const reason = h("input.ls-input", { placeholder: "Optional" });
            const e2 = h("div.ls-form-err");
            S.manage.modal(`Suspend ${u.name}`, h("div.ls-form.lx-modal-form", null, field("Days (1-365)", days), field("Reason", reason, "Optional. Shown to them."), e2), {
              actions: (close) => [btn("ls-btn.grey", "Cancel", close), btn("ls-btn", "Suspend", () => attempt(e2, async () => {
                await core.api("admin_suspend", { id, days: Number(days.value), reason: reason.value });
                close();
                await fill(false, true); await showUser(id);
              }))],
            });
          }));
        }
        if (can("ban")) {
          (u.banned ? tools : harsh).append(u.banned ? act("Unban", ".grey", () => core.api("admin_ban", { id, ban: false }))
            : btn("ls-btn.small.red", "Ban…", async () => {
              const reason = await S.manage.ask(`Ban ${u.name}`, "They're signed out everywhere and kept out. Reason (optional, shown to them):", { ok: "Ban", danger: true, placeholder: "Optional", label: "Reason" });
              if (reason === null) return;
              attempt(err, async () => { await core.api("admin_ban", { id, reason }); await fill(false, true); await showUser(id); });
            }));
        }
        if (can("revoke_sessions") && out.sessions.length) tools.append(act("Sign out everywhere", ".grey", () => core.api("admin_revoke", { id })));
        if (can("recovery")) {
          tools.append(btn("ls-btn.small.grey", "Make recovery code", () => attempt(err, async () => {
            if (!(await S.manage.confirm("Make a recovery code", `Make a password recovery code for ${u.name}? Give it to them privately; it works once for 30 minutes.`, { ok: "Make code" }))) return;
            const r = await core.api("admin_recovery", { id });
            S.manage.modal("Recovery code", h("div.ls-form", null,
              h("p", { text: `Give this code to ${u.name} privately. They enter it at "Forgot your password?" on the sign-in page with a new password.` }),
              h("div.lx-code", { text: r.code }),
              h("p.ls-sub", { text: `Works once. Expires at ${new Date(r.expires).toLocaleTimeString()}. It won't be shown again.` })));
          })));
        }
        if (can("rename")) {
          tools.append(btn("ls-btn.small.grey", "Rename…", async () => {
            const name = await S.manage.ask(`Rename ${u.name}`, "Their worlds saved in a browser stay under the old name until they import them.", { value: u.name, ok: "Rename", maxLength: 1_000_000, label: "New username" });
            if (!name || name === u.name) return;
            attempt(err, async () => { await core.api("admin_rename", { id, name }); await fill(false, true); await showUser(id); });
          }));
        }
        if (can("disable")) {
          (u.disabled ? tools : harsh).append(u.disabled ? act("Restore account", ".grey", () => core.api("admin_disable", { id, disabled: false }))
            : btn("ls-btn.small.red", "Disable", async () => { if (await S.manage.confirm(`Disable ${u.name}`, "They can't sign in until restored. Nothing is deleted.", { ok: "Disable", danger: true })) attempt(err, async () => { await core.api("admin_disable", { id }); await fill(false, true); await showUser(id); }); }));
        }
        if (tools.children.length) detail.append(sect("Actions"), tools);
        if (harsh.children.length) dangerBox = h("div.lx-detail-danger", null, h("div.lx-detail-danger-head", null, S.icon("alert", 14), "Danger zone"),
          h("p.ls-sub", { text: "Ban signs them out everywhere and keeps them out. Disable stops sign-in until restored; nothing is deleted." }), harsh);
      }
      if (can("game_access") && u.admin !== "head") {
        const access = h("div.lx-access");
        detail.append(sect("Game access"), access);
        for (const g of core.boot.games) {
          const state = out.access[g.id];
          const sel = h("select.ls-input.lx-inline-select", { onchange: () => attempt(err, async () => {
            await core.api("admin_game_access", { id, game: g.id, allowed: sel.value === "default" ? null : sel.value === "yes" });
            toast("Game access saved.");
          }) }, h("option", { value: "default", text: "Default", selected: state === undefined }), h("option", { value: "yes", text: "Allowed", selected: state === true }), h("option", { value: "no", text: "Blocked", selected: state === false }));
          access.append(h("label.lx-access-row", null, artFor(g, "icon"), h("span.ls-grow.ls-ell", { text: g.name }), sel));
        }
      }
      if (dangerBox) detail.append(dangerBox);
      detail.append(err);
      arrive(detail, 1); // (the head stood in its placeholder's place; what's under it fades up)
      if (reveal && matchMedia("(max-width: 900px)").matches) detail.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    // (the side card is in its final shape while the list loads)
    detail.append(...(rest[0] ? detailSkel() : [emptyState("user", "No account picked", "Pick one from the list to see its details.")]));
    await fill();
    if (rest[0]) showUser(Number(rest[0]));
  }
  const STATE_CHIP = { live: ["Live", ".live"], soon: ["Coming soon", ".soon"], hidden: ["Hidden", ".off"] };
  async function adminGames(pane) {
    let current = [];
    const add = btn("ls-btn.small", [S.icon("plus", 16), "Add a game"], () => editGame({ id: "", name: "", tagline: "", path: "", state: "soon", open_to_all: 1, sort: current.length }, true));
    pane.append(paneHead("Game library", "Games appear in everyone's library. 'Coming soon' shows a card without a Play button (with an unlock time, a countdown, and it goes live by itself then); 'Hidden' takes it out of libraries. A launch path must be a page on this site under /games/.", add));
    const list = h("div.lx-table", null, skelRows(6, ".lx-skel-sq"));
    pane.append(list);
    const paint = (games) => {
      current = games;
      clearFor(list);
      if (!games.length) list.append(emptyState("library", "No games yet", "Add one and it shows up in everyone's library."));
      for (const g of games) {
        const [chip, cls] = STATE_CHIP[g.state] || [g.state, ""];
        list.append(h("div.lx-trow", null, artFor({ ...g, art: g.art }, "icon"), h("div.ls-grow", null, h("b", null, g.name, g.tag ? h("span.lx-tag", { text: g.tag }) : null, g.rebuild ? rebuildTag("lx-tag") : null, g.fixing ? h("span.lx-tag", { text: "Being fixed" }) : null), h("div.ls-sub", { text: `${g.id}${g.state === "soon" && g.unlocks ? ` · unlocks ${new Date(g.unlocks).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : ""}${g.path ? " · " + g.path : ""} · ${g.open_to_all ? "everyone" : "only allowed accounts"}` })),
          h("span.lx-trow-acts", null, h("span.lx-chip" + cls, { text: chip }),
            btn("ls-btn.small.grey", "Edit", () => editGame(g, false), `Edit ${g.name}`))));
      }
    };
    const editGame = (g, isNew) => {
      const id = h("input.ls-input", { value: g.id, disabled: !isNew, maxLength: 32, placeholder: "my-game" });
      const name = h("input.ls-input", { value: g.name, maxLength: 40 });
      const tagline = h("input.ls-input", { value: g.tagline || "", maxLength: 120 });
      const path = h("input.ls-input", { value: g.path || "", maxLength: 60, placeholder: "/games/my-game/" });
      const state = h("select.ls-input", null, ...[["live", "Live"], ["soon", "Coming soon"], ["hidden", "Hidden"]].map(([v, l]) => h("option", { value: v, text: l, selected: g.state === v })));
      const open = h("input", { type: "checkbox", checked: !!g.open_to_all });
      const art = h("input.ls-input", { value: g.art || "", maxLength: 20, placeholder: "#3366aa (or minecraft)" });
      const sort = h("input.ls-input", { type: "number", value: g.sort || 0 });
      // A few common tags to pick from; any short text works.
      const tag = h("input.ls-input", { value: g.tag || "", maxLength: 20, placeholder: "No tag", list: "lx-tag-ideas" });
      const ideas = h("datalist", { id: "lx-tag-ideas" }, ...["Testing", "New", "Beta", "Updated", "Broken"].map((t) => h("option", { value: t })));
      const tagRow = h("div.ls-row-gap", null, h("div.ls-grow", null, tag), btn("ls-btn.small.grey", "Remove tag", () => { tag.value = ""; tag.focus(); }));
      const rebuild = h("input", { type: "checkbox", checked: !!g.rebuild });
      // In this browser's time zone; empty = an admin sets it live by hand.
      const local = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
      const unlocks = h("input.ls-input", { type: "datetime-local", value: g.unlocks ? local(g.unlocks) : "" });
      const unlockRow = h("div.ls-row-gap", null, h("div.ls-grow", null, unlocks), btn("ls-btn.small.grey", "Clear", () => { unlocks.value = ""; }));
      const tags = h("input.ls-input", { value: g.tags || "", maxLength: 120, placeholder: "online, coop, short" });
      const fixing = h("input", { type: "checkbox", checked: !!g.fixing });
      const fixNote = h("input.ls-input", { value: g.fix_note || "", maxLength: 200, placeholder: "What's wrong, in a few words" });
      const e2 = h("div.ls-form-err");
      S.manage.modal(isNew ? "Add a game" : `Edit ${g.name}`, h("div.ls-form.lx-modal-form", null, field("Id", id, "Lowercase letters, numbers and dashes. Can't change later."), field("Name", name), field("Tagline", tagline),
        field("Tag", tagRow, "Shown beside the game's name in everyone's library, like TESTING. Leave it empty for no tag."), ideas,
        field("Filter tags", tags, "For the library's filters, Similar games and Collections: online, coop, short, or your own."),
        h("label.ls-check", null, fixing, h("span", { text: "Being fixed: players see the note instead of PLAY (admins can still play)" })),
        field("Being fixed note", fixNote),
        h("label.ls-check", null, rebuild, h("span", { text: "Rebuild: the game's code was written again from scratch (shows a REBUILD tag and a short note on its page)" })),
        field("State", state), field("Unlocks at", unlockRow, "Coming soon only: the library counts down to this time, then the game goes live by itself. Needs a launch path."), field("Launch path", path), h("label.ls-check", null, open, h("span", { text: "Everyone can play (otherwise only accounts allowed under Accounts)" })),
        h("div.lx-form-pair", null, field("Art color", art), field("Order", sort)), e2), {
        actions: (close) => [
          isNew ? null : btn("ls-btn.red", "Delete", async () => { if (await S.manage.confirm(`Remove ${g.name}`, `Remove ${g.name} from the library?`, { ok: "Remove", danger: true })) attempt(e2, async () => { paint((await core.api("admin_game_delete", { id: g.id })).games); close(); core.reboot(); }); }),
          btn("ls-btn.grey", "Cancel", close),
          btn("ls-btn", "Save", () => attempt(e2, async () => {
            const out = await core.api("admin_game_save", { id: id.value.trim(), name: name.value, tagline: tagline.value, path: path.value.trim() || null, state: state.value, openToAll: open.checked, art: art.value.trim() || null, sort: Number(sort.value) || 0, tag: tag.value.trim() || null, tags: tags.value.split(",").map((t) => t.trim()).filter(Boolean), fixing: fixing.checked, fixNote: fixNote.value, rebuild: rebuild.checked, unlocks: unlocks.value ? new Date(unlocks.value).getTime() : null });
            paint(out.games);
            close();
            core.reboot();
          })),
        ].filter(Boolean),
      });
    };
    const fill = async () => { try { paint((await core.api("admin_games")).games); } catch (e) { list.replaceChildren(errorState("Couldn't load the games", e.message, () => { list.replaceChildren(skelRows(6, ".lx-skel-sq")); fill(); })); } };
    fill();
  }
  async function adminServers(pane) {
    pane.append(paneHead("Servers", "Admins see server names and member counts only, never messages."));
    const list = h("div.lx-table", null, skelRows(2, ".lx-skel-sq"));
    pane.append(list);
    const paint = (servers) => {
      clearFor(list);
      if (!servers.length) list.append(emptyState("chat", "No servers yet", "Servers people make in Social show up here."));
      for (const s of servers) {
        list.append(h("div.lx-trow", null, h("span.lx-trow-ic", { text: (s.name || "?")[0].toUpperCase() }), h("div.ls-grow", null, h("b.lx-trow-name", { text: s.name }), h("div.ls-sub", { text: `Owner ${s.owner || "?"} · ${s.members} member${s.members === 1 ? "" : "s"} · made ${shortDate(s.created)}` })),
          btn("ls-btn.small.red", "Delete", async () => {
            if ((await S.manage.ask(`Delete ${s.name}`, `This deletes ${s.name} for everyone. Type DELETE to confirm.`, { ok: "Delete", danger: true, placeholder: "DELETE", label: "Type DELETE" })) !== "DELETE") return;
            try { await core.api("admin_server_delete", { id: s.id }); paint((await core.api("admin_servers")).servers); } catch (e) { toast(e.message, true); }
          })));
      }
    };
    const fill = async () => { try { paint((await core.api("admin_servers")).servers); } catch (e) { list.replaceChildren(errorState("Couldn't load the servers", e.message, () => { list.replaceChildren(skelRows(2, ".lx-skel-sq")); fill(); })); } };
    fill();
  }
  async function adminSite(pane) {
    // (while it loads: the head and the two cards' placeholders, so the pane isn't blank)
    const skels = adminSkel("site");
    pane.append(paneHead("Site", "What everyone sees across the launcher, and who can sign up."), ...skels);
    let s;
    try { s = await core.api("admin_settings"); } catch (e) {
      skels.forEach((el) => el.remove());
      pane.append(errorState("Couldn't load the site settings", e.message, () => { pane.replaceChildren(); adminSite(pane); }));
      return;
    }
    skels.forEach((el) => el.remove());
    const err = h("div.ls-form-err");
    let closeZone = null;
    if (can("banner")) {
      const previewText = h("span.lx-banner-text");
      const preview = h("div.lx-banner.lx-banner-preview", { role: "status" }, h("span.lx-banner-ic", null, S.icon("megaphone", 16)), previewText);
      const paintPreview = () => { previewText.textContent = banner.value.trim() || "No banner is showing."; preview.classList.toggle("off", !banner.value.trim()); };
      const banner = h("textarea.ls-input", { value: s.banner, maxLength: 300, rows: 2, placeholder: "e.g. New update: voice channels are here!", "aria-label": "Banner text", oninput: () => paintPreview() });
      paintPreview();
      pane.append(group("Announcement banner", "Shown across the top of the launcher and game pages for everyone signed in (not on the sign-in page). Nobody can close it. Leave it empty to hide it.",
        h("div.ls-sect.lx-flush-sect", { text: "Preview" }), preview, banner, h("div.lx-form-actions", null, btn("ls-btn", "Save banner", () => attempt(err, async () => { await core.api("admin_settings_save", { banner: banner.value }); toast("Banner saved."); core.reboot(); })),
          btn("ls-btn.grey", "Clear", () => attempt(err, async () => { banner.value = ""; await core.api("admin_settings_save", { banner: "" }); toast("Banner removed."); paintPreview(); core.reboot(); })))));
      // Each game's own banner takes the main one's place on that game's page.
      const rows = (core.boot?.games || []).filter((g) => g.path).map((g) => {
        const input = h("input.ls-input", { value: s.gameBanners?.[g.id] || "", maxLength: 300, placeholder: "Shows the announcement banner", "aria-label": `${g.name} banner text` });
        const save = btn("ls-btn", "Save", () => attempt(err, async () => {
          const text = input.value.trim();
          await core.api("admin_settings_save", { gameBanner: { game: g.id, text } });
          toast(text ? `${g.name} banner saved.` : `${g.name} shows the announcement banner again.`);
          core.reboot();
        }));
        return h("div.lx-game-banner", null, h("div.lx-game-banner-name", null, artFor(g, "icon"), h("b", { text: g.name })), h("div.lx-inline-form", null, input, save));
      });
      if (rows.length) pane.append(group("Game page banners", "A game's own banner shows on that game's page in place of the announcement banner, for news about just that game. Leave one empty (and save) to show the announcement banner there.", ...rows));
    }
    if (adminInfo.head) {
      const phrase = h("input.ls-input", { type: "password", maxLength: 100, autocomplete: "off", "aria-label": "Sign-up phrase", placeholder: s.phraseSet ? "A phrase is set (hidden). Type a new one to replace it." : "No phrase: sign-up is closed" });
      pane.append(group("Sign-up secret phrase", `${s.phraseSet ? "Sign-up is open to anyone who knows the phrase." : "Sign-up is closed, except with an invite code (below)."} The phrase is stored hashed, so it can't be shown again; letters' case doesn't matter. New accounts never get admin rights.`,
        h("div.lx-state-line" + (s.phraseSet ? ".ok" : ""), null, h("span.lx-state-dot"), s.phraseSet ? "Sign-up is open" : "Sign-up is closed"),
        phrase, h("div.lx-form-actions", null, btn("ls-btn", "Set phrase", () => attempt(err, async () => {
          if (phrase.value.trim().length < 6) throw new Error("Use at least 6 characters.");
          await core.api("admin_settings_save", { phrase: phrase.value }); phrase.value = ""; toast("Sign-up phrase set."); pane.replaceChildren(); adminSite(pane);
        })))));
    }
    // One-time invite codes: the head admin, or an admin with the invite_codes permission.
    if (adminInfo.head || can("invite_codes")) {
      // Each lets one person sign up, even while the phrase is off.
      // A new code comes filled in (random) and can be edited before it's made; unused ones can be edited later.
      const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const freshCode = () => { const r = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => ALPHA[b % ALPHA.length]).join(""); return `${r.slice(0, 4)}-${r.slice(4)}`; };
      const codeIn = h("input.ls-input.lx-invite-code-in", { value: freshCode(), maxLength: 32, spellcheck: false, autocomplete: "off", autocapitalize: "characters", "aria-label": "New invite code" });
      const noteIn = h("input.ls-input", { maxLength: 60, autocomplete: "off", placeholder: "Who it's for (optional)", "aria-label": "Who the code is for" });
      const inviteErr = h("div.ls-form-err", { role: "alert" });
      const inviteList = h("div.lx-invite-list", null, h("p.ls-sub", { text: "Loading codes…" }));
      const copyCode = async (code, made) => {
        try { await navigator.clipboard.writeText(code); toast(made ? `Code ${code} made and copied.` : `Copied ${code}.`); } catch { toast(made ? `Code ${code} made.` : `Code: ${code}`); }
      };
      const editInvite = (row, inv) => {
        const c2 = h("input.ls-input.lx-invite-code-in", { value: inv.code, maxLength: 32, spellcheck: false, autocomplete: "off", autocapitalize: "characters", "aria-label": "Code" });
        const n2 = h("input.ls-input", { value: inv.note, maxLength: 60, autocomplete: "off", placeholder: "Who it's for (optional)", "aria-label": "Who the code is for" });
        const save = btn("ls-btn.small", "Save", () => attempt(inviteErr, () => busy(save, async () => {
          paintInvites((await core.api("admin_invite_edit", { code: inv.code, newCode: c2.value, note: n2.value })).invites); toast("Code saved.");
        })));
        row.replaceChildren(h("div.lx-inline-form.lx-invite-edit", { onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); save.click(); } else if (e.key === "Escape") loadInvites(); } },
          c2, n2, save, btn("ls-btn.grey.small", "Cancel", () => loadInvites())));
        c2.focus();
      };
      let lastInvites = [];
      const paintInvites = (list) => {
        lastInvites = list;
        copyAll.hidden = !list.some((i) => !i.usedAt);
        inviteList.replaceChildren();
        if (!list.length) { inviteList.append(h("p.ls-sub.lx-invite-none", { text: "No codes yet. Make one above and send it to someone." })); return; }
        for (const inv of list) {
          const used = !!inv.usedAt;
          const meta = used ? [inv.usedBy ? h("span", null, "Used by ", h("a.ls-link", { href: `#/admin/accounts/${inv.usedBy.id}`, text: inv.usedBy.name })) : "Being used right now", ` · ${shortDate(inv.usedAt)}`]
            : [`Unused · made ${shortDate(inv.created)}`];
          const row = h("div.lx-invite-row" + (used ? ".used" : ""), null,
            h("code.lx-invite-code", { text: inv.code }),
            h("div.ls-grow.lx-invite-info", null, inv.note ? h("b.ls-ell", { text: inv.note }) : null, h("div.ls-sub", null, ...meta)),
            h("div.lx-invite-acts", null,
              used ? null : btn("ls-btn.grey.small", "Copy", () => copyCode(inv.code)),
              used ? null : btn("ls-btn.grey.small", "Edit", () => editInvite(row, inv)),
              btn("ls-btn.grey.small", used ? "Remove" : "Delete", async () => {
                if (await S.manage.confirm(used ? `Remove ${inv.code} from the list?` : `Delete ${inv.code}?`, used ? "The account it made stays as it is." : "It stops working right away.", { ok: used ? "Remove" : "Delete", danger: !used }))
                  attempt(inviteErr, async () => paintInvites((await core.api("admin_invite_delete", { code: inv.code })).invites));
              })));
          inviteList.append(row);
        }
      };
      const loadInvites = async () => {
        try { paintInvites((await core.api("admin_invites")).invites); } catch (e) { inviteList.replaceChildren(errorState("Couldn't load the invite codes", e.message, loadInvites)); }
      };
      // How many to make: 1 = the code in the box (editable); more = that many random codes, all copied at once.
      const howMany = h("select.ls-input.lx-invite-count", { "aria-label": "How many codes", title: "How many codes" }, ...[1, 5, 10, 20, 50].map((n) => h("option", { value: String(n), text: n === 1 ? "1 code" : `${n} codes` })));
      const syncCount = () => {
        const n = Number(howMany.value);
        codeIn.disabled = reroll.disabled = n > 1;
        if (n > 1) codeIn.value = "Random"; else if (!INVITE_OK.test(codeIn.value.trim().toUpperCase())) codeIn.value = freshCode();
        make.textContent = n > 1 ? `Make ${n} codes` : "Make code";
      };
      const INVITE_OK = /^[A-Z0-9-]{4,32}$/;
      const copyText = async (txt, msg, fallback) => { try { await navigator.clipboard.writeText(txt); toast(msg); } catch { toast(fallback); } };
      const make = btn("ls-btn", "Make code", () => attempt(inviteErr, () => busy(make, async () => {
        const n = Number(howMany.value);
        if (n > 1) {
          const out = await core.api("admin_invite_create", { count: n, note: noteIn.value });
          paintInvites(out.invites); noteIn.value = "";
          copyText(out.made.join("\n"), `${out.made.length} codes made and copied, one per line.`, `${out.made.length} codes made. Use Copy all to copy them.`);
          return;
        }
        const code = codeIn.value.trim().toUpperCase().replace(/\s+/g, "");
        paintInvites((await core.api("admin_invite_create", { code, note: noteIn.value })).invites);
        codeIn.value = freshCode(); noteIn.value = "";
        copyCode(code, true);
      })));
      const reroll = btn("ls-btn.grey.lx-icon-btn", S.icon("refresh", 15), () => { codeIn.value = freshCode(); codeIn.focus(); }, null, { "aria-label": "New random code", title: "New random code" });
      howMany.onchange = syncCount;
      // Every unused code, one per line, to paste and hand out.
      const copyAll = btn("ls-btn.grey.small", [S.icon("copy", 14), "Copy all unused"], () => {
        const open = lastInvites.filter((i) => !i.usedAt).map((i) => i.code);
        copyText(open.join("\n"), `Copied ${open.length} unused code${open.length === 1 ? "" : "s"}, one per line.`, open.join("  "));
      });
      copyAll.hidden = true;
      pane.append(group("One-time invite codes", "Each code lets one person make an account, even while sign-up is closed: they type it where the secret phrase goes. Make one at a time (edit it first if you like: letters, numbers and dashes, any case) or up to 50 random ones at once. Every unused code keeps working until someone uses it; a used one stops and shows who used it.",
        h("div.lx-inline-form.lx-invite-new", { onkeydown: (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); make.click(); } } }, howMany, codeIn, reroll, noteIn, make),
        inviteErr, h("div.lx-invite-tools", null, copyAll), inviteList));
      loadInvites();
    }
    if (adminInfo.head) {
      // Closing sign-up sits apart at the bottom, like every other destructive action.
      if (s.phraseSet) closeZone = dangerZone("Close sign-up", "Clears the phrase, so nobody new can make an account until you set one again. Existing accounts aren't affected.",
        btn("ls-btn.red.small", "Close sign-up", () => attempt(err, async () => { await core.api("admin_settings_save", { phrase: "" }); toast("Sign-up closed."); pane.replaceChildren(); adminSite(pane); })));
    }
    if (can("site_settings")) {
      // A link and its Save button on one line (wrapping on narrow screens).
      const linkRow = (input, save) => h("div.lx-inline-form", null, input, save);
      const dl = h("input.ls-input", { type: "url", value: s.downloads, maxLength: 500, placeholder: "https://drive.google.com/...", "aria-label": "Downloads link" });
      pane.append(group("Downloads link", "Shows a DOWNLOADS link in the top bar. It must be a Google Drive address. Leave it empty to hide the link.",
        linkRow(dl, btn("ls-btn", "Save link", () => attempt(err, async () => { await core.api("admin_settings_save", { downloads: dl.value.trim() }); toast("Downloads link saved."); core.reboot(); })))));
      const bk = h("input.ls-input", { type: "url", value: s.backups, maxLength: 500, placeholder: "https://...", "aria-label": "Backups link" });
      pane.append(group("Backups link", "Shows a BACKUPS link in the top bar, to the right of DOWNLOADS. Any https:// address works. Leave it empty to hide the link.",
        linkRow(bk, btn("ls-btn", "Save link", () => attempt(err, async () => { await core.api("admin_settings_save", { backups: bk.value.trim() }); toast("Backups link saved."); core.reboot(); })))));
      const up = h("input.ls-input", { type: "url", value: s.update, maxLength: 500, placeholder: "https://drive.google.com/...", "aria-label": "Update link" });
      pane.append(group("Update link", "Where UPDATE NOW takes players (in the library and in each game page's Update needed box) when a new build needs a new game file. UPDATE itself opens the game page. It must be a Google Drive address. Leave it empty to use the Downloads link.",
        linkRow(up, btn("ls-btn", "Save link", () => attempt(err, async () => { await core.api("admin_settings_save", { update: up.value.trim() }); toast("Update link saved."); core.reboot(); })))));
      const songs = h("input.ls-input", { type: "url", value: s.songsFolder, maxLength: 500, placeholder: "https://drive.google.com/drive/folders/...", "aria-label": "YARG songs folder link" });
      pane.append(group("YARG songs folder", "The Google Drive folder behind YARG's Songs button. Share it with Anyone with the link, as Viewer. Players don't see this link. Leave it empty to turn the library off.",
        linkRow(songs, btn("ls-btn", "Save link", () => attempt(err, async () => { await core.api("admin_settings_save", { songsFolder: songs.value.trim() }); toast("Songs folder saved."); })))));
      // The list behind the Songs button is built here, a step at a time (server/yargsongs.js).
      const scanNote = h("p.ls-sub", { role: "status", text: "Checking the song list..." });
      let scanning = false;
      const scanButton = btn("ls-btn", "Build song list", () => runScan(false));
      const overButton = btn("ls-btn.grey", "Start over", () => runScan(true));
      const left = (k) => [k?.private && `${k.private} folders that aren't shared with everyone`, k?.archives && `${k.archives} .rar or .7z files`, k?.shortcuts && `${k.shortcuts} shortcuts to files`, k?.big && `${k.big} files over 500 MB`].filter(Boolean).join(", ");
      const showScan = (r) => {
        const skipped = left(r.scanning ? r.skipped : r.have?.skipped);
        scanNote.textContent = [r.scanning ? `${scanning ? "Reading Drive" : "Not finished"}: ${r.found} songs so far in ${r.folders} folders, ${r.waiting} folders left to read.${scanning ? " Keep this page open." : ""}`
          : r.have ? `The list has ${r.have.songs} songs, built ${new Date(r.have.at).toLocaleString()}.` : "The song list hasn't been built yet.",
        skipped ? `Skipped: ${skipped}.` : "", r.paused ? `Paused. ${r.paused} Press Continue to carry on from here.` : ""].filter(Boolean).join(" ");
        scanButton.textContent = r.scanning ? "Continue" : r.have ? "Rebuild song list" : "Build song list";
        overButton.hidden = !r.scanning || scanning;
      };
      async function runScan(restart) {
        if (scanning) return;
        scanning = true;
        scanButton.disabled = true;
        overButton.hidden = true;
        scanNote.textContent = "Reading Drive. Keep this page open.";
        let last = null;
        try {
          // (it stops if you leave this page; Continue picks it up later)
          do {
            last = await core.api("admin_yarg_scan", { restart }, { quiet: true });
            restart = false;
            showScan(last);
          } while (!last.done && !last.paused && scanNote.isConnected);
        } catch (error) {
          scanNote.textContent = `${error.message} Press the button to try again.`;
        }
        scanning = false;
        scanButton.disabled = false;
        if (last) showScan(last);
      }
      pane.append(group("YARG song list", "Build it once, and again after you add songs to the folder. A very big folder takes several minutes. Players keep the old list until the new one is ready.",
        h("div.lx-form-actions", null, scanButton, overButton), scanNote));
      core.api("admin_yarg_scan", { peek: true }, { quiet: true }).then(showScan).catch((error) => { scanNote.textContent = error.message; });
      // The chat's GIF picker shows a tab for each provider with a key.
      const gifKey = (name, label, where) => {
        const input = h("input.ls-input", { type: "text", value: s.gifKeys?.[name] || "", maxLength: 200, placeholder: `${label} API key`, spellcheck: false, autocomplete: "off", "aria-label": `${label} API key` });
        pane.append(group(`${label} GIFs`, `The ${label} key for the chat's GIF picker. Get one at ${where}. New keys are test keys, limited to 100 searches an hour for the whole site: ask ${label} for production access to lift that. Leave it empty to hide the ${label} tab.`,
          linkRow(input, btn("ls-btn", "Save key", () => attempt(err, async () => { await core.api("admin_settings_save", { gifKeys: { [name]: input.value.trim() } }); toast(`${label} key saved.`); })))));
      };
      gifKey("klipy", "KLIPY", "partner.klipy.com (API Keys)");
      gifKey("giphy", "GIPHY", "developers.giphy.com (Create an API Key)");
    }
    if (closeZone) pane.append(closeZone);
    pane.append(err);
  }
  // ---- Admin > Name tags (server/nametags.js): make tags and give them to people ----
  // Each tag: text, an emoji or a small picture, its colours and style, hover text,
  // and who wears it. The order strip at the top is the order tags show in on a name
  // (left first). Everything is saved at once; leaving with unsaved changes asks first.
  async function adminNametags(pane) {
    pane.append(paneHead("Name tags", "Make tags and give them to people. They show to the right of their name everywhere on the website: chat, lists, friends and profiles."));
    const body = h("div.lx-nt-list", null, skelRows(3));
    const err = h("div.ls-form-err");
    pane.append(body, err);
    let tags, people;
    try { ({ tags, people = [] } = await core.api("admin_nametags")); } catch (e) {
      body.replaceChildren(errorState("Couldn't load the name tags", e.message, () => { pane.replaceChildren(); adminNametags(pane); }));
      return;
    }
    const known = new Map(people.map((n) => [n.toLowerCase(), n]));
    const listId = "lx-nt-people";
    const peopleList = h("datalist", { id: listId }, ...people.map((n) => h("option", { value: n })));
    let saved = JSON.stringify(tags);
    const dirty = () => JSON.stringify(tags) !== saved;
    const open = new Set();
    leaveGuard = () => !dirty() || confirm("You have unsaved name tag changes. Leave without saving?");
    const saveBtn = btn("ls-btn", "Save changes", () => attempt(err, async () => {
      const unknown = [...new Set(tags.flatMap((t) => t.members).filter((n) => !known.has(n.toLowerCase())))];
      if (unknown.length) throw new Error(`No account is called ${unknown.slice(0, 5).join(", ")}${unknown.length > 5 ? ` (and ${unknown.length - 5} more)` : ""}.`);
      // (names saved the way the account spells them)
      for (const t of tags) t.members = t.members.map((n) => known.get(n.toLowerCase()) || n);
      await core.api("admin_nametags_save", { tags });
      saved = JSON.stringify(tags);
      paintBar();
      toast("Name tags saved. Everyone sees them after their next reload.");
      core.reboot();
    }));
    const undoBtn = btn("ls-btn.grey", "Discard changes", () => { tags = JSON.parse(saved); paint(); });
    const barText = h("span.ls-sub.ls-grow");
    const bar = h("div.lx-nt-bar", null, barText, undoBtn, saveBtn);
    const paintBar = () => {
      const d = dirty();
      bar.classList.toggle("on", d);
      saveBtn.disabled = undoBtn.disabled = !d;
      barText.textContent = d ? "You have unsaved changes." : `${tags.length} tag${tags.length === 1 ? "" : "s"} · all saved`;
    };
    const changed = () => paintBar();
    const newId = () => Math.random().toString(36).slice(2, 10);
    // A picture -> at most 64 px, as a WebP data: URL (GIFs stay as they are, to keep moving).
    const shrink = (file) => new Promise((ok, bad) => {
      const read = new FileReader();
      read.onerror = () => bad(new Error("Couldn't read that file."));
      read.onload = () => {
        if (file.type === "image/gif") return read.result.length <= 24000 ? ok(read.result) : bad(new Error("That GIF is too big. Use one under about 16 KB."));
        const im = new Image();
        im.onerror = () => bad(new Error("That isn't a picture."));
        im.onload = () => {
          const k = Math.min(1, 64 / Math.max(im.width, im.height));
          const cv = document.createElement("canvas");
          cv.width = Math.max(1, Math.round(im.width * k)); cv.height = Math.max(1, Math.round(im.height * k));
          cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height);
          let url = cv.toDataURL("image/webp", 0.9);
          if (!url.startsWith("data:image/webp")) url = cv.toDataURL("image/png");
          return url.length <= 24000 ? ok(url) : bad(new Error("That picture is still too big after shrinking."));
        };
        im.src = read.result;
      };
      read.readAsDataURL(file);
    });
    const field = (label, input) => h("label.lx-nt-field", null, h("span.ls-sub", { text: label }), input);

    // The order strip: every tag as it looks, dragged (or moved with the arrow keys) into order.
    let dragFrom = -1;
    const move = (from, to) => {
      if (to < 0 || to >= tags.length || from === to) return;
      const [t] = tags.splice(from, 1);
      tags.splice(to, 0, t);
      paint();
    };
    function orderStrip() {
      const strip = h("div.lx-nt-order-strip", { role: "list", "aria-label": "Tag order" });
      tags.forEach((t, i) => {
        const chip = h("div.lx-nt-order-chip", { role: "listitem", draggable: "true", tabIndex: 0, title: "Drag to reorder (or focus it and use the arrow keys)",
          ondragstart: (e) => { dragFrom = i; e.dataTransfer.effectAllowed = "move"; chip.classList.add("drag"); },
          ondragend: () => { dragFrom = -1; chip.classList.remove("drag"); },
          ondragover: (e) => { if (dragFrom >= 0) { e.preventDefault(); chip.classList.add("over"); } },
          ondragleave: () => chip.classList.remove("over"),
          ondrop: (e) => { e.preventDefault(); chip.classList.remove("over"); move(dragFrom, i); },
          onkeydown: (e) => {
            const d = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
            if (!d) return;
            e.preventDefault(); move(i, i + d);
            body.querySelectorAll(".lx-nt-order-chip")[i + d]?.focus();
          } },
          h("span.lx-nt-grip", { "aria-hidden": "true", text: "⋮⋮" }), h("span.lx-nt-num", { text: String(i + 1) }), S.nametag(t));
        strip.append(chip);
      });
      return h("section.lx-group", null,
        h("div.lx-group-head", null, h("h3", { text: "Order" }), h("p.ls-sub", { text: "Tags show on a name in this order, left first. Drag them (or use the arrow keys) to change it. When a name doesn't have room for all of its tags, the ones at the end are left off, never cut in half." })),
        h("div.lx-group-body", null, strip));
    }

    function card(t, i) {
      const isOpen = open.has(t.id);
      const head = h("button.lx-nt-head", { type: "button", "aria-expanded": String(isOpen), onclick: () => { isOpen ? open.delete(t.id) : open.add(t.id); paint(); } },
        h("span.lx-nt-num", { text: String(i + 1) }), S.nametag(t),
        h("span.ls-sub.ls-grow", { text: `${t.members.length} ${t.members.length === 1 ? "person" : "people"}${t.desc ? ` · ${t.desc}` : ""}` }),
        S.icon(isOpen ? "chevronUp" : "chevronDown", 18));
      if (!isOpen) return h("section.lx-group.lx-nt-card", null, head);
      // How it looks: in chat, in a list and on a profile.
      const previews = h("div.lx-nt-previews");
      const paintPreview = () => {
        const me = core.boot.me.name;
        const big = S.nametag(t); big.classList.add("ls-ntag-big");
        previews.replaceChildren(
          h("div.lx-nt-pv", null, h("span.ls-sub", { text: "Chat" }), h("div.lx-nt-pv-chat", null, h("b", { text: me }), S.nametag(t), h("span.ls-sub", { text: "Today at 4:20 PM" }))),
          h("div.lx-nt-pv", null, h("span.ls-sub", { text: "Lists" }), h("div.lx-nt-pv-list", null, avatar(core.boot.me, 28, "online"), h("div", null, h("span", { text: me }), S.nametag(t)))),
          h("div.lx-nt-pv", null, h("span.ls-sub", { text: "Profile" }), h("div.lx-nt-pv-profile", null, h("span", { text: me }), big)));
        head.replaceChild(S.nametag(t), head.children[1]);
      };
      const set = (k) => (e) => { t[k] = e.target.type === "checkbox" ? e.target.checked : e.target.value; paintPreview(); changed(); };
      const style = h("select.ls-input", { onchange: set("style"), "aria-label": "Style" },
        ...[["filled", "Filled"], ["soft", "Soft (see-through)"], ["outline", "Outline"], ["plain", "Just text"]].map(([v, l]) => h("option", { value: v, text: l, selected: (t.style || "filled") === v })));
      const file = h("input", { type: "file", accept: "image/png,image/webp,image/gif,image/jpeg", hidden: true, onchange: async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (!f) return;
        try { t.img = await shrink(f); paintPreview(); paintPic(); changed(); } catch (x) { toast(x.message, true); }
      } });
      const pic = h("div.lx-nt-pic");
      const paintPic = () => pic.replaceChildren(...[
        btn("ls-btn.small.grey", t.img ? "Change picture" : "Upload picture", () => file.click()),
        t.img ? btn("ls-btn.small.grey", "Remove picture", () => { t.img = ""; paintPreview(); paintPic(); changed(); }) : null, file].filter(Boolean));
      paintPic();
      // Who wears it: chips (a name that isn't an account shows red), and a box with suggestions.
      const chips = h("div.lx-nt-chips");
      const count = h("div.ls-sect");
      const paintChips = () => {
        count.textContent = `Who has it · ${t.members.length}`;
        chips.replaceChildren(...(t.members.length ? t.members.map((n) => h("span.lx-nt-chip" + (known.has(n.toLowerCase()) ? "" : ".bad"), { title: known.has(n.toLowerCase()) ? n : `No account is called ${n}` }, n,
          h("button.lx-nt-x", { type: "button", title: `Take it off ${n}`, "aria-label": `Take it off ${n}`, onclick: () => { t.members = t.members.filter((x) => x !== n); paintChips(); paintHeadCount(); changed(); } }, "×")))
          : [h("span.ls-sub", { text: "Nobody has this tag yet." })]));
      };
      const paintHeadCount = () => { head.querySelector(".ls-grow").textContent = `${t.members.length} ${t.members.length === 1 ? "person" : "people"}${t.desc ? ` · ${t.desc}` : ""}`; };
      paintChips();
      const add = h("input.ls-input", { placeholder: "Type a username (or several, separated by commas)", list: listId, spellcheck: false, autocapitalize: "off", autocomplete: "off", "aria-label": "Add people",
        onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); addNames(); } } });
      const addNames = () => {
        const have = new Set(t.members.map((n) => n.toLowerCase()));
        // Names can have spaces and symbols, so commas / new lines separate people. A piece that
        // isn't an account but whose space-separated words all are is several people (old habit).
        const picked = [];
        const whole = add.value.trim();
        if (known.has(whole.toLowerCase())) picked.push(whole);
        else for (const raw of whole.split(/[,\n]+/).map((x) => x.trim()).filter(Boolean)) {
          const words = raw.split(/\s+/);
          if (!known.has(raw.toLowerCase()) && words.length > 1 && words.every((w) => known.has(w.toLowerCase()))) picked.push(...words);
          else picked.push(raw);
        }
        for (const raw of picked) {
          const n = known.get(raw.toLowerCase()) || raw;
          if (!have.has(n.toLowerCase())) { t.members.push(n); have.add(n.toLowerCase()); }
        }
        add.value = ""; paintChips(); paintHeadCount(); changed();
      };
      const c = h("section.lx-group.lx-nt-card.open", null, head,
        h("div.lx-nt-inner", null,
          previews,
          h("div.lx-nt-grid", null,
            field("Text", h("input.ls-input", { value: t.text || "", maxLength: 32, placeholder: "e.g. VIP", oninput: set("text") })),
            field("Emoji or symbol", h("input.ls-input", { value: t.icon || "", maxLength: 16, placeholder: "e.g. ⭐ (or leave empty)", oninput: set("icon") })),
            field("Text color", h("input.lx-nt-color", { type: "color", value: t.color || "#ffffff", oninput: set("color") })),
            field("Tag color", h("input.lx-nt-color", { type: "color", value: t.bg || "#5865f2", oninput: set("bg") })),
            field("Style", style),
            field("Hover text", h("input.ls-input", { value: t.desc || "", maxLength: 140, placeholder: "Shown when someone points at it", oninput: (e) => { set("desc")(e); paintHeadCount(); } }))),
          h("div.lx-nt-opts", null,
            h("label.ls-check", null, h("input", { type: "checkbox", checked: !!t.bold, onchange: set("bold") }), h("span", { text: "Bold capitals" })),
            h("label.ls-check", null, h("input", { type: "checkbox", checked: !!t.glow, onchange: set("glow") }), h("span", { text: "Glow" })),
            h("span.ls-sub", { text: "Picture (shown instead of the emoji):" }), pic),
          count, chips,
          h("div.lx-nt-add", null, add, btn("ls-btn.small", "Add", addNames)),
          h("div.lx-nt-foot", null,
            btn("ls-btn.small.grey", "Duplicate", () => { const copy = { ...JSON.parse(JSON.stringify(t)), id: newId(), text: t.text ? `${t.text} copy` : t.text, members: [] }; tags.splice(i + 1, 0, copy); open.add(copy.id); paint(); }),
            btn("ls-btn.small.red", "Delete tag", async () => {
              if (!(await S.manage.confirm("Delete tag", `Delete "${t.text || t.icon || "this tag"}"? It comes off everyone when you save.`, { ok: "Delete", danger: true }))) return;
              tags.splice(i, 1); paint();
            }))));
      paintPreview();
      return c;
    }
    function paint() {
      const first = !!body.querySelector(":scope > .lx-loading-rows");
      body.replaceChildren(peopleList,
        ...(tags.length > 1 ? [orderStrip()] : []),
        ...(tags.length ? tags.map(card) : [emptyState("crown", "No name tags yet", "Make one, give it to people and save.")]),
        h("div.lx-form-actions", null, btn("ls-btn.grey", [S.icon("plus", 15), "New tag"], () => {
          const t = { id: newId(), text: "New tag", icon: "", img: "", color: "#ffffff", bg: "#5865f2", style: "filled", desc: "", bold: false, glow: false, members: [] };
          tags.push(t); open.add(t.id); paint();
          body.querySelector(".lx-nt-card.open:last-of-type input")?.focus();
        })),
        bar);
      if (first) arrive(body);
      paintBar();
    }
    paint();
  }
  async function adminAdmins(pane) {
    pane.append(paneHead("Admins", "Give people exactly the admin permissions they need. Only you (the head admin) can change this. Admins can't act on each other."));
    const list = h("div.lx-table", null, skelRows(1));
    const err = h("div.ls-form-err");
    const name = h("input.ls-input", { placeholder: "Username to make an admin", spellcheck: false, autocapitalize: "off", "aria-label": "Username to make an admin" });
    const choose = btn("ls-btn", "Choose permissions", async () => {
      err.textContent = "";
      try {
        const users = (await core.api("admin_users", { q: name.value.trim() })).users;
        const u = users.find((x) => x.name.toLowerCase() === name.value.trim().toLowerCase());
        if (!u) throw new Error("No account has that username.");
        if (u.admin === "head") throw new Error("That's the head admin.");
        editGrants(u, []);
      } catch (e) { err.textContent = e.message; }
    });
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); choose.click(); } });
    pane.append(list, group("Add an admin", "Pick their permissions next.", h("div.lx-inline-form", null, name, choose), err));
    let info;
    const editGrants = (u, perms) => {
      const picked = new Set(perms);
      const boxes = Object.entries(info.permInfo).map(([p, label]) => h("label.ls-check", null, h("input", { type: "checkbox", checked: picked.has(p), onchange: (e) => (e.target.checked ? picked.add(p) : picked.delete(p)) }), h("span", { text: label })));
      const e2 = h("div.ls-form-err");
      S.manage.modal(`Admin permissions: ${u.name}`, h("div.ls-form", null, h("div.ls-check-list", null, ...boxes), h("p.ls-sub", { text: "Untick everything to remove them as an admin." }), e2), {
        actions: (close) => [btn("ls-btn.grey", "Cancel", close), btn("ls-btn", "Save", () => attempt(e2, async () => { info = await core.api("admin_grants", { id: u.id, perms: [...picked] }); paint(); close(); }))],
      });
    };
    const paint = () => {
      clearFor(list);
      if (!info.admins.length) list.append(emptyState("shield", "No other admins yet", "Add one below, with just the permissions they need."));
      for (const a of info.admins) {
        // (each permission as a small chip, so a long list reads at a glance)
        list.append(h("div.lx-trow.lx-admin-row", null, avatar(a, 32), h("div.ls-grow", null, h("b.lx-trow-name", null, a.name, h("span.lx-admin-n", { text: `${a.perms.length} permission${a.perms.length === 1 ? "" : "s"}` })),
          h("div.lx-perm-chips", null, ...a.perms.map((p) => h("span.lx-perm-chip", { text: info.permInfo[p] || p })))),
          h("span.lx-trow-acts", null, btn("ls-btn.small.grey", "Edit", () => editGrants(a, a.perms), `Edit ${a.name}'s permissions`),
            btn("ls-btn.small.red", "Remove", async () => { if (await S.manage.confirm(`Remove ${a.name}`, `Remove all of ${a.name}'s admin permissions?`, { ok: "Remove", danger: true })) attempt(err, async () => { info = await core.api("admin_grants", { id: a.id, perms: [] }); paint(); }); }))));
      }
    };
    const fill = async () => { try { info = await core.api("admin_admins"); paint(); } catch (e) { list.replaceChildren(errorState("Couldn't load the admins", e.message, () => { list.replaceChildren(skelRows(1)); fill(); })); } };
    fill();
  }
  async function adminAudit(pane) {
    // Filtering is over the entries loaded so far (Load older brings more in, and they're filtered too).
    const q = h("input.ls-input.lx-search.lx-audit-search", { type: "search", placeholder: "Filter by name, action or detail", "aria-label": "Filter the audit log", spellcheck: false });
    pane.append(paneHead("Audit log", "Admin actions and account security events. Passwords, codes and messages are never logged."), h("div.lx-audit-tools", null, h("div.lx-search-wrap", null, q)));
    const list = h("div.lx-table.lx-audit", null, skelRows(8, ".lx-skel-when"));
    const none = h("div.lx-audit-none", { hidden: true }, emptyState("search", "No entries match", "Try another name or action, or Load older to search further back."));
    const more = btn("ls-btn.small.grey.lx-load-more", "Load older", () => busy(more, load));
    more.hidden = true;
    pane.append(list, more);
    const filter = () => {
      const words = q.value.trim().toLowerCase();
      let n = 0;
      for (const r of list.querySelectorAll(".lx-trow")) { r.hidden = !!words && !r.dataset.text.includes(words); n += !r.hidden; }
      none.hidden = !words || n > 0;
    };
    q.oninput = filter;
    let before = 0;
    const load = async () => {
      try {
        const out = await core.api("admin_audit", { before });
        list.querySelector(".lx-loading-rows")?.remove();
        const from = list.children.length;
        for (const e of out.entries) {
          const detail = e.detail ? Object.entries(e.detail).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ") : "";
          const at = new Date(e.at);
          // (the action's chip is coloured by its kind: admin actions blue, account and sign-in events amber)
          list.append(h("div.lx-trow", { "data-text": `${e.actor} ${e.action} ${e.target || ""} ${detail}`.toLowerCase() },
            h("div.lx-audit-time", { title: at.toLocaleString() }, h("b", { text: at.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) }), h("span.ls-sub", { text: at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })),
            h("div.ls-grow.lx-audit-what", null, h("div.lx-audit-line", null, avatar({ name: e.actor }, 20), h("b", { text: e.actor }), h("code", { text: e.action, "data-kind": e.action.split(".")[0] }), e.target ? h("span.lx-audit-target", { text: "→ " + e.target }) : null),
              detail ? h("div.ls-sub", { text: detail }) : null)));
          before = e.id;
        }
        arrive(list, from);
        more.hidden = out.entries.length < 100;
        if (!list.querySelector(".lx-trow")) list.append(emptyState("file", "Nothing logged yet", "Admin actions and sign-in events show up here."));
        else if (!none.isConnected) list.prepend(none);
        filter();
      } catch (e) {
        list.querySelector(".lx-loading-rows")?.remove();
        const fail = errorState("Couldn't load the audit log", e.message, () => { fail.remove(); list.append(skelRows(before ? 3 : 8, ".lx-skel-when")); load(); });
        list.append(fail);
      }
    };
    load();
  }

  // ---- The Sequel: the Horizon Server's world border (sequel.js draws it with these helpers) ----
  // leaveGuard: a page with unsaved work (Admin > Horizon) sets it; it is asked
  // before another page opens, and may say no.
  let leaveGuard = null;
  let SQ = null;
  const initSequel = () => globalThis.LauncherSequel({ S, core, h, btn, avatar, cached, loadError, retryLoad, dropCache, emptyState, errorState, skel, personSkel, paneHead, group, dangerZone, countPill, shortDate,
    profileLink, rise, filled, artFor, field, attempt, busy, serverNow, toast, render: () => render(), quietRender: (changed) => quietRender(changed), setLeaveGuard: (fn) => { leaveGuard = fn; } });

  // The templates keep the deployment's versioned URLs and stylesheet order.
  const assetLoads = new Map();
  function loadAsset(source, template) {
    const script = source.tagName === "SCRIPT";
    const url = source.getAttribute(script ? "src" : "href");
    if (assetLoads.has(url)) return assetLoads.get(url);
    const load = new Promise((resolve, reject) => {
      const node = document.createElement(script ? "script" : "link");
      if (script) {
        node.async = false;
        node.src = url;
      } else {
        node.rel = "stylesheet";
        node.href = url;
      }
      node.onload = () => resolve();
      node.onerror = () => {
        assetLoads.delete(url);
        node.remove();
        reject(new Error("Couldn't load " + url.split("/").pop()));
      };
      template.before(node);
    });
    assetLoads.set(url, load);
    return load;
  }
  function pageAssets({ page, rest }) {
    if (page === "admin") return rest[0] === "horizon" ? ["admin", "horizon"] : ["admin"];
    if (page === "hosting") return [page];
    if (page === "sequel" || (page === "library" && ["horizon", "minecraft-editions"].includes(rest[0]))) return ["horizon"];
    return [];
  }
  const assetGroups = new Map();
  function preparePage(r) {
    for (const name of pageAssets(r)) {
      if (assetGroups.has(name)) continue;
      const template = document.getElementById("assets-" + name);
      const state = { ready: false, error: null };
      assetGroups.set(name, state);
      Promise.all([...template.content.children].map((node) => loadAsset(node, template))).then(() => {
        if (name === "horizon") SQ = initSequel();
        if (name === "hosting") HOSTING = globalThis.LauncherHosting(featureCtx);
        if (name === "admin") ADMINX = globalThis.LauncherAdmin({ ...featureCtx, countPill, lookText });
        state.ready = true;
      }).catch((error) => { state.error = error.message; }).finally(() => {
        if (screen === "app" && pageAssets(route()).includes(name)) render();
      });
    }
  }
  function waitingPage(r) {
    preparePage(r);
    for (const name of pageAssets(r)) {
      const state = assetGroups.get(name);
      if (state.error) return errorState("Couldn't open this page", state.error, () => {
        assetGroups.delete(name);
        render();
      });
      if (!state.ready) return h("section.lx-pane", { role: "status", "aria-busy": "true" }, skelRows(4));
    }
    return null;
  }

  // ---- render ----
  let shownRoute = null;
  // ---- console layouts (console.js): made on first use, with the helpers they need ----
  let CON = null;
  // The pages, for the console top bar (the classic one is topbar()).
  function navItems() {
    const page = route().page;
    const out = [];
    const add = (id, label, icon, badge) => out.push({ id, label, icon, href: `#/${id}`, badge, on: page === id });
    add("library", "Games", "library");
    add("social", "Social", "chat", core.unreadTotal());
    if (core.boot.streaming?.allowed) add("streaming", "Streaming", "screenShare");
    add("tutorial", "Tutorial", "play");
    add("feedback", "Feedback", "megaphone", core.boot.feedbackUnread || 0);
    add("settings", "Settings", "settings");
    // (Storage: an app of its own, opening Settings > Storage)
    const sto = page === "settings" && route().rest?.[0] === "storage";
    if (sto) out[out.length - 1].on = false;
    out.push({ id: "storage", label: "Storage", icon: "drive", href: "#/settings/storage", on: sto });
    out.push({ id: "hosting", label: "Server Hosting", icon: "mcserver", href: "#/hosting", on: page === "hosting" });
    const admin = core.boot.admin;
    if (admin === "all" || admin?.length) add("admin", "Admin", "shield");
    if (core.boot.site.downloads) out.push({ id: "downloads", label: "Downloads", icon: "download", href: core.boot.site.downloads, ext: true });
    if (core.boot.site.backups) out.push({ id: "backups", label: "Backups", icon: "globe", href: core.boot.site.backups, ext: true });
    return out;
  }
  function consoleOn() {
    if (!globalThis.LauncherConsole) return false;
    CON ||= globalThis.LauncherConsole({
      h, S, core, avatar, route, userMenu, artImg, warmPic, ART_COLOUR, ART_LOGO, ART_ICON, installed, updateNeeded, hours, installHref, startInstall, resumable, installNote, jobOf, jobLine, jobBox, playGame, boardOf, peekBoard, optionsSheet, loadFileSheet, hasFile: (id) => !!GAME_FILE[id], removeGame: (g) => INST?.remove(g),
      heroSrc: (art) => (ART_PICS.has(art) ? artUrl(`/launcher/art/${art}-hero.webp`, art) : null),
      playStats, playedOrder, libEntries, byTitle, groupArt, groupHref, groupGames, groupCount, pickedIn, gameStats,
      libSorted, libSortKey, libSortLabel, libSortMenu, siteHours,
      peekGameStats: (id) => cache.get("game:" + id)?.data ?? null,
      // (your achievement count for the Tiles top bar, like the gamerscore under the gamertag: only once your profile is loaded)
      // (your own profile: asking loads it when it isn't in yet, and the page is drawn again once it is)
      myProfile: () => { const d = profileData(core.boot.me.name); return d && !d.error ? d : null; },
      myScore: () => { const d = profileData(core.boot.me.name); return d && !d.error ? S.ach.summary(d).score : null; },
      myTrophies: () => { const d = profileData(core.boot.me.name); return d && !d.error ? S.ach.summary(d) : null; },
      setPick, navItems,
      // (the features round: filters, hidden games, top this week, in the console's own controls)
      tagFilters: () => FT?.tagFilters() || [], hiddenGames: () => FT?.hiddenGames() || [], setHidden: (id, on) => FT?.setHidden(id, on), isHidden: (id) => !!FT?.isHidden(id), topList: () => FT?.topList() || [],
      serverTag,
      openMods,
      extraOf,
      openRooms: () => S.extras?.openRooms() || [],
    });
    return CON.on();
  }
  function render() {
    document.querySelector(".ls-pop")?.remove();
    if (screen !== "app") {
      // (signed out: the sign-in pages are never in a console look, set early by index.html)
      document.documentElement.classList.remove("lx-cx", "lx-cx-tiles");
      S.streaming?.mount(null);
      app.replaceChildren(screen === "backup" && FT ? FT.backupSignIn(() => { screen = "signin"; render(); }) : screen === "signup" ? signupView() : screen === "recover" ? recoverView() : screen === "suspended" ? suspendedView() : signinView());
      return;
    }
    // "#/sequel" is the short address of The Sequel's page (the Horizon game page links it).
    const loadingPage = waitingPage(route());
    if (!loadingPage && route().page === "sequel") history.replaceState(null, "", gameById("horizon") && SQ ? SQ.HREF : "#/library");
    const r = route();
    let content;
    if (loadingPage) content = loadingPage;
    else if (r.page === "social") content = socialView(r.rest);
    else if (r.page === "settings") content = settingsView(r.rest);
    else if (r.page === "admin") content = adminView(r.rest);
    else if (r.page === "tutorial") content = tutorialView();
    else if (r.page === "feedback") content = feedbackView(r.rest);
    else if (r.page === "streaming") content = core.boot.streaming?.allowed ? h("div", { id: "lx-stream-slot" })
      : emptyState("lock", "Streaming unavailable", "Refresh the launcher and sign in again.");
    else if (r.page === "profile") {
      content = profileView(r.rest);
      const extra = !content.classList.contains("cxp") && FT?.profileExtras(decodeURIComponent(r.rest[0] || core.boot.me.name));
      if (extra) { extra.classList.add("lxf-page"); content.append(extra); }
    }
    else if (r.page === "collections" && FT) content = FT.collectionsView();
    else if (r.page === "hosting" && HOSTING) content = HOSTING.view(r.rest);
    else if (r.page === "status" && FT) content = FT.statusView(false);
    else if (r.page === "invite" && FT) content = FT.inviteView(r.rest[0]);
    // A console layout (Settings > Appearance > Layout) draws the library home and the games grid its own way, full screen.
    else if (consoleOn() && (!r.rest[0] || r.rest[0] === "all")) content = null;
    else content = libraryView(r.rest);
    // A console layout (Settings > Appearance > Layout): its homes are drawn by console.js,
    // and every other page gets its top bar and backdrop around the page itself.
    const cx = consoleOn();
    document.documentElement.classList.toggle("lx-cx", cx);
    // (the console home is showing: its ambient drift runs; behind other pages a Chromebook holds it still)
    document.documentElement.classList.toggle("lx-cx-home", cx && r.page === "library" && !r.rest[0]);
    // (game pages read this: quitting a game goes back to the console home, loading.js)
    try { if (localStorage.getItem("lx-layout") !== core.pref("layout")) localStorage.setItem("lx-layout", core.pref("layout")); } catch {}
    document.documentElement.classList.toggle("lx-cx-tiles", cx && core.pref("layout") === "tiles");
    // (the site banner hangs under the console's top bar: above it, the console's background covered it)
    const banner = core.boot.site.banner ? bannerEl(core.boot.site.banner) : null;
    if (!content) content = r.rest[0] === "all" ? CON.grid(null) : CON.home(banner);
    const hub = content.matches?.(".cxg");
    const full = content.matches?.(".cx") && !hub;
    rememberBanner(core.boot.site.banner);
    rememberGameBanners(core.boot.site.gameBanners);
    // Cards rise in when a page opens, not on the repaints that follow (presence, loaded stats).
    const where = location.hash;
    const fresh = where !== shownRoute;
    const hadHubAction = hub && !fresh && document.activeElement?.matches(".cxg-start");
    const old = app.firstElementChild?.matches(".lx-shell") ? app.firstElementChild : null;
    const restore = fresh ? carrySides(old) : keepPlace();
    const notes = FT?.topNotes() || [];
    const main = h("main.lx-content" + (fresh ? "" : ".lx-still"), { id: "lx-main" }, content);
    const where2 = r.page === "library" ? (r.rest[0] ? "library" : "home") : r.page;
    const shell = full ? h("div.lx-shell.lx-console" + (fresh ? ".lx-fresh" : ""), null, main)
      // (console layouts' Social: no site message under the bar, it sat on the chat's own header)
      : cx ? h("div.lx-shell.lx-cxpage" + (r.page === "social" ? ".full" : "") + (fresh ? ".lx-fresh" : ""), { "data-page": r.page }, CON.pageBack(), ...CON.top(where2, null), main)
      : h("div.lx-shell" + (r.page === "social" ? ".full" : "") + (fresh ? ".lx-fresh" : ""), null, topbar(), banner, main);
    // (what kind of page this is, for console.css: a class rather than ".lx-cxpage:has(.cxg)", which made
    // the browser search the whole page again on every change inside it, Social's included)
    if (cx && !full && r.page !== "social") {
      if (main.querySelector(".cxg")) shell.classList.add("cx-is-cxg");
      if (main.querySelector(".cxp")) shell.classList.add("cx-is-cxp");
    }
    // (announcements and the like: a floating stack over the page, out of its layout)
    if (notes.length) shell.append(h("div.lxf-float", null, ...notes));
    if (fresh) {
      if (shownRoute != null) placeMemo.set(shownRoute, scrollY);
      const shownBefore = shownRoute;
      shownRoute = where;
      unholdHeight();
      livened = new Set();
      const marks = markPlaces(old);
      const way = goWay(marks, shell);
      if (way) shell.classList.add(way);
      // (into the library from another page, or the first paint: its game list comes in row after row)
      if (r.page === "library" && !/^#\/library(\/|$)/.test(shownBefore || "")) shell.classList.add("lx-lib-enter");
      app.replaceChildren(shell);
      restore();
      // Back and Forward return to where that page was; any other way in starts at the top.
      const back = navKind === "traverse" ? placeMemo.get(where) || 0 : 0;
      navKind = "";
      pendingY = back ? { y: back, until: performance.now() + 4000 } : null;
      scrollTo(0, back);
      slideMarks(marks);
    } else {
      // A repaint changes only what changed: the rest (the game list, cards
      // that look the same) stays the very same elements, so their scroll, a
      // scroll still gliding, hover and loaded pictures carry on untouched.
      if (r.page !== "social") holdHeight();
      if (old) patchInto(old, shell); else app.replaceChildren(shell);
      restore();
      // (Back to a page whose parts were still loading: it gets there once they're in)
      if (pendingY && performance.now() < pendingY.until && scrollY < pendingY.y) scrollTo(0, pendingY.y);
    }
    // (streaming.js can be missing when an old copy of stream-input.js was cached: see streamingStale)
    const slot = document.getElementById("lx-stream-slot");
    if (S.streaming) S.streaming.mount(slot);
    else if (slot && !slot.firstChild) slot.append(emptyState("refresh", "Streaming needs a refresh", "Part of the page is out of date. Reload to fix it."),
      h("div.lx-group-foot", null, btn("ls-btn", "Reload", () => location.reload())));
    // AI: the bell in the console layouts' top bar.
    const cxTop = app.querySelector(".cx-top");
    // (with the other round buttons: before your picture on Row, at the end of the middle group on Tiles)
    if (cxTop && S.extras && !cxTop.querySelector(".ls-bell")) {
      const bell = S.extras.bellButton("cx-round");
      const middle = cxTop.querySelector(".cx-top-m");
      if (middle) middle.insertBefore(bell, middle.lastElementChild);
      else cxTop.querySelector(".cx-me")?.before(bell);
    }
    if (full || hub) CON.settle(app, fresh);
    if (hadHubAction && document.activeElement === document.body) app.querySelector(".cxg")?.cxStart?.()?.focus({ preventScroll: true });
    if (TOUR) TOUR.soon(); else if (core.boot?.me && (!tourSeen() || !pollDone())) withTour((t) => t.soon());
    if (SECRET) SECRET.paint(app, r); else if (core.boot?.vx && !core.boot.vx.paused) withSecret((x) => x.paint(app, r));
    watchCovers();
    watchHead();
    settleSoon();
    liven();
    driftArt();
    riseLater(fresh);
    paintedKey = presenceKey();
    const game = r.page === "library" && r.rest[0] ? gameById(r.rest[0]) : null;
    const title = game ? (r.rest[1] === "achievements" ? `Achievements · ${game.name}` : r.rest[1] === "sequel" && game.id === "horizon" ? (r.rest[2] === "chronicle" ? `Chronicle · The Sequel · ${game.name}` : `The Sequel · ${game.name}`) : game.name)
      : r.page === "library" && GROUPS.some((x) => x.id === r.rest[0]) ? (pickedIn(GROUPS.find((x) => x.id === r.rest[0]))?.name || GROUPS.find((x) => x.id === r.rest[0]).title)
      : r.page === "library" && r.rest[0] === "all" ? "Games"
      : { collections: "Collections", hosting: "Server Hosting", status: "Status", invite: "Server invite", social: "Social", settings: "Settings", admin: "Admin", tutorial: "Tutorial", feedback: "Feedback", profile: decodeURIComponent(r.rest[0] || "Profile") }[r.page];
    // (a tab note waiting to be seen stays; this is the title it goes back to)
    { const t = title ? `${title} · Launcher` : "Launcher"; if (tabNoteWas !== null) tabNoteWas = t; else { document.title = t; S.badgeTitle?.(); } }
  }
  // A repaint of the same page keeps its place: the scroll of the page and of
  // its side lists, and the keyboard focus (found again by what it is, since
  // every element is new). A mouse click's focus isn't kept: nobody sees it.
  const FOCUSABLE = "a[href], button, summary, input, select, textarea, [tabindex]";
  const focusKey = (el) => `${el.tagName}|${el.getAttribute("href") || ""}|${el.dataset.focus || el.getAttribute("aria-label") || el.textContent.trim().slice(0, 40)}`;
  const keepScrolls = S.ui.helpers.keepScrolls;
  function keepPlace() {
    const scrolls = keepScrolls(app);
    const y = scrollY;
    const a = document.activeElement;
    let focus = null;
    if (a && a !== document.body && app.contains(a) && a.matches(":focus-visible")) {
      const key = focusKey(a);
      focus = [key, [...app.querySelectorAll(FOCUSABLE)].filter((el) => focusKey(el) === key).indexOf(a)];
    }
    return () => {
      scrolls();
      if (scrollY !== y) scrollTo(0, y);
      if (focus) [...app.querySelectorAll(FOCUSABLE)].filter((el) => focusKey(el) === focus[0])[focus[1]]?.focus({ preventScroll: true });
    };
  }
  // The side lists are the same lists on the next page (the game list on every
  // library page, Settings' and Admin's section lists): they keep their place,
  // and the open row is scrolled into view only when it's out of sight.
  // The open tab's underline and the side lists' open-row marker slide from the
  // old row to the new one when a page opens (FLIP on their ::after / ::before),
  // and the page comes in from the side its tab is on (lx-go-next / -prev), or
  // from above for a row higher up in Settings' and Admin's menus (lx-go-up).
  const MARKS = [[".lx-top .lx-nav-item", "::after", "x", ".lx-top"], [".lx-lib-side .lx-lib-row", "::before", "y", ".lx-lib-side"], [".lx-sub-nav .ls-side-row", "::before", "y", ".lx-sub-nav"]];
  // (only the rows that show: a phone's bottom bar keeps some tabs under MORE)
  const shownMarks = (root, k) => [...root.querySelectorAll(MARKS[k][0])].filter((el) => el.getClientRects().length);
  function markPlaces(root) {
    return MARKS.map(([, , , boxSel], k) => {
      const all = root ? shownMarks(root, k) : [];
      const on = all.find((el) => el.classList.contains("on"));
      // (n: the open page's place among all the tabs, shown or under MORE: which way the page comes in)
      const n = root ? [...root.querySelectorAll(MARKS[k][0])].filter((el) => !el.matches(".lx-nav-more")).findIndex((el) => el.classList.contains("on")) : -1;
      return on ? { i: all.indexOf(on), n, href: on.getAttribute("href") || on.className, r: on.getBoundingClientRect(), box: on.closest(boxSel).getBoundingClientRect() } : null;
    });
  }
  function goWay(was, shell) {
    if (calm.matches) return "";
    const index = (k) => [...shell.querySelectorAll(MARKS[k][0])].filter((el) => !el.matches(".lx-nav-more")).findIndex((el) => el.classList.contains("on"));
    const tab = index(0);
    if (was[0] && tab >= 0 && tab !== was[0].n) return tab > was[0].n ? "lx-go-next" : "lx-go-prev";
    const sub = index(2);
    if (was[2] && sub >= 0 && sub < was[2].n) return "lx-go-up";
    return "";
  }
  function slideMarks(was) {
    if (calm.matches) return;
    const now = markPlaces(app);
    MARKS.forEach(([, pseudo, axis], k) => {
      const a = was[k], b = now[k];
      if (!a || !b) return;
      const on = shownMarks(app, k)[b.i];
      // (the same row: the marker stays put rather than growing in again)
      let from = "none";
      if (a.href !== b.href) {
        const d = axis === "x" ? (a.r.left + a.r.width / 2 - a.box.left) - (b.r.left + b.r.width / 2 - b.box.left) : (a.r.top + a.r.height / 2 - a.box.top) - (b.r.top + b.r.height / 2 - b.box.top);
        const s = axis === "x" ? Math.max(0.2, (a.r.width - 24) / Math.max(1, b.r.width - 24)) : Math.max(0.2, a.r.height / Math.max(1, b.r.height));
        if (Math.abs(d) > 900) return; // (too far to read as a slide: it grows in instead)
        from = axis === "x" ? `translateX(${d}px) scaleX(${s})` : `translateY(${d}px) scaleY(${s})`;
      }
      try { on.animate([{ opacity: 1, transform: from }, { opacity: 1, transform: "none" }], { duration: 280, easing: EASE_OUT, pseudoElement: pseudo }); } catch {}
    });
  }
  const SIDE_LISTS = [".lx-lib-side", ".lx-lib-list", ".lx-sub-nav"];
  function carrySides(old) {
    const at = old ? SIDE_LISTS.map((sel) => { const el = old.querySelector(sel); return el ? [sel, el.scrollTop, el.scrollLeft] : null; }).filter(Boolean) : [];
    return () => {
      for (const [sel, top, left] of at) { const el = app.querySelector(sel); if (el) { el.scrollTop = top; el.scrollLeft = left; } }
      for (const sel of SIDE_LISTS) {
        const el = app.querySelector(sel);
        const on = el?.querySelector(":scope > .on, :scope > * > .on");
        if (!on) continue;
        const box = el.getBoundingClientRect(), r = on.getBoundingClientRect(), z = el.currentCSSZoom || 1; // (rects: screen px; scroll: the zoomed console's px)
        if (el.scrollHeight > el.clientHeight + 1) { if (r.top < box.top) el.scrollTop -= (box.top - r.top) / z + 8; else if (r.bottom > box.bottom) el.scrollTop += (r.bottom - box.bottom) / z + 8; }
        if (el.scrollWidth > el.clientWidth + 1) { if (r.left < box.left) el.scrollLeft -= (box.left - r.left) / z + 12; else if (r.right > box.right) el.scrollLeft += (r.right - box.right) / z + 36; }
      }
    };
  }
  // A repaint puts the new page into the old one: a part that looks exactly the
  // same keeps its old element; the page's plain frames (no handlers of their
  // own) are walked into; anything else that changed is swapped whole.
  // (.lx-frame: a page's own plain frames opt in, e.g. The Sequel's columns in sequel.js)
  const FRAMES = ".lx-shell, .lx-content, .lx-library, .lx-home, .lx-home-body, .lx-home-main, .lx-home-rail, .lx-frame";
  // (each copy of the logo has its own gradient ids, so those don't count as a change)
  const looksSame = (a, b) => a.isEqualNode(b) || (!!a.querySelector(".ls-logo-mark") && a.outerHTML.replace(/ls-logo-\d+/g, "") === b.outerHTML.replace(/ls-logo-\d+/g, ""));
  function patchInto(a, b) {
    // The fixed hub artwork keeps its decoded image and fade state across tab and stats updates.
    if (a.matches(".cxg-cover") && b.matches(".cxg-cover") && a.dataset.art === b.dataset.art) return;
    if (a.tagName === b.tagName && a.matches(FRAMES) && b.matches(FRAMES) && a.childNodes.length === a.children.length && b.childNodes.length === b.children.length && a.children.length === b.children.length) {
      for (const n of b.getAttributeNames()) if (a.getAttribute(n) !== b.getAttribute(n)) a.setAttribute(n, b.getAttribute(n));
      for (const n of a.getAttributeNames()) if (!b.hasAttribute(n)) a.removeAttribute(n);
      const kids = [...b.children];
      [...a.children].forEach((k, i) => patchInto(k, kids[i]));
      return;
    }
    if (looksSame(a, b)) return;
    if (CON?.replaceScene?.(a, b)) return;
    a.replaceWith(b);
  }
  // While a repaint's new parts load (pictures, a taller card), the page keeps
  // its height for a moment, so the browser doesn't pull the scroll up.
  let heightTimer = 0;
  function holdHeight() {
    clearTimeout(heightTimer);
    app.style.minHeight = app.offsetHeight + "px";
    heightTimer = setTimeout(unholdHeight, 1500);
  }
  function unholdHeight() { clearTimeout(heightTimer); app.style.minHeight = ""; }
  // A card fades in from see-through (lx-rise, lx-fill). Some browsers left a
  // fade stuck at its start, so whole cards stayed invisible: a moment after a
  // page is drawn, any fade that should be over is jumped to its end. (finish(),
  // not a class change: the cards stay the same elements for patchInto.)
  const FADES = new Set(["lx-rise", "lx-fill", "lx-drop", "lx-in"]);
  let settleTimer = 0;
  function settleSoon() {
    if (settleTimer) return;
    settleTimer = setTimeout(() => {
      settleTimer = 0;
      const now = performance.now();
      let later = false;
      for (const el of app.querySelectorAll(".lx-rise, .lx-fill, .lx-pane, .lx-tut-main, .lx-profile-wrap, .lx-empty, .lx-fail")) {
        for (const a of el.getAnimations?.() || []) {
          if (!FADES.has(a.animationName) || a.playState === "finished") continue;
          // (one that only just started is left to play; it's looked at again shortly)
          if (a.startTime != null && !a.pending && now - a.startTime < 1000) { later = true; continue; }
          try { a.finish(); } catch {}
        }
      }
      if (later) settleSoon();
    }, 1200);
  }
  // The side lists stick under the top bar and the site banner (--lx-head), and
  // are as tall as the window below them, so their last row is always reachable.
  const headWatch = typeof ResizeObserver === "function" ? new ResizeObserver(() => setHead()) : null;
  let watchedBanner = null;
  function setHead() {
    // (a console layout's pages: its top bar and the banner under it)
    const cxTop = app.querySelector(".lx-shell > .cx-top");
    const px = cxTop ? cxTop.offsetHeight + (app.querySelector(".lx-shell > .cx-banner-slot")?.offsetHeight || 0)
      : (app.querySelector(".lx-shell > .lx-top")?.offsetHeight || 58) + (app.querySelector(".lx-shell > .lx-banner")?.offsetHeight || 0);
    if (document.documentElement.style.getPropertyValue("--lx-head") !== px + "px") document.documentElement.style.setProperty("--lx-head", px + "px");
  }
  function watchHead() {
    const b = app.querySelector(".lx-shell > .lx-banner");
    if (b !== watchedBanner) { if (watchedBanner) headWatch?.unobserve(watchedBanner); if (b) headWatch?.observe(b); watchedBanner = b; }
    setHead();
  }
  // Where each page was scrolled to, for Back and Forward (the Navigation API says which way it went).
  const placeMemo = new Map();
  let navKind = "", pendingY = null;
  globalThis.navigation?.addEventListener?.("navigate", (e) => { navKind = e.navigationType; });
  // The player is scrolling (wheel, touch, a held scrollbar, keys): repaints wait till they stop.
  let scrolledAt = 0, heldAt = 0;
  const touchedScroll = () => { scrolledAt = performance.now(); pendingY = null; };
  addEventListener("scroll", () => { scrolledAt = performance.now(); }, { capture: true, passive: true });
  for (const type of ["wheel", "touchmove"]) addEventListener(type, touchedScroll, { capture: true, passive: true });
  addEventListener("keydown", (e) => { if (/^(Page|Arrow(Up|Down)|Home|End| )/.test(e.key)) touchedScroll(); }, true);
  addEventListener("pointerdown", () => { heldAt = performance.now(); pendingY = null; }, true);
  for (const type of ["pointerup", "pointercancel", "blur"]) addEventListener(type, () => { heldAt = 0; }, true);
  const scrollingNow = () => performance.now() - scrolledAt < 700 || (heldAt && performance.now() - heldAt < 15_000);
  // Opening another page cross-fades to it (the top bar stays put), where the browser can.
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  function routeTo() {
    const { page, rest } = route();
    preparePage({ page, rest });
    const nextHub = page === "library" && rest[0] && rest[0] !== "all" && rest[1] !== "sequel";
    // The fixed game art is already faded into the page. Avoid taking a second full-screen snapshot.
    if (consoleOn() && (nextHub || app.querySelector(".cxg"))) return render();
    // (a Chromebook: no crossfade. It photographs the whole old and new page and blends the two
    // full-screen pictures, which held up every page change; the new page's own rise-in still plays.)
    if (!document.startViewTransition || calm.matches || document.hidden || lowEnd) return render();
    // (a quick second navigation skips the first transition: its promises reject, which is fine)
    let drawn = false;
    const vt = document.startViewTransition(() => { drawn = true; render(); });
    vt.ready.catch(() => {}); vt.finished.catch(() => {}); vt.updateCallbackDone.catch(() => {});
    // (the transition waits for a painted frame before it draws the new page; a page that
    // isn't painting just then, busy or in a background pane, would keep showing the old
    // page, so past 400 ms the animation is dropped and the page drawn at once)
    setTimeout(() => { if (!drawn) vt.skipTransition(); }, 400);
  }

  // A player who was signed in last time sees the launcher's outline while it
  // loads (instead of a blank page with a logo), so nothing jumps when it fills in.
  const SIGNED_KEY = "lx-signed-in";
  const wasSignedIn = () => { try { return localStorage.getItem(SIGNED_KEY) === "1"; } catch { return false; } };
  const rememberSignedIn = (yes) => { try { yes ? localStorage.setItem(SIGNED_KEY, "1") : localStorage.removeItem(SIGNED_KEY); } catch {} };
  // The site banner from last time is in the outline too, so the page doesn't drop by its height when boot brings it.
  const BANNER_KEY = "lx-banner";
  let bannerSaved; // (read once, on the first render)
  const savedBanner = () => { try { return localStorage.getItem(BANNER_KEY) || null; } catch { return null; } };
  function rememberBanner(text) {
    if (bannerSaved === undefined) bannerSaved = savedBanner();
    if ((text || null) === bannerSaved) return;
    bannerSaved = text || null;
    try { text ? localStorage.setItem(BANNER_KEY, text) : localStorage.removeItem(BANNER_KEY); } catch {}
  }
  // Each game's own banner too, so a game page's first paint shows the right one (its head script reads this).
  const GAME_BANNERS_KEY = "lx-game-banners";
  let gameBannersSaved;
  function rememberGameBanners(map) {
    const value = map && Object.keys(map).length ? JSON.stringify(map) : null;
    if (value === gameBannersSaved) return;
    gameBannersSaved = value;
    try { value ? localStorage.setItem(GAME_BANNERS_KEY, value) : localStorage.removeItem(GAME_BANNERS_KEY); } catch {}
  }
  function bootView() {
    if (!wasSignedIn()) return h("div.lx-loading", null, h("span.lx-logo", null, S.logo(48)));
    // A console layout (set before the first paint, index.html): the console's own outline,
    // its top bar and a row (Row) or the dashboard's tiles (Tiles), on its dark backdrop.
    if (document.documentElement.classList.contains("lx-cx")) {
      const tiles = document.documentElement.classList.contains("lx-cx-tiles");
      const bar = h("div.cx-boot-top", null,
        ...(tiles ? [skel(".cx-boot-av"), ...[0, 1, 2, 3].map(() => skel(".cx-boot-round"))] : [skel(".cx-boot-tab"), skel(".cx-boot-tab")]),
        h("span.ls-grow"), ...(tiles ? [] : [0, 1, 2, 3].map(() => skel(".cx-boot-round"))), ...(tiles ? [] : [skel(".cx-boot-av")]), skel(".cx-boot-clock"));
      const body = tiles
        ? h("div.cx-boot-dash", null, skel(".cx-boot-big"), h("div.cx-boot-smalls", null, ...Array.from({ length: 8 }, () => skel(".cx-boot-sq"))))
        : h("div.cx-boot-row", null, h("div.cx-boot-tiles", null, skel(".cx-boot-sq.on"), ...Array.from({ length: 7 }, () => skel(".cx-boot-sq"))),
          skel(".cx-boot-title"), skel(".cx-boot-line"), h("div.cx-boot-acts", null, skel(".cx-boot-play"), skel(".cx-boot-round")));
      return h("div.lx-shell.lx-boot.cx-boot-wait", { "aria-busy": "true", "aria-label": "Loading the launcher" }, bar, body);
    }
    const tabs = h("nav.lx-nav", null, ...[0, 1, 2, 3].map(() => skel(".lx-boot-tab")));
    // The same shapes as what comes: the account button, then the side list's search, Home and game rows.
    const me = h("div.lx-boot-user", null, skel(".lx-boot-me"), h("div.lx-boot-lines", null, skel(".lx-skel-ln"), skel(".lx-skel-ln.short")));
    const gameRow = () => h("div.lx-boot-row", null, skel(".lx-boot-ic"), skel(".lx-skel-ln"));
    return h("div.lx-shell.lx-boot", { "aria-busy": "true", "aria-label": "Loading the launcher" },
      h("header.lx-top", null, h("span.lx-brand", null, h("span.lx-logo", null, S.logo(26)), h("span", { text: "LAUNCHER" })), tabs, h("span.ls-grow"), me),
      savedBanner() ? bannerEl(savedBanner()) : null,
      h("main.lx-content", null, h("div.lx-library", null,
        h("aside.lx-lib-side", null, skel(".lx-boot-search"), h("div.lx-boot-row.on", null, skel(".lx-boot-ic"), skel(".lx-skel-ln")), skel(".lx-boot-sect"), ...Array.from({ length: 8 }, gameRow)),
        bootMain())));
  }
  // (opening on The Sequel's address: its own outline, so the page doesn't swap from the home's to its own)
  const bootMain = () => {
    const r = route();
    return r.page === "library" && r.rest[0] === "horizon" && r.rest[1] === "sequel" && SQ ? (r.rest[2] === "chronicle" && SQ.chronicle ? SQ.chronicle({ id: "horizon", name: "", art: "horizon" }) : SQ.page({ id: "horizon", name: "", art: "horizon" })) : homeSkel();
  };

  // signedIn: someone was signed in here last time (or just signed in). Then
  // the opening page's data goes out with boot (prefetch); otherwise it's
  // most likely the sign-in page, whose site settings go out with boot.
  async function start(signedIn = wasSignedIn()) {
    forgetData();
    startStage = "boot";
    // Still on the loading outline after 10 s: say where it stopped, and once
    // boot is in, draw the page anyway (what's still loading fills in as it comes).
    const stuck = setTimeout(() => {
      if (!app.querySelector(".lx-boot")) return;
      reportProblem("stuck", startStage);
      if (core.boot && screen !== "app") { screen = "app"; render(); }
    }, 10_000);
    const siteLoad = signedIn ? null : loadSite();
    // (boot goes out first, then the page's own data: boot is what the page waits for)
    const booting = core.start({ signedOut: !signedIn });
    if (signedIn) {
      preparePage(route());
      prefetch();
    }
    const ok = await booting;
    startStage = "booted";
    rememberSignedIn(ok);
    try { ok ? localStorage.setItem(ME_KEY, core.boot.me.name) : localStorage.removeItem(ME_KEY); } catch {}
    if (!ok) await (siteLoad || loadSite());
    if (ok) {
      screen = "app";
      FT?.openPendingInvite();
      gamePageNotes();
      const denied = location.hash.match(/^#denied=([a-z0-9-]+)/);
      if (denied) {
        const g = core.boot.games.find((x) => x.id === denied[1]);
        history.replaceState(null, "", "#/library");
        setTimeout(() => toast(g ? (g.state === "soon" ? `${g.name} isn't out yet.` : `You don't have access to ${g.name}.`) : "That game isn't available.", true), 0);
      }
      // (opening with no game installed used to jump to the Tutorial; INSTALL is one click
      // now, so the launcher always opens on its home)
      // Achievements already in this browser's saves (Minecraft worlds, Terraria) are sent quietly.
      setTimeout(() => S.ach?.syncDevice(), 4000);
      // (a page whose parts are still loading placeholders 25 s on: which loads are out)
      setTimeout(() => { if (screen === "app" && document.querySelector(".lx-content .lx-skel")) reportProblem("slow", "placeholders"); }, 25_000);
    }
    startStage = "render";
    render();
    startStage = "shown";
    clearTimeout(stuck);
    return ok;
  }

  window.addEventListener("hashchange", () => {
    if (screen !== "app") return;
    // (leaving a page with unsaved work: it may say no, and the address goes back)
    if (leaveGuard && shownRoute && location.hash !== shownRoute) {
      if (!leaveGuard()) { history.replaceState(null, "", shownRoute); return; }
      leaveGuard = null;
    }
    routeTo();
  });
  // "/" searches the library, like Steam's and most launchers' search boxes.
  addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || screen !== "app" || route().page !== "library") return;
    if (e.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector(".ls-modal-back, .ls-pop")) return;
    const search = document.querySelector(".lx-lib-side .lx-search");
    if (!search?.offsetParent) return;
    e.preventDefault();
    search.focus();
    search.select();
  });
  core.on("state", () => { if (screen === "app") updateBadges(); });
  core.on("feedbackUnread", () => { if (screen === "app") updateBadges(); });
  // Boot came again (a setting was saved, an admin changed a game or the banner).
  // Settings, Admin, Feedback and the Tutorial load and repaint their own
  // parts, so only the top bar and the banner are redrawn there: a rebuilt
  // page would drop what's being typed in it (a banner, a link, a reply).
  const OWN_PAGES = new Set(["settings", "admin", "feedback", "tutorial", "hosting"]);
  function repaintHead() {
    const shell = app.firstElementChild;
    const top = shell?.matches(".lx-shell") ? shell.querySelector(":scope > .lx-top") : null;
    const main = shell?.querySelector(":scope > .lx-content");
    if (!top || !main || location.hash !== shownRoute) return false;
    const admin = core.boot.admin;
    if (route().page === "admin" && !(admin === "all" || admin?.length)) return false;
    const bar = topbar();
    if (!looksSame(top, bar)) { document.querySelector(".ls-pop")?.remove(); top.replaceWith(bar); }
    const was = shell.querySelector(":scope > .lx-banner");
    const banner = core.boot.site.banner ? bannerEl(core.boot.site.banner) : null;
    if (was && banner) { if (!was.isEqualNode(banner)) was.replaceWith(banner); } else if (was) was.remove(); else if (banner) main.before(banner);
    rememberBanner(core.boot.site.banner);
    rememberGameBanners(core.boot.site.gameBanners);
    watchHead();
    return true;
  }
  core.on("boot", () => { checkHosted(); if (screen === "app" && !(OWN_PAGES.has(route().page) && repaintHead())) render(); });
  core.on("suspended", (info) => { suspended = info; screen = "suspended"; render(); });
  core.on("signedout", (reason) => {
    rememberSignedIn(false);
    forgetData();
    leaveGuard = null;
    try { localStorage.removeItem(ME_KEY); } catch {}
    rememberBanner(null);
    rememberGameBanners(null);
    screen = "signin";
    socialMounted = false;
    loadSite().then(render);
    if (reason) setTimeout(() => toast(reason, true), 0);
  });
  // The top bar keeps its unread count and your status in place (every page,
  // the social page included), touching the page only when they changed.
  function updateBadges() {
    const n = core.unreadTotal();
    const tab = document.querySelector('.lx-nav-item[href="#/social"]');
    if (!tab) return;
    const pill = tab.querySelector(".ls-pill");
    if ((pill?.textContent || "") !== (n ? String(n) : "")) {
      pill?.remove();
      if (n) tab.append(h("span.ls-pill.inline.lx-pill-pop", { text: String(n) }));
    }
    const fbTab = document.querySelector('.lx-nav-item[href="#/feedback"]');
    const fb = core.boot.feedbackUnread || 0;
    // (and the Feedback page's own My feedback row)
    const fbSide = document.querySelector('.ls-side-row[href="#/feedback/mine"] .ls-pill');
    if (fbSide) { if (fb) fbSide.textContent = String(fb); else fbSide.remove(); }
    if (fbTab && (fbTab.querySelector(".ls-pill")?.textContent || "") !== (fb ? String(fb) : "")) {
      fbTab.querySelector(".ls-pill")?.remove();
      if (fb) fbTab.append(h("span.ls-pill.inline.lx-pill-pop", { text: String(fb) }));
    }
    const user = document.querySelector(".lx-user");
    const me = core.data?.me || core.boot.me;
    if (user && user.dataset.k !== userKey(me)) {
      user.querySelector(".ls-av")?.replaceWith(avatar(me, 32, core.shownStatus()));
      const label = user.querySelector(".lx-user-text .ls-sub");
      if (label) label.textContent = STATUS_LABEL[core.myStatus()] || "";
      user.dataset.k = userKey(me);
    }
    // Friends playing and statuses on the library and profiles refresh with presence.
    quietRender(false);
  }
  async function loadSite() {
    try { site = await core.api("site", {}, { quiet: true }); } catch {}
  }

  // The features round's views and library filters (launcher/features.js), with this page's helpers.
  const featureCtx = {
    h, S, core, btn, go, render: () => render(), toast, cached, dropCache, loadError, gameById, artFor, hours, avatar, profileLink, shortDate, paneHead, group, setRow, field, pwField,
    errorState, emptyState, skelRows, authShell, attempt, busy, playStats,
    heroSrc: (art) => (ART_PICS.has(art) ? artUrl(`/launcher/art/${art}-hero.webp`, art) : null), installed: (id) => installed.get(id) === true, start: (x) => start(x),
    // (a repaint for something that arrived by itself: never over a page someone may be typing in)
    softRender: () => { if (screen === "app" && !OWN_PAGES.has(route().page) && route().page !== "social") render(); },
  };
  FT = globalThis.LauncherFeatures?.(featureCtx) || null;


  (async () => {
    core.applyTheme();
    // AH: "<site>/status" works signed out, without starting the launcher.
    if (FT && /^\/status\/?$/.test(location.pathname)) {
      document.title = "Status · Launcher";
      app.replaceChildren(FT.statusView(true));
      return;
    }
    app.replaceChildren(bootView());
    try {
      await start();
    } catch (e) {
      reportProblem("error", "start", errorText(e));
      offlineRetry(e);
    }
  })();
  // Can't reach the server: keep trying by itself (3 s, then longer, up to 30 s apart), and at once
  // when the device comes back online or the tab is looked at again. "Try again" tries right away.
  function offlineRetry(first) {
    let wait = 3, left = wait, timer = 0, trying = false;
    const msg = h("p.ls-sub", { text: first?.message || "" });
    const count = h("p.ls-sub.lx-retry-count");
    const again = btn("ls-btn", "Try again", () => attempt());
    app.replaceChildren(h("div.lx-auth", null, h("div.lx-auth-card", null, h("h1", { text: "Can't reach the launcher" }), msg, count, again)));
    const tick = () => {
      if (!again.isConnected) return stop();
      if (trying) return;
      if (navigator.onLine === false) {
        count.textContent = "No internet connection. Waiting for it to come back…";
        return;
      }
      if (document.hidden) return;
      if (left <= 0) return attempt();
      count.textContent = `Trying again in ${left} s…`;
      left--;
    };
    async function attempt() {
      if (trying || !again.isConnected) return;
      trying = true;
      count.textContent = "Connecting…";
      again.disabled = true;
      try {
        await start();
        stop();
      } catch (e) {
        msg.textContent = e.message;
        wait = Math.min(30, wait * 2);
        left = wait;
        trying = false;
        again.disabled = false;
        tick();
      }
    }
    const soon = () => { if (!document.hidden && navigator.onLine !== false) attempt(); };
    function stop() { clearInterval(timer); removeEventListener("online", soon); document.removeEventListener("visibilitychange", soon); }
    addEventListener("online", soon);
    document.addEventListener("visibilitychange", soon);
    timer = setInterval(tick, 1000);
    tick();
  }
})();
