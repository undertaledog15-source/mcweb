// The Roblox page: Roblox's own web player (play.roblox.com, in beta) in a frame, through
// Scramjet (vendor/, pinned: scramjet 2.1.0, scramjet-controller 0.1.0, epoxy-transport 3.0.2,
// all AGPL-3.0, from github.com/MercuryWorkshop). Every request to Roblox is encrypted in this
// browser (epoxy-tls) and carried by the site's tunnel (server/wisp.js), which can't read it:
// players sign in to Roblox itself, and the site never sees their password or cookie.
// The game connection (WebTransport) goes straight to Roblox's game server.
// vendor/: core.js and core.wasm are scramjet's (scramjet.js, scramjet.wasm); frames.js, page.js
// and worker.js are scramjet-controller's (controller.api.js, controller.inject.js,
// controller.sw.js); net.js is epoxy-transport's. Renamed, along with the frame's prefix and
// the tunnel's path, so web filters that match well-known proxy file names don't block it.
// core.js is patched in four places so the $io and $rfs query parameters (the origin and page
// a request came from) go through the codec too, instead of naming Roblox in plain text; and in
// one more (the client's meta.origin) so a blank frame takes its parent's origin, as in a browser,
// instead of "null": Roblox's "Press and hold" check sets srcdoc from one, and that threw.
(() => {
  // This page's folder: /games/roblox/ on the site, /play/ on the Roblox lobby (roblox-lobby/).
  const OWN = location.pathname.replace(/[^/]*$/, "");
  const PREFIX = OWN + "~/p/";
  const TUNNEL = window.robloxLobby ? "/api/link" : "/api/wisp";
  // How the frame's addresses carry Roblox's: XORed and base64url, so "roblox.com" isn't
  // spelled out in them for a filter to match. (Scramjet copies these two functions into
  // every frame as source text, so they can't use anything from outside themselves.)
  const codec = {
    encode: (url) => {
      if (!url) return url;
      const b = new TextEncoder().encode(url);
      let s = "";
      for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i] ^ 0x5a);
      return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    },
    decode: (enc) => {
      if (!enc) return enc;
      try {
        const s = atob(enc.replace(/-/g, "+").replace(/_/g, "/"));
        const b = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) ^ 0x5a;
        return new TextDecoder().decode(b);
      } catch { return enc; }
    },
  };
  // The Roblox address a frame address (PREFIX<controller>/<frame>/<encoded>) is for, or "".
  const realUrl = (pathname) => {
    const m = pathname.startsWith(PREFIX) && pathname.slice(PREFIX.length).match(/^[^/]+\/[^/]+\/([^/]+)$/);
    return m ? codec.decode(m[1]) : "";
  };
  const RELOADED = "roblox:isolation-reload";
  const $ = (id) => document.getElementById(id);
  const play = $("roblox-play");

  // ?placeId=<n> opens that experience; otherwise Roblox's home page, to pick one.
  const params = new URLSearchParams(location.search);
  // Roblox's pages and APIs go through a home relay (tools/roblox-home-exit.mjs), so Roblox sees
  // one home connection instead of Cloudflare's: its sign-in check challenges Cloudflare's
  // addresses, and a session that moves between addresses gets signed out. The relay the lobby
  // knows (/api/exit), or with ?exit=local the one on this computer.
  const LOCAL = params.get("exit") === "local";
  const place = params.get("placeId");
  const START = place && /^\d{1,20}$/.test(place)
    ? `https://play.roblox.com/games/start?placeId=${place}`
    : "https://www.roblox.com/home";

  // The web player draws with WebGPU when it can, or with WebGL 2 when its address says
  // renderer=webgl. Its WebGPU needs BC or ETC2 texture compression; without that (or without
  // WebGPU at all, as on most Chromebooks) it's WebGL 2. ?renderer=webgl|webgpu here picks one.
  let renderer = "webgpu";
  let drawnBy = ""; // for the bar: the renderer, the graphics chip, and why not WebGPU
  async function pickRenderer() {
    const asked = params.get("renderer");
    const adapter = navigator.gpu && await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }).catch(() => null);
    const compressed = !!adapter && (adapter.features.has("texture-compression-bc") || adapter.features.has("texture-compression-etc2"));
    const gl = document.createElement("canvas").getContext("webgl2");
    const picked = asked === "webgl" || asked === "webgpu" ? asked : compressed ? "webgpu" : gl ? "webgl" : null;
    const info = adapter?.info;
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    const chip = (info && (info.description || [info.vendor, info.architecture].filter(Boolean).join(" "))) || (debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) || "unknown GPU";
    const why = picked !== "webgl" ? "" : asked ? " (asked)" : !navigator.gpu ? " (no WebGPU here)" : !adapter ? " (WebGPU off)" : " (WebGPU without BC/ETC2)";
    drawnBy = `${picked === "webgpu" ? "WebGPU" : "WebGL"}${why} · ${chip}`;
    return picked;
  }
  // A web player address, set to this browser's renderer.
  function withRenderer(href) {
    const u = new URL(href);
    if (renderer === "webgl") u.searchParams.set("renderer", "webgl");
    return u.href;
  }

  function status(text, state = "") {
    // (the page's own line, and the one in the game stage's top bar)
    for (const id of ["runtime-status", "roblox-bar-status"]) {
      const el = $(id);
      if (!el) continue;
      el.textContent = text;
      if (state) el.dataset.state = state; else delete el.dataset.state;
    }
  }
  // (a failure on a normal visit: the game "starts and stops", so the launcher shows why and brings the player back)
  const fail = (text) => {
    status(text, "locked");
    play.disabled = false;
    if (!document.documentElement.classList.contains("gp-direct")) return;
    document.body.dataset.gameActive = "true";
    setTimeout(() => delete document.body.dataset.gameActive, 80);
  };

  async function worker() {
    const reg = await navigator.serviceWorker.register(OWN + "sw.js", { scope: OWN, updateViaCache: "none" });
    // An active worker serves the page; an update waits until the old one has finished its requests.
    const w = reg.active || reg.installing || reg.waiting;
    if (w && w.state !== "activated") {
      await new Promise((resolve) => {
        const check = () => { if (w.state === "activated" || w.state === "redundant") resolve(); };
        w.addEventListener("statechange", check);
        check();
      });
    }
    return reg;
  }

  // On the lobby: tell the site the player is in Roblox (its worker forwards it), so friends see "Playing Roblox"
  // and it counts as played. The site's own heartbeat can't run here: nobody is signed in on this address.
  function startBeats(pass) {
    if (!pass) return;
    const send = (stop) => fetch("/api/beat", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ pass, stop }), keepalive: true }).catch(() => {});
    send(false);
    setInterval(() => { if (document.body.dataset.gameActive === "true") send(false); }, 30_000);
    addEventListener("pagehide", () => send(true));
  }

  async function start() {
    play.disabled = true;
    status("Starting Roblox…");
    let pass = null;
    if (!window.robloxLobby) {
      // On the site: go to the Roblox lobby, its own address, if the site has one.
      const lobby = await fetch("/api/roblox_pass", { method: "POST", headers: { "content-type": "application/json", "x-launcher": "1" }, body: "{}", credentials: "same-origin" })
        .then((r) => r.json()).catch(() => null);
      if (lobby?.error) return fail(lobby.error);
      if (lobby?.url) return location.replace(`${lobby.url}${location.search}#${lobby.hash}&play`);
    } else {
      // On the lobby (roblox-lobby/): the pass the site sent (pass.js kept it).
      try { pass = localStorage.getItem("roblox-pass"); } catch {}
      if (!pass || Number(pass.split(".")[1]) < Date.now()) return fail("Open Roblox from the Launcher's Library to play here.");
    }
    if (!("serviceWorker" in navigator)) return fail("This browser can't run Roblox here. Use Chrome or Edge, and not a private window.");
    const picked = await pickRenderer();
    if (!picked) return fail("Roblox needs WebGPU or WebGL 2, and this browser offers neither. Turn on hardware acceleration, or use an up-to-date Chrome or Edge.");
    renderer = picked;
    const gpu = $("roblox-gpu");
    if (gpu) gpu.textContent = gpu.title = drawnBy;
    let reg;
    try { reg = await worker(); } catch { return fail("Couldn't start the page's worker. Reload and try again."); }
    if (!crossOriginIsolated) {
      // First visit: the worker wasn't serving this page yet. Once more, through it.
      // (cleared, so "Reload and try again" gets a fresh reload rather than this same error)
      if (sessionStorage.getItem(RELOADED)) return sessionStorage.removeItem(RELOADED), fail("This page couldn't be isolated, so Roblox can't run. Reload and try again.");
      sessionStorage.setItem(RELOADED, "1");
      location.reload();
      return;
    }
    sessionStorage.removeItem(RELOADED);
    let home = LOCAL ? "ws://127.0.0.1:4500/" : null;
    // (through the lobby's /api/home: the browser never reaches the relay's own address, which
    // school filters may block; the lobby connects to it from Cloudflare)
    if (!home && window.robloxLobby && (await fetch("/api/exit").then((r) => r.json()).catch(() => null))?.url) {
      home = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/home`;
    }
    // (a relay that doesn't answer, say its computer went off, is skipped: Cloudflare's tunnel it is)
    if (home && !LOCAL && !(await answers(`${home}?pass=${encodeURIComponent(pass || "")}`))) home = null;
    try {
      const link = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${TUNNEL}${pass ? `?pass=${encodeURIComponent(pass)}` : ""}`;
      const tunnel = spread(Array.from({ length: TUNNELS }, () => new EpoxyTransport.default({ wisp: link })));
      const transport = home ? signInSplit(new EpoxyTransport.default({ wisp: `${home}?pass=${encodeURIComponent(pass || "")}` }), tunnel) : tunnel;
      const controller = new $scramjetController.Controller({
        serviceworker: reg.active,
        transport,
        config: {
          prefix: PREFIX,
          scramjetPath: OWN + "vendor/core.js",
          injectPath: OWN + "vendor/page.js",
          wasmPath: OWN + "vendor/core.wasm",
          codec,
        },
        // The web player's own code (its page and its engine's JavaScript: every graphics call goes
        // through it) runs without Scramjet wrapping every obj[key], about a third slower in a tight
        // loop. Its addresses (location etc.) are read by name, which is still rewritten. Roblox's
        // site keeps it. (Sourcemaps stay on everywhere: off for one site, scripts rewritten for
        // another still call their function there, and they only cost once per script.)
        scramjetConfig: {
          siteFlags: { "^https://(play\\.roblox\\.com|setup\\.rbxcdn\\.com)/": { disableComputedWrap: true } },
        },
      });
      await controller.wait();
      const el = $("roblox-frame");
      el.addEventListener("load", () => postMessage("launcher:ready", location.origin), { once: true });
      const frame = controller.createFrame(el);
      frame.go(place ? withRenderer(START) : START);
      document.body.dataset.gameActive = "true";
      status("");
      watchGamePages(el, frame);
      startBeats(pass);
    } catch (e) {
      console.error("[roblox]", e);
      fail("Roblox didn't start. Reload and try again.");
    }
  }

  // Several tunnels, each its own request on Cloudflare with its own 6 connections at a time
  // (server/wisp.js), with requests taken in turn: a game's hundreds of files load 24 at a time,
  // not 6.
  const TUNNELS = 4;
  function spread(all) {
    let next = 0;
    const pick = () => all[next++ % all.length];
    return {
      get ready() { return all.every((t) => t.ready); },
      // (one after the other: they share one Wasm module, and loading it twice at once breaks it)
      async init() { for (const t of all) if (!t.ready) await t.init(); },
      meta() {},
      request: (...args) => pick().request(...args),
      connect: (...args) => pick().connect(...args),
    };
  }

  // Through the home relay: only what carries the Roblox session or the bot checks goes home (its
  // pages and APIs, and the bot checks); its file CDN (scripts, styles, images: most of the bytes)
  // stays on the lobby's tunnel, so the home connection carries little.
  const VIA_HOME = /(^|\.)(roblox\.com|arkoselabs\.com|funcaptcha\.com|px-cloud\.net|px-cdn\.net|px-client\.net|pxchk\.net|perimeterx\.net)$/;
  function signInSplit(home, tunnel) {
    const pick = (url) => (VIA_HOME.test(url.hostname) ? home : tunnel);
    return {
      get ready() { return home.ready && tunnel.ready; },
      // (one after the other: both share one Wasm module, and loading it twice at once breaks it)
      async init() { if (!home.ready) await home.init(); if (!tunnel.ready) await tunnel.init(); },
      meta() {},
      request: (remote, ...rest) => pick(remote).request(remote, ...rest),
      connect: (url, ...rest) => pick(url).connect(url, ...rest),
    };
  }

  // Whether a Wisp server answers there (its first message) within 5 seconds.
  const answers = (url) => new Promise((resolve) => {
    let ws;
    const done = (ok) => { clearTimeout(timer); try { ws.close(); } catch {} resolve(ok); };
    const timer = setTimeout(() => done(false), 5000);
    try { ws = new WebSocket(url); } catch { return done(false); }
    ws.onmessage = () => done(true);
    ws.onerror = ws.onclose = () => done(false);
  });

  // The signed-in Roblox user's id, from the page in the frame, or Roblox's API through it.
  // (the last one seen, when the frame holds something else: an error page, say)
  let lastUserId = null;
  async function robloxUserId(el) {
    try {
      const id = el.contentDocument.querySelector('meta[name="user-data"]')?.dataset.userid;
      if (id) return (lastUserId = id);
      const r = await el.contentWindow.fetch("https://users.roblox.com/v1/users/authenticated", { credentials: "include" });
      if (r.ok) return (lastUserId = String((await r.json()).id));
    } catch {}
    return lastUserId;
  }

  // Roblox's site adds wasmJoinId to its own "Play in browser" button for the experiences it
  // offers it on; with it, the web player joins the others too. Its form, from
  // gist.github.com/a55uka/01c1ed93f5f9848cf6b762173842779f: "3f" + sha256("wasm-hash-v1:" + userId), 16 hex.
  async function wasmJoinId(userId) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`wasm-hash-v1:${userId}`));
    return "3f" + Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  }

  // Roblox's site launches its app by loading a roblox-player: link in a hidden frame
  // (Roblox.ProtocolHandlerClientInterface.setLocationHref). Its join request rides inside, as
  // placelauncherurl: what to join. (The rest carries a sign-in ticket for the app: dropped.)
  function launchRequest(link) {
    const part = String(link).split("+").find((p) => p.startsWith("placelauncherurl:"));
    if (!part) return null;
    try {
      const q = new URL(decodeURIComponent(part.slice("placelauncherurl:".length))).searchParams;
      return Object.fromEntries(["request", "placeId", "gameId", "accessCode", "linkCode", "userId", "launchData", "eventId"].map((k) => [k, q.get(k)]));
    } catch { return null; }
  }

  // A POST to Roblox's API through the frame (signed in there). The first answer is a 403 with the CSRF token to send.
  async function robloxPost(w, url, body) {
    const ask = (token) => w.fetch(url, {
      method: "POST", credentials: "include",
      headers: { "content-type": "application/json", ...(token ? { "x-csrf-token": token } : {}) },
      body: JSON.stringify(body),
    });
    let r = await ask();
    if (r.status === 403 && r.headers.get("x-csrf-token")) r = await ask(r.headers.get("x-csrf-token"));
    return r.ok ? r.json() : null;
  }

  // Where a followed player is.
  const presenceOf = async (w, userId) => (await robloxPost(w, "https://presence.roblox.com/v1/presence/users", { userIds: [Number(userId)] }))?.userPresences?.[0];

  // In the frame's window: the launch frame never gets its roblox-player: link; the join goes to onLaunch.
  function hookLaunches(w, onLaunch) {
    if (!w || w.__launcherHooked) return;
    w.__launcherHooked = true;
    const launch = (v) => /^roblox-player:/i.test(String(v)) && (onLaunch(launchRequest(v)), true);
    const setAttribute = w.Element.prototype.setAttribute;
    w.Element.prototype.setAttribute = function (name, value) {
      if (this instanceof w.HTMLIFrameElement && String(name).toLowerCase() === "src" && launch(value)) return;
      return setAttribute.call(this, name, value);
    };
    const src = Object.getOwnPropertyDescriptor(w.HTMLIFrameElement.prototype, "src");
    Object.defineProperty(w.HTMLIFrameElement.prototype, "src", { ...src, set(v) { if (!launch(v)) src.set.call(this, v); } });
  }

  // Joins happen in Roblox's web player: the site's own Play and Join buttons (caught above),
  // or "Play here" on an experience's page. Leaving a game comes back to that experience's page.
  // The web player sizes its game canvas by the screen's pixel density, read when the game starts
  // (seconds after the page loads, so this is in time). On a sharp screen (a Chromebook's is often
  // 1.5 to 2) that's up to 4 times the pixels to draw; a weak GPU runs far smoother at 1, a little
  // softer. Low res (the bar's switch, remembered) goes to 0.6: about a third of the pixels.
  const LOW_RES = "roblox:low-res";
  const lowRes = () => localStorage.getItem(LOW_RES) === "1";
  function normalPixels(w) {
    if (!w || w.__normalPixels) return;
    w.__normalPixels = true;
    const target = lowRes() ? 0.6 : 1;
    if (w.devicePixelRatio > target) Object.defineProperty(w, "devicePixelRatio", { get: () => target, configurable: true });
  }

  function watchGamePages(el, frame) {
    const here = $("roblox-here");
    let placeId = null;
    let query = null; // the experience page's own query: a server or private server to join
    let tried = null; // {placeId, at, from, left}: a join sent (from that page); Roblox sends experiences its web player doesn't run back to their page
    let inGame = null; // the placeId of the web player's game, to come back to
    let appLink = null; // the Roblox app link last turned into a join
    let shownProblem = false; // the note about the web player's false "encountered a problem" is up

    async function join(p) {
      const userId = await robloxUserId(el);
      if (!userId) return status("Sign in to Roblox first.", "locked");
      const url = new URL("https://play.roblox.com/games/start");
      for (const k of ["placeId", "gameInstanceId", "privateServerLinkCode", "accessCode", "launchData", "eventId"]) if (p[k]) url.searchParams.set(k, p[k]);
      url.searchParams.set("joinAttemptId", crypto.randomUUID());
      url.searchParams.set("wasmJoinId", await wasmJoinId(userId));
      let from = "";
      try { from = realUrl(el.contentWindow.location.pathname); } catch {}
      tried = { placeId: p.placeId, at: Date.now(), from };
      status("");
      frame.go(withRenderer(url.href));
    }

    async function onLaunch(r) {
      if (!r) return status("Couldn't read that join. Use Play here on the experience's page.", "locked");
      let p = { placeId: r.placeId, launchData: r.launchData, eventId: r.eventId };
      if (r.request === "RequestGameJob") p.gameInstanceId = r.gameId;
      else if (r.request === "RequestPrivateGame") {
        // From a share link: its linkCode. From the server list's Join: the server's accessCode,
        // which the web player takes as well.
        if (r.linkCode) p.privateServerLinkCode = r.linkCode;
        else if (r.accessCode) p.accessCode = r.accessCode;
        else return status("Couldn't read that private server. Try its link in the bar above.", "locked");
      } else if (r.request === "RequestFollowUser") {
        const at = await presenceOf(el.contentWindow, r.userId).catch(() => null);
        if (!at?.placeId) return status("Couldn't see which game they're in.", "locked");
        p = { placeId: String(at.placeId), gameInstanceId: at.gameId };
      }
      if (!/^\d{1,20}$/.test(p.placeId || "")) return status("Couldn't read that join. Use Play here on the experience's page.", "locked");
      join(p);
    }

    // The link bar: a Roblox link to join (a private server's share link, or an experience's
    // page, with or without privateServerLinkCode); any other Roblox page just opens.
    const bar = $("roblox-link");
    bar.hidden = false;
    bar.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = bar.elements.link;
      let u;
      try { u = new URL(/^https?:/i.test(input.value.trim()) ? input.value.trim() : `https://${input.value.trim()}`); } catch {}
      if (!u || !/(^|\.)roblox\.com$/i.test(u.hostname)) return status("That isn't a Roblox link.", "locked");
      input.blur();
      status("");
      const code = u.searchParams.get("code");
      if (u.pathname.replace(/\/$/, "") === "/share" && code) {
        // Share links (roblox.com/share?code=…&type=Server): Roblox says what they point to.
        const type = u.searchParams.get("type") || "Server";
        const r = await robloxPost(el.contentWindow, "https://apis.roblox.com/sharelinks/v1/resolve-link", { linkId: code, linkType: type }).catch(() => null);
        if (type === "Server") {
          // (answered as {status: "Valid" | "Expired" | …, placeId, linkCode, …})
          const ps = r?.privateServerInviteData || r;
          if (ps?.status === "Valid" && ps.placeId && ps.linkCode) return join({ placeId: String(ps.placeId), privateServerLinkCode: ps.linkCode });
          return status(r ? "That private server link isn't valid any more." : "Couldn't check that link. Are you signed in to Roblox?", "locked");
        }
        return frame.go(u.href); // another kind of share link: Roblox's page handles it
      }
      const m = u.pathname.match(/^\/(?:[a-z]{2}\/)?games\/(\d{1,20})(?:\/|$)/);
      if (m) return join({ placeId: m[1], ...Object.fromEntries(["gameInstanceId", "privateServerLinkCode", "launchData", "eventId"].map((k) => [k, u.searchParams.get(k)])) });
      frame.go(u.href);
    });

    // Low res: remembered, and a game already running starts again with it (its canvas is sized at the start).
    const low = $("roblox-lowres");
    const showLow = () => low?.setAttribute("aria-pressed", String(lowRes()));
    showLow();
    low?.addEventListener("click", () => {
      if (lowRes()) localStorage.removeItem(LOW_RES); else localStorage.setItem(LOW_RES, "1");
      showLow();
      try { if (/^https:\/\/play\.roblox\.com\//.test(realUrl(el.contentWindow.location.pathname))) el.contentWindow.location.reload(); } catch {}
    });

    here.addEventListener("click", () => {
      if (placeId) join({ placeId, ...Object.fromEntries(["gameInstanceId", "privateServerLinkCode", "launchData", "eventId"].map((k) => [k, query?.get(k)])) });
    });
    setInterval(() => {
      let w = null, href = "";
      try { w = el.contentWindow; href = w.location.href; } catch {}
      hookLaunches(w, onLaunch);
      // Leaving the game (or its error screen's Leave): the web player closes its tab, or in a frame goes to about:blank.
      let real = "";
      try { real = realUrl(w.location.pathname); } catch {}
      if (/^https:\/\/play\.roblox\.com\//.test(real)) normalPixels(w);
      if (href === "about:blank" || real === "about:blank") {
        if (inGame) frame.go(`https://www.roblox.com/games/${inGame}`);
        inGame = null;
        return;
      }
      // Roblox's app link (ro.blox.com, where its Play button goes on devices that can run its app,
      // like Chromebooks): the tunnel doesn't reach it, so the join it carries (af_dp, a roblox://
      // link) goes to the web player instead.
      if (real && real !== appLink) {
        let u = null;
        try { u = new URL(real); } catch {}
        if (u && /(^|\.)ro\.blox\.com$/i.test(u.hostname)) {
          appLink = real;
          // (roblox://experiences/start?placeId=…, roblox://placeId=…&…: read the keys wherever they are,
          // in the whole link, its own encoding undone)
          let all = real;
          for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(all); i++) try { all = decodeURIComponent(all); } catch { break; }
          const read = (k) => all.match(new RegExp(`[?&/]${k}=([^&#]*)`, "i"))?.[1] || null;
          const p = Object.fromEntries(["placeId", "gameInstanceId", "privateServerLinkCode", "accessCode", "launchData", "eventId"].map((k) => [k, read(k)]));
          if (/^\d{1,20}$/.test(p.placeId || "")) join(p);
          else status("Roblox tried to open its app. Use Play here on the experience's page.", "locked");
          return;
        }
      }
      // An experience's page: /games/<placeId>/..., or /games/start?placeId=<n> (where the web
      // player sends experiences it doesn't run).
      let id = null;
      query = null;
      try {
        const u = new URL(real);
        query = u.searchParams;
        if (u.hostname === "play.roblox.com" && u.pathname === "/games/start") {
          // Reached some other way (a Roblox page's own link): restart it with the renderer set.
          if (withRenderer(u.href) !== u.href) return frame.go(withRenderer(u.href));
          inGame = u.searchParams.get("placeId");
        }
        const m = u.hostname === "www.roblox.com" && u.pathname.match(/^\/(?:[a-z]{2}\/)?games\/(\d{1,20}|start)(?:\/|$)/);
        id = !m ? null : m[1] === "start" ? u.searchParams.get("placeId") : m[1];
      } catch {}
      try { const uid = w.document.querySelector('meta[name="user-data"]')?.dataset.userid; if (uid) lastUserId = uid; } catch {}
      placeId = id && /^\d{1,20}$/.test(id) ? id : null;
      // The bar shows where the frame is, unless the player is typing in it.
      if (real && document.activeElement !== bar.elements.link) bar.elements.link.value = real;
      if (placeId) inGame = null;
      here.hidden = !placeId;
      // The web player sometimes shows "Roblox encountered a problem. Check the console and reload."
      // while it's still loading here, then carries on: say so, rather than have players leave.
      let problem = false;
      try { problem = /^https:\/\/play\.roblox\.com\//.test(real) && w.document.body.innerText.includes("Roblox encountered a problem"); } catch {}
      if (problem !== shownProblem) {
        shownProblem = problem;
        status(problem ? "Roblox's \"encountered a problem\" is a false alarm here: don't reload, wait and it keeps loading." : "");
      }
      // Sent back by the web player (its redirect adds wasmRedirect=1), not just still on the page.
      // (only once the frame has left the page the join was sent from: it's still there until the join loads)
      if (tried && real !== tried.from) tried.left = true;
      if (tried?.left && query?.get("wasmRedirect") === "1" && placeId === tried.placeId && Date.now() - tried.at < 30_000) {
        status("Roblox doesn't run this experience in its web player yet. Try another one.", "locked");
        tried = null;
      } else if (tried && Date.now() - tried.at >= 30_000) tried = null;
    }, 500);
  }

  // Quit: leave the game; the game stopping is what sends the player back to the launcher (launcher/loading.js).
  $("roblox-quit")?.addEventListener("click", () => {
    delete document.body.dataset.gameActive;
    setTimeout(() => location.replace("/#/library/roblox"), 600);
  });
  play.addEventListener("click", start);
  // A new sw.js takes over open pages (skipWaiting, clients.claim) without knowing this one's
  // frames, so their requests would miss it: reload, and carry on by itself if Roblox was running.
  if (navigator.serviceWorker?.controller) navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (document.body.dataset.gameActive === "true") sessionStorage.setItem(RELOADED, "1");
    location.reload();
  }, { once: true });
  // Back from the first-visit reload: carry on by itself. On the lobby, arriving from the
  // site's PLAY (#play) too: its loading screen only starts pages under /games/.
  // (with no loading screen on the page, it always starts by itself: on the site that's the trip to the lobby)
  const sent = window.robloxLobby && location.hash === "#play";
  if (sent) history.replaceState(null, "", location.pathname + location.search);
  start();
})();
