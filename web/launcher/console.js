// Console layouts for the library home (Settings > Appearance > Layout):
//   "row"   a console-style home: the game you're on fills the screen, one row of
//           square tiles slides along the top, and the game's name, PLAY and a few
//           cards sit under it.
//   "tiles" a console dashboard: a big "jump back in" tile and smaller ones beside
//           it, round buttons along the top, rows of tiles further down.
// Both share the all-games grid (#/library/all) and controller support: the D-pad
// or left stick moves between things, A opens, B goes back, Y opens the games
// grid, the middle button goes home. The art, icons and font are the launcher's own.
//
// launcher.js calls LauncherConsole(L) once with the helpers it needs and gets
// back { on, home, grid, shell }.
globalThis.LauncherConsole = (L) => {
  const { h, S, core } = L;
  const SEL_KEY = "lx-console-sel";
  const layout = () => core.pref("layout");
  const on = () => layout() === "row" || layout() === "tiles";
  let selKey = (() => { try { return localStorage.getItem(SEL_KEY) || ""; } catch { return ""; } })();
  const remember = (k) => { selKey = k; try { localStorage.setItem(SEL_KEY, k); } catch {} };
  // The row home opens on its Home tile each time the launcher is opened (as a console does
  // when it's switched on), not straight on a game; coming back from a game in the same
  // tab, that game is still picked.
  const HOME_KEY = "__home";
  try { if (!sessionStorage.getItem("lx-cx-sess")) { sessionStorage.setItem("lx-cx-sess", "1"); selKey = HOME_KEY; } } catch {}

  // ---- the opening animation: when the home is opened (not on the repaints that follow) ----
  // The first time in a browser session it's a short boot (the Launcher mark, then
  // everything flies in); after that the page just comes in.
  let freshNext = true;
  addEventListener("hashchange", () => { freshNext = true; });
  const BOOT_KEY = "lx-cx-booted";
  let introAt = 0, introBoot = false;
  function intro(root) {
    const now = performance.now();
    if (!freshNext) {
      // A home rebuilt while its opening still plays (data arriving just after load) carries the
      // opening on from where it was, so it plays once (the user, 2026-11-30: it played twice).
      if (now < introUntil) {
        root.classList.add("cx-intro", ...(introBoot ? ["cx-boot"] : []));
        if (introBoot) root.append(h("div.cx-bootmark", { "aria-hidden": "true" }, S.logo(84), h("span", { text: "LAUNCHER" })));
        requestAnimationFrame(() => { const t = performance.now() - introAt; for (const a of root.getAnimations?.({ subtree: true }) || []) if (/cx-intro|cx-swap-in|cx-rise|cx-boot/.test(a.animationName || "")) a.currentTime = t; });
        setTimeout(() => root.classList.remove("cx-intro", "cx-boot"), introUntil - now);
      }
      return;
    }
    freshNext = false;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    root.classList.add("cx-intro");
    let booted = true;
    try { booted = sessionStorage.getItem(BOOT_KEY) === "1"; sessionStorage.setItem(BOOT_KEY, "1"); } catch {}
    introBoot = !booted;
    if (!booted) {
      root.classList.add("cx-boot");
      root.append(h("div.cx-bootmark", { "aria-hidden": "true" }, S.logo(84), h("span", { text: "LAUNCHER" })));
    }
    const ms = booted ? 800 : 1500;
    introAt = now;
    introUntil = now + ms;
    setTimeout(() => root.classList.remove("cx-intro", "cx-boot"), ms);
  }
  // (while the opening plays, the launcher holds its repaints back so it isn't cut short: launcher.js quietRender)
  let introUntil = 0;
  let calmUntil = 0;
  const hold = (ms) => { calmUntil = Math.max(calmUntil, performance.now() + ms); };
  const busy = () => Math.max(0, introUntil - performance.now(), calmUntil - performance.now());
  // (a looping animation drawn again carries on where it was, rather than starting over)
  const phase = (el, loop) => { el.style.animationDelay = `-${((performance.now() / 1000) % loop).toFixed(2)}s`; return el; };
  const ambient = () => [phase(h("div.cx-aurora", { "aria-hidden": "true" }), 28), phase(h("div.cx-dust", { "aria-hidden": "true" }), 28)];

  // ---- the games, as entries: a game, or a group (FNAF Collection) shown as one ----
  function entries() {
    const played = new Map(L.playedOrder(L.playStats()).map(({ g, s }) => [g.id, s]));
    const rows = L.libEntries(core.boot.games.filter(g => !(globalThis.LauncherExternalApps || []).some(app => app.port && app.id === g.id)));
    const byRow = new Map(rows.map((row) => [row, entry(...row, played)]));
    const az = L.byTitle(rows).map((row) => byRow.get(row));
    // Recently played first (newest first), then the rest A to Z.
    const last = (e) => e.time?.last || 0;
    const seen = [...byRow.values()].filter((e) => last(e) > 0).sort((a, b) => last(b) - last(a));
    return { az, recent: [...seen, ...az.filter((e) => !last(e))] };
  }
  function entry(g, grp, played) {
    let time;
    if (!grp) time = played.get(g.id);
    else {
      const all = grp.members.map((id) => played.get(id)).filter(Boolean);
      if (all.length) time = { ms: all.reduce((n, s) => n + (s.ms || 0), 0), last: Math.max(...all.map((s) => s.last || 0)) };
    }
    const picked = grp ? L.pickedIn(grp) : g;
    return {
      key: grp ? grp.id : g.id, g, grp, picked, time,
      title: grp ? grp.title : g.name,
      art: L.groupArt(g, grp),
      page: grp ? L.groupHref(grp) : `#/library/${g.id}`,
    };
  }
  // What the big button does: the same words as the game page's.
  function action(e) {
    const g = e.picked;
    if (!g) return { label: "Choose game", icon: "chevronRight", href: e.page };
    if (!g.path) return { label: g.state === "soon" ? "Coming soon" : "No access", icon: "lock", off: true };
    if (g.fixing && !(core.boot.admin === "all" || core.boot.admin?.length)) return { label: "Being fixed", icon: "alert", off: true };
    // (installs run right here: launcher/installs.js; the button shows how far it's got)
    const j = L.jobOf?.(g.id);
    if (j) return { label: L.jobLine(j), icon: "download", href: e.page, kind: "busy", run: () => {} };
    if (L.installed.get(g.id) === false) return { label: L.resumable?.(g.id) ? "Resume" : "Install", icon: "download", href: e.page, kind: "install", run: () => L.startInstall(g) };
    if (L.updateNeeded(g)) return { label: "Update", icon: "download", href: e.page, kind: "update", run: () => L.startInstall(g) };
    return { label: g.state === "soon" ? "Play early" : "Play", icon: "play", href: g.path, launch: g.id };
  }
  // PLAY: the game's loading screen opens out from what was pressed and the game
  // starts by itself (loading.js on its page presses its PLAY), no stop on its page.
  function launch(e, from, ev) {
    const a = action(e);
    if (a.run && e.picked && L.startInstall) { ev?.preventDefault(); a.run(); return true; }
    if (!a.launch || !globalThis.LauncherLoading) return false;
    ev?.preventDefault();
    from?.classList.add("cx-pressed");
    if (L.playGame) L.playGame(e.picked, from, null);
    else globalThis.LauncherLoading.launch(a.launch, a.href, from);
    return true;
  }
  const pickIndex = (list) => Math.max(0, list.findIndex((e) => e.key === selKey));

  // ---- pictures ----
  // The full-screen background. The banners are wide strips (about 3 to 1): stretched
  // over a whole screen they were cropped to the middle and blown up soft, so the
  // banner now runs whole across the top and fades into a blurred, darkened copy
  // of itself that fills the rest. No banner: the app icon, blurred, the same way.
  // (Where the banner must still be cropped, on a tall screen, it keeps its subject.)
  const FOCUS = { fnaf3: "80% 50%", fnaf4he: "75% 50%", fnafsl: "80% 50%", fnaf2: "60% 50%", fnaf1: "45% 50%" };
  const FRAMED = new Set(["stickfight"]); // (a thin border drawn into the picture: zoomed past it)
  const drift = { key: null, at: 0 };
  // A game's pictures (banner, fill, logo) decoded ahead while the browser is idle, so landing on it
  // never waits on a decode.
  const idle = globalThis.requestIdleCallback ? (fn) => requestIdleCallback(fn, { timeout: 800 }) : (fn) => setTimeout(fn, 200);
  // (the games either side; a Chromebook skips the second one ahead, see warmPic)
  const near = (i) => (document.documentElement.classList.contains("lx-low") ? [i + 1, i - 1] : [i + 1, i - 1, i + 2]);
  const warmEntry = (e) => { if (!e || e.home || e.app || !e.art || !L.warmPic) return; const art = e.art.art; L.warmPic(L.heroSrc(art)); L.warmPic(L.ART_ICON[art]); L.warmPic(L.ART_LOGO[art]); };
  // ---- the Aurora theme's sky: drawn live, small (256 x 144) and scaled up smoothly ----
  // Three wavy curtains of light. Each column of a curtain is a ray: brightest at the curtain's
  // lower edge (green-white), fading up through green into violet; the rays flow sideways and the
  // curtains fold slowly. ~30 frames a second, only while Aurora is the theme and the page shows.
  const AW = 256, AH = 144;
  const RAMP = (() => {
    const stops = [[0, [200, 255, 225]], [0.08, [70, 255, 160]], [0.45, [40, 210, 140]], [0.72, [80, 110, 230]], [1, [170, 60, 190]]];
    return Array.from({ length: 64 }, (_, i) => {
      const k = i / 63, j = stops.findIndex((s) => s[0] >= k), [k1, c1] = stops[Math.max(0, j - 1)], [k2, c2] = stops[j];
      const f = k2 === k1 ? 0 : (k - k1) / (k2 - k1);
      return c1.map((v, n) => v + (c2[n] - v) * f);
    });
  })();
  const CURTAINS = [{ base: 0.72, a: 16, s: 1, len: 74, i: 1.3 }, { base: 0.52, a: 11, s: 1.3, len: 52, i: 0.8 }, { base: 0.36, a: 7, s: 0.7, len: 36, i: 0.45 }];
  const FRINGE = [235, 90, 170];
  // The Aurora sky, drawn by the graphics chip: smooth at any size (the 2D version below is the
  // fallback where WebGL isn't there). Three curtains whose lower edges wander with layered noise,
  // fine rays streaming up them, brightest just above the edge (green-white), fading through teal
  // into violet, a faint pink fringe under the edge and a soft glow around each. Drawn at about
  // 60% of the page's size (the picture is soft, so it scales up cleanly), ~30 frames a second,
  // only while Aurora is the theme and the page shows.
  const AURORA_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 R; uniform float T;
float h1(float n) { return fract(sin(n) * 43758.5453); }
float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
float fbm1(float x) { float v = 0.0, a = 0.5; for (int k = 0; k < 4; k++) { v += a * n1(x); x *= 2.03; a *= 0.5; } return v; }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
void main() {
  vec2 uv = gl_FragCoord.xy / R;
  float x = uv.x * R.x / R.y * 0.9, y = uv.y;
  vec3 col = vec3(0.0);
  vec3 green = vec3(0.22, 1.0, 0.58), teal = vec3(0.12, 0.78, 0.72), violet = vec3(0.5, 0.22, 0.95), pink = vec3(1.0, 0.32, 0.62);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float base = 0.3 + fi * 0.13, hgt = 0.27 - fi * 0.05, str = 1.0 - fi * 0.28;
    float e = base + 0.32 * (fbm1(x * 0.7 + T * 0.03 + fi * 7.3) - 0.5) + 0.035 * sin(x * 2.6 + T * 0.22 + fi * 2.0);
    float d = y - e;
    if (d < -0.12 || d > hgt * 3.5) continue;
    float I = smoothstep(0.3, 0.78, fbm1(x * 0.9 + T * 0.02 + fi * 11.0));
    float warp = fbm1(x * 1.6 - T * 0.045 + fi * 3.1) * 5.0;
    float r = n2(vec2(x * 36.0 + warp, y * 1.1 - T * 0.12 + fi * 5.0));
    r = 0.3 + 0.7 * r * r;
    r *= 0.72 + 0.28 * n2(vec2(x * 105.0 + warp * 2.0, y * 0.5 + fi * 9.0));
    float prof = d >= 0.0 ? exp(-d / hgt) : exp(d / 0.014) * 0.85;
    float k = clamp(d / (hgt * 1.7), 0.0, 1.0);
    vec3 c = mix(green, teal, smoothstep(0.0, 0.45, k));
    c = mix(c, violet, smoothstep(0.35, 1.0, k));
    c += vec3(0.55, 0.65, 0.55) * exp(-abs(d) / 0.013) * 0.55;
    c = mix(pink, c, smoothstep(-0.025, 0.0, d));
    col += c * prof * r * I * str;
    col += green * 0.05 * exp(-abs(d) / 0.11) * I * str;
  }
  col = 1.0 - exp(-col * 1.5);
  gl_FragColor = vec4(col, 1.0);
}`;
  // (a Chromebook or other small machine: launcher.js sets html.lx-low)
  const LOW = () => document.documentElement.classList.contains("lx-low");
  // The WebGL skies are kept and used again: each home backdrop built (every repaint of the home,
  // every return to it) used to make two new WebGL canvases and build their programs again, a
  // hitch on a Chromebook, and Chrome drops the oldest once there are too many. Two of each are
  // kept (one fading out while the next fades in); one is free when it isn't on the page and wasn't
  // handed out during this same task (render() puts what it builds on the page straight away).
  const glPool = { aurora: [], sky: [] };
  const pooled = (kind, make) => {
    const pool = glPool[kind];
    let cv = pool.find((c) => !c.isConnected && !c.cxClaim);
    if (!cv) {
      cv = make();
      if (!cv.cxGl || pool.length >= 2) return cv;
      cv.cxPooled = true;
      pool.push(cv);
    }
    cv.cxResume?.();
    cv.cxClaim = true;
    setTimeout(() => { cv.cxClaim = false; });
    return cv;
  };
  const auroraCanvas = () => pooled("aurora", makeAuroraCanvas);
  function makeAuroraCanvas() {
    const cv = h("canvas.cx-aurora-cv", { "aria-hidden": "true" });
    const gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
    if (!gl) return auroraCanvas2d();
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
    const vs = sh(gl.VERTEX_SHADER, "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }");
    const fs = sh(gl.FRAGMENT_SHADER, AURORA_FS);
    if (!vs || !fs) return auroraCanvas2d();
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return auroraCanvas2d();
    cv.cxGl = true;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uR = gl.getUniformLocation(prog, "R"), uT = gl.getUniformLocation(prog, "T");
    const draw = (t) => {
      // (about 60% of the shown size, never over 1100 wide: soft light scales up cleanly)
      const sc = Math.min(LOW() ? 0.45 : 0.6, (LOW() ? 800 : 1100) / Math.max(1, cv.clientWidth));
      const w = Math.max(64, Math.round(cv.clientWidth * sc)), hh = Math.max(36, Math.round(cv.clientHeight * sc));
      if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; gl.viewport(0, 0, w, hh); }
      gl.uniform2f(uR, w, hh); gl.uniform1f(uT, t % 2000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    loopAurora(cv, draw);
    return cv;
  }
  function loopAurora(cv, draw, themes = ["aurora"], gaps = {}) {
    const html = document.documentElement, calm = matchMedia("(prefers-reduced-motion: reduce)");
    let last = -1, drewStill = false, seen = false, was = "";
    const born = performance.now();
    const step = (now) => {
      if (cv.isConnected) seen = true;
      else if (cv.cxPooled) {
        // A detached canvas only needs another frame once the pool gives it out again.
        cv.cxResume = () => {
          cv.cxResume = null;
          requestAnimationFrame(step);
        };
        return;
      }
      else if (seen || now - born > 5000) return; // (taken off the page, or never put on it: stop)
      const k = html.dataset.theme;
      if (k !== was) { was = k; drewStill = false; }
      if (!themes.includes(k) || !cv.isConnected) { drewStill = false; setTimeout(() => requestAnimationFrame(step), 700); return; }
      const still = html.classList.contains("lx-still") || calm.matches;
      if (still) { if (!drewStill) { draw(40, k); drewStill = true; } setTimeout(() => requestAnimationFrame(step), 700); return; }
      drewStill = false;
      // (off the home page it keeps its last frame: see bgResting)
      if (bgResting()) { setTimeout(() => requestAnimationFrame(step), 400); return; }
      // (on the backdrop's beat, below: the sky is drawn on the same frames the rest of the backdrop
      // steps, so the screen is put together again once per beat, not once for each moving part)
      const slot = Math.floor(now / bgBeat(gaps[k] || 33));
      if (slot !== last) { last = slot; draw(now / 1000, k); }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  // ---- the backdrop's beat ----
  // Anything moving on the page makes the graphics chip put the whole screen together again,
  // every frame. The backdrops drift a few pixels a second (dust, the fastest, about 25), so
  // 30 steps a second looks the same as 60 and is half the work; a Chromebook (lx-low) steps 20
  // times a second. Every slow, looping backdrop animation is held and moved on this one beat
  // (the WebGL skies too), so all of them land on the same frames: between beats nothing changes
  // and the chip has nothing to do. Quick motion (page changes, the tiles, PLAY's shine) is untouched.
  const BEAT = () => (LOW() ? 50 : 1000 / 30);
  // (a canvas's own gap, rounded up to whole beats so it still lands on them)
  const bgBeat = (gap) => BEAT() * Math.max(1, Math.round(gap / BEAT()));
  const BG_PARTS = ".cx-bg, .cx-bg-layer, .cx-aurora, .cx-dust, .cx-pageback, .lx-auth";
  const bgHeld = new Map(); // animation -> its timeline time at 0
  // Every console page but the home has the backdrop under a dark shade, where its drift barely
  // shows but still costs a whole-screen redraw on every beat: on a Chromebook that took Social
  // from smooth to about 13 frames a second. Off the home it rests where it is (held, not reset)
  // and carries on from there when the home is back.
  const bgResting = () => { const c = document.documentElement.classList; return c.contains("lx-cx") && !c.contains("lx-cx-home"); };
  let beatSlot = -1, beatFrame = 0, restedAt = null;
  function scheduleBeat() {
    if (!beatFrame && bgHeld.size && !bgResting()) beatFrame = requestAnimationFrame(beat);
  }
  function holdBackground(animation) {
    if (bgHeld.has(animation) || !(animation instanceof CSSAnimation) || animation.currentTime == null) return;
    const timing = animation.effect?.getTiming();
    if (!timing || (timing.iterations !== Infinity && timing.duration < 10000)) return;
    if (animation.playState !== "running" || !animation.effect.target?.closest?.(BG_PARTS)) return;
    const now = document.timeline.currentTime;
    if (bgResting()) restedAt ??= now;
    bgHeld.set(animation, (restedAt ?? now) - animation.currentTime / (animation.playbackRate || 1));
    animation.pause();
    scheduleBeat();
  }
  function updateBackdrop() {
    for (const animation of bgHeld.keys()) {
      if (animation.playState === "idle" || !animation.effect?.target?.isConnected) bgHeld.delete(animation);
    }
    if (bgResting()) {
      restedAt ??= document.timeline.currentTime;
      return;
    }
    if (restedAt != null) {
      const away = document.timeline.currentTime - restedAt;
      for (const [animation, zero] of bgHeld) bgHeld.set(animation, zero + away);
      restedAt = null;
    }
    scheduleBeat();
  }
  // Discover animations when they start. Scanning the entire document on a
  // timer forced style calculations even on static settings and chat pages.
  document.addEventListener("animationstart", (event) => {
    if (!event.target.closest?.(BG_PARTS)) return;
    for (const animation of event.target.getAnimations()) holdBackground(animation);
  }, true);
  document.addEventListener("animationcancel", () => {
    if (bgHeld.size && bgResting()) updateBackdrop();
  }, true);
  new MutationObserver(updateBackdrop).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  function beat(now) {
    beatFrame = 0;
    if (bgResting()) return;
    const slot = Math.floor(now / BEAT());
    if (slot !== beatSlot) {
      beatSlot = slot;
      const t = document.timeline.currentTime;
      for (const [animation, zero] of bgHeld) {
        if (animation.playState === "idle" || !animation.effect?.target?.isConnected) bgHeld.delete(animation);
        else animation.currentTime = (t - zero) * (animation.playbackRate || 1);
      }
    }
    scheduleBeat();
  }
  for (const animation of document.getAnimations()) holdBackground(animation);
  // Starfield and Nebula skies, drawn by the graphics chip like Aurora (one canvas, a program per
  // theme, built the first time that theme shows). The canvas sits under the rest of the home
  // backdrop, so CSS pieces on top (Nebula's bright stars, Starfield's shooting star) still show.
  const SKY_NOISE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 R; uniform float T;
float h2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p) { float v = 0.0, a = 0.5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6); for (int k = 0; k < 4; k++) { v += a * n2(p); p = m * p; a *= 0.5; } return v; }
`;
  const SKY_FS = {
    // A slow-turning cloud: warped noise coloured violet / magenta / blue, bright cores, dark dust.
    nebula: SKY_NOISE + `
void main() {
  vec2 uv = gl_FragCoord.xy / R;
  vec2 p = (gl_FragCoord.xy - 0.5 * R) / R.y * 0.7;
  float t = T * 0.012;
  vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) - t));
  vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2) + t * 0.7), fbm(p + 3.0 * q + vec2(8.3, 2.8)));
  float f = fbm(p + 1.0 * r);
  vec3 c = mix(vec3(0.012, 0.006, 0.035), vec3(0.42, 0.1, 0.72), smoothstep(0.15, 0.65, f));
  c = mix(c, vec3(0.92, 0.28, 0.58), smoothstep(0.25, 0.75, length(q) * f) * 0.8);
  c = mix(c, vec3(0.18, 0.42, 1.0), smoothstep(0.2, 0.5, r.x * f) * 0.5);
  c += vec3(1.0, 0.78, 0.92) * pow(max(f - 0.6, 0.0) * 2.6, 3.0);
  float dust = smoothstep(0.48, 0.72, fbm(p * 1.9 + r * 2.0 - vec2(t * 0.5, 0.0)));
  c *= 1.0 - 0.1 * dust * smoothstep(0.3, 0.7, f);
  c *= 1.0 - 0.6 * dot(uv - 0.5, uv - 0.5) * 2.0;
  c = 1.0 - exp(-c * 3.2);
  gl_FragColor = vec4(c, 1.0);
}`,
    // The Milky Way across a deep sky: a soft band with dark dust lanes, three depths of stars
    // that twinkle and drift at their own speeds.
    starfield: SKY_NOISE + `
vec3 stars(vec2 px, float cell, float dens, float big) {
  vec2 g = px / cell, id = floor(g);
  float s = h2(id);
  if (s > dens) return vec3(0.0);
  vec2 o = vec2(h2(id + 3.1), h2(id + 7.7)) * 0.7 + 0.15;
  float d = length(fract(g) - o) * cell;
  float sz = (0.5 + h2(id + 11.0)) * big;
  float tw = 0.65 + 0.35 * sin(T * (0.8 + 2.5 * h2(id + 5.0)) + s * 60.0);
  vec3 col = mix(vec3(0.72, 0.8, 1.0), vec3(1.0, 0.88, 0.72), h2(id + 9.0));
  return col * tw * (smoothstep(sz + 0.9, sz * 0.2, d) + 0.35 * exp(-d / (sz * 2.6)));
}
void main() {
  vec2 uv = gl_FragCoord.xy / R;
  vec2 p = (gl_FragCoord.xy - 0.5 * R) / R.y;
  p.x += T * 0.003;
  float a = -0.5;
  vec2 b = mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
  float w = 0.2 + 0.07 * (fbm(vec2(b.x * 1.6, 3.0)) - 0.5);
  float band = exp(-b.y * b.y / (w * w));
  float core = exp(-b.y * b.y / (w * w * 0.18));
  float neb = fbm(b * 2.2 + vec2(0.0, 1.7));
  float dust = smoothstep(0.48, 0.74, fbm(b * vec2(4.0, 9.0) + vec2(3.1, 0.0))) * exp(-b.y * b.y / (w * w * 0.3));
  vec3 c = mix(vec3(0.004, 0.006, 0.02), vec3(0.03, 0.035, 0.085), 1.0 - uv.y);
  c += band * neb * mix(vec3(0.22, 0.27, 0.6), vec3(0.85, 0.68, 0.55), core) * 0.6;
  c *= 1.0 - 0.15 * dust;
  vec2 px = gl_FragCoord.xy;
  float d0 = 0.004 + 0.04 * band;
  c += stars(px + vec2(T * 1.2, 0.0), 5.0, d0, 0.45) * 0.55;
  c += stars(px + vec2(T * 2.4, 0.0) + 31.0, 17.0, 0.04 + 0.04 * band, 0.8);
  c += stars(px + vec2(T * 4.0, 0.0) + 77.0, 56.0, 0.12, 1.25);
  gl_FragColor = vec4(c, 1.0);
}`,
  };
  const SKY_SCALE = { nebula: 0.5, starfield: 0.9 }, SKY_GAP = { nebula: 50, starfield: 40 };
  const skyCanvas = () => pooled("sky", makeSkyCanvas);
  function makeSkyCanvas() {
    const cv = h("canvas.cx-sky-cv", { "aria-hidden": "true" });
    const gl = cv.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
    if (!gl) return cv; // (no WebGL: the CSS version underneath shows instead)
    cv.classList.add("gl");
    cv.cxGl = true;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
    const vs = sh(gl.VERTEX_SHADER, "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }");
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const progs = {};
    const prog = (k) => {
      if (k in progs) return progs[k];
      const fs = vs && sh(gl.FRAGMENT_SHADER, SKY_FS[k]);
      let pr = null;
      if (fs) { pr = gl.createProgram(); gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) pr = null; }
      if (pr) { const loc = gl.getAttribLocation(pr, "p"); pr.loc = loc; pr.uR = gl.getUniformLocation(pr, "R"); pr.uT = gl.getUniformLocation(pr, "T"); }
      return (progs[k] = pr);
    };
    const draw = (t, k) => {
      const pr = prog(k);
      cv.classList.toggle("off", !pr);
      if (!pr) return;
      const sc = Math.min(SKY_SCALE[k] * (LOW() ? 0.8 : 1), (LOW() ? 1100 : 1500) / Math.max(1, cv.clientWidth));
      const w = Math.max(64, Math.round(cv.clientWidth * sc)), hh = Math.max(36, Math.round(cv.clientHeight * sc));
      if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; gl.viewport(0, 0, w, hh); }
      gl.useProgram(pr);
      gl.enableVertexAttribArray(pr.loc); gl.vertexAttribPointer(pr.loc, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(pr.uR, w, hh); gl.uniform1f(pr.uT, t % 2000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    loopAurora(cv, draw, Object.keys(SKY_FS), SKY_GAP);
    return cv;
  }
  function auroraCanvas2d() {
    const cv = h("canvas.cx-aurora-cv", { width: AW, height: AH, "aria-hidden": "true" });
    const ctx = cv.getContext("2d");
    if (!ctx) return cv;
    const img = ctx.createImageData(AW, AH), N = AW * AH;
    const R = new Float32Array(N), G = new Float32Array(N), B = new Float32Array(N);
    const draw = (t) => {
      R.fill(0); G.fill(0); B.fill(0);
      CURTAINS.forEach((P, c) => {
        for (let x = 0; x < AW; x++) {
          const y0 = AH * P.base + P.a * Math.sin(x * 0.018 + t * 0.11 * P.s + c * 1.7) + P.a * 0.5 * Math.sin(x * 0.047 - t * 0.19 * P.s + c * 2.3) + 2.5 * Math.sin(x * 0.13 + t * 0.45);
          let I = (0.55 + 0.45 * Math.sin(x * 0.026 + t * 0.15 + c * 3.1)) * (0.5 + 0.5 * Math.sin(x * 0.071 - t * 0.23 + c));
          // (rays: three uneven waves mixed, so they bunch and thin out like real ones, never even bars)
          const ray = 0.6 + 0.4 * (0.45 * Math.sin(x * 0.61 + t * 0.9 + 2 * Math.sin(x * 0.05 + t * 0.3 + c)) + 0.3 * Math.sin(x * 1.73 - t * 0.7 + c * 4) + 0.25 * Math.sin(x * 0.23 + t * 0.4 + c * 2));
          I = Math.pow(I, 1.3) * ray * P.i; // (fades right out in places: curtains break up across the sky)
          const len = P.len * (0.65 + 0.35 * Math.sin(x * 0.04 + t * 0.27 + c * 5));
          const top = Math.max(0, Math.floor(y0 - len)), bot = Math.min(AH - 1, Math.ceil(y0 + 3));
          for (let y = top; y <= bot; y++) {
            const k = (y0 - y) / len;
            if (k >= 1) continue; // (past the ray's top: nothing, and no NaN from a negative power)
            // (above the edge: the ray fading up; just below it: a thin pink fringe fading out)
            const a = k < 0 ? I * 0.32 * Math.max(0, 1 + (y0 - y) / 4) : I * Math.pow(1 - k, 1.4) * Math.min(1, 0.55 + k * 9);
            if (a <= 0.003) continue;
            const col = k < 0 ? FRINGE : RAMP[Math.min(63, (k * 63) | 0)], n = y * AW + x;
            R[n] += col[0] * a; G[n] += col[1] * a; B[n] += col[2] * a;
          }
        }
      });
      const d = img.data;
      for (let n = 0, j = 0; n < N; n++, j += 4) {
        const m = Math.max(R[n], G[n], B[n]);
        if (m < 1) { d[j + 3] = 0; continue; }
        const sc = 255 / m;
        d[j] = R[n] * sc; d[j + 1] = G[n] * sc; d[j + 2] = B[n] * sc; d[j + 3] = Math.min(255, m);
      }
      ctx.putImageData(img, 0, 0);
    };
    loopAurora(cv, draw);
    return cv;
  }
  function backdrop(e, still) {
    if (e.home) {
      const layer = h("div.cx-bg-layer.cx-bg-home" + (still ? ".still" : ""), { "data-cx-art": HOME_KEY }, skyCanvas(), h("i.cx-wave.w1"), h("i.cx-wave.w2"), h("i.cx-wave.w3"), h("i.cx-orb.o1"), h("i.cx-orb.o2"), h("div.cx-sheen", null, h("i.cx-sheen-paint")), auroraCanvas());
      // (one clock for every piece, console.css: built again, it carries on rather than starting over)
      layer.style.setProperty("--cx-clock", `-${(performance.now() / 1000).toFixed(2)}s`);
      return layer;
    }
    const art = e.art.art;
    const src = L.heroSrc(art);
    const fillSrc = src || L.ART_ICON[art];
    const box = h("div.cx-bg-layer" + (still ? ".still" : ""), { "data-cx-art": JSON.stringify([e.key, art, src, fillSrc]) });
    box.style.background = L.ART_COLOUR[art] || "#10141c";
    if (fillSrc) box.append(L.artImg("img.cx-bg-fill", fillSrc, { "aria-hidden": "true" }, (el) => el.remove()));
    if (src) {
      const img = L.artImg("img.cx-bg-img", src, { fetchPriority: "high" }, (el) => el.remove());
      // The picture creeps slowly closer while it's up, as on the console. A repaint of the same
      // game carries on from where it had got to (started over, it would jump back out).
      // (the whole layer drifts, not the picture: the picture's fade-out mask is then drawn once,
      // not re-masked by the graphics chip every frame)
      if (drift.key !== e.key) { drift.key = e.key; drift.at = performance.now(); }
      const d = `-${((performance.now() - drift.at) / 1000).toFixed(2)}s`;
      box.style.animationDelay = still ? d : `0s, ${d}`;
      if (FOCUS[art]) img.style.objectPosition = FOCUS[art];
      if (FRAMED.has(art)) img.classList.add("framed");
      box.append(img);
    }
    return box;
  }
  // During a same-layout repaint, move the decorative nodes without restarting
  // their animations. Keep the fresh containers and handlers for the next selection.
  function replaceScene(current, next) {
    if (!next.moveBefore || !current.matches(".cx, .cx-pageback")) return false;
    if (![".cx-row", ".cx-dash", ".cx-grid.dash", ".cx-grid:not(.dash)", ".cx-pageback"].some((kind) => current.matches(kind) && next.matches(kind))) return false;
    const before = current.querySelector(":scope > .cx-bg");
    const after = next.querySelector(":scope > .cx-bg");
    const oldArt = before?.firstElementChild, newArt = after?.firstElementChild;
    const sameArt = oldArt && newArt && before.children.length === 1 &&
      oldArt.dataset.cxArt === newArt.dataset.cxArt && oldArt.children.length === newArt.children.length;
    const moves = [];
    for (const name of [".cx-aurora", ".cx-dust"]) {
      const old = current.querySelector(":scope > " + name);
      const fresh = next.querySelector(":scope > " + name);
      if (old && fresh) moves.push([old, fresh]);
    }
    if (sameArt) moves.push([oldArt, newArt]);
    if (!moves.length) return false;
    // Chrome can recreate a CSS animation after a move when styles are resolved
    // against the new parent. Save the phase so that never restarts the motion.
    const animations = moves.flatMap(([old]) => old.getAnimations({ subtree: true }))
      .filter((a) => a.animationName && a.currentTime !== null)
      .map((a) => ({ animation: a, target: a.effect.target, time: a.currentTime, paused: a.playState === "paused" }));
    current.before(next);
    for (const [old, fresh] of moves) {
      fresh.parentElement.moveBefore(old, fresh);
      fresh.remove();
    }
    current.remove();
    for (const { animation, target, time, paused } of animations) {
      const replacement = target.getAnimations().find((a) => a.animationName === animation.animationName);
      if (!replacement || replacement === animation) continue;
      if (paused) replacement.pause();
      replacement.currentTime = time;
    }
    return true;
  }
  // One crossfade at a time bounds the number of full-screen art and blur layers.
  // If focus moves mid-fade, keep only the latest destination.
  function backgroundSwap(root, bg, key) {
    let fading = false, pending = null;
    function show(e, timing) {
      if (!root.isConnected || !e) return;
      if (fading) { pending = e.key === key ? null : { e, timing }; return; }
      if (e.key === key) return;
      key = e.key;
      const layer = backdrop(e);
      fading = true;
      // (its pictures are decoded off the main thread before it goes in: decoded while being
      // drawn, a big banner held up the frame and the row's slide hitched)
      const pics = [...layer.querySelectorAll("img")].filter((img) => img.src && img.decode);
      const ready = pics.length ? Promise.race([Promise.all(pics.map((img) => img.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 160))]) : null;
      const go = () => {
        if (!root.isConnected) { fading = false; return; }
        if (key !== e.key) { fading = false; return; }
        bg.append(layer);
        tint(root, e);
        if (layer.animate) layer.animate([{ opacity: 0 }, { opacity: 1 }], timing).finished.then(done, done);
        else done();
      };
      const done = () => {
        while (layer.previousElementSibling) layer.previousElementSibling.remove();
        fading = false;
        const next = pending;
        pending = null;
        if (next) show(next.e, next.timing);
      };
      if (ready) ready.then(go); else go();
    }
    return show;
  }
  // A square tile picture: the app icon, else the cover, else the name on the colour.
  function square(e, cls = "") {
    const box = h("span.cx-sq" + cls);
    const art = e.art.art;
    box.style.background = L.ART_COLOUR[art] || "#2a3140";
    const name = () => h("span.cx-sq-name", { text: e.title });
    const icon = L.ART_ICON[art];
    if (icon) box.append(L.artImg("img.cx-sq-img", icon, {}, (img) => img.replaceWith(name())));
    else box.append(name());
    return box;
  }
  function logoOrName(e, cls) {
    const named = () => h("div." + cls + "-name", { text: e.title });
    const src = L.ART_LOGO[e.art.art];
    return src ? L.artImg("img." + cls + "-logo", src, { alt: e.title }, (img) => img.replaceWith(named())) : named();
  }

  // ---- the top bar, on every page while a console layout is on ----
  // Row: "Games" and "Social" as big words on the left, round buttons for the other
  // pages on the right. Tiles: the account picture first, round buttons after it, the
  // name and clock on the right. The site banner hangs under it (it used to sit
  // above the page, where the console's full-screen background covered it).
  function top(active, banner) {
    // (Storage, Streaming, Downloads and Backups are apps: beside Home on the row, the Apps shelf on tiles)
    const items = L.navItems().filter((it) => !APP_IDS.has(it.id));
    const isOn = (id) => active === id;
    const rounds = (skip) => items.filter((it) => !skip.includes(it.id)).map((it) =>
      onRound(isOn(it.id), it.icon, it.label, it.href, it.badge, { "aria-current": isOn(it.id) ? "page" : null,
        ...(it.ext ? { target: "_blank", rel: "noopener noreferrer" } : {}) }));
    const profile = `#/profile/${encodeURIComponent(me().name)}`;
    let bar;
    if (layout() === "tiles") {
      // (as on the Xbox: you, your name and your score at the left, the buttons in the middle, the clock at the right)
      const score = L.myScore?.();
      // (three columns, the middle one exactly centred on the page, so the buttons and the banner under them line up)
      bar = h("header.cx-top.cx-top-3", null,
        h("div.cx-top-l", null, meBtn(),
          h("a.cx-gamer", { href: profile, tabIndex: -1 }, h("span.cx-me-name", { text: me().displayName || me().name }),
            score != null ? h("span.cx-gamer-score", { title: `${score} points` }, h("i", null, S.icon("trophy", 10)), score.toLocaleString()) : null)),
        h("nav.cx-top-m", null, bumper("LB"),
          onRound(isOn("home"), "home", "Home", "#/library", 0, { }),
          onRound(isOn("all"), "search", "My games", "#/library/all", 0, { "data-cx-y": "1" }),
          onRound(isOn("social"), "chat", "Social", "#/social", 0, { }),
          onRound(isOn("profile"), "trophy", "Profile", profile, 0, { }),
          ...rounds(["library", "social"]), bumper("RB")),
        h("div.cx-top-r", null, clock()));
    } else {
      const games = isOn("home") || isOn("all") || isOn("library");
      bar = h("header.cx-top", null,
        h("nav.cx-tabs", null, bumper("LB"),
          h("a.cx-tab" + (games ? ".on" : ""), { href: "#/library", "aria-current": games ? "page" : null }, "Games"),
          h("a.cx-tab" + (isOn("social") ? ".on" : ""), { href: "#/social", "aria-current": isOn("social") ? "page" : null }, "Social"), bumper("RB")),
        h("span.cx-grow"),
        onRound(isOn("all"), "search", "Game library", "#/library/all", 0, { "data-cx-y": "1" }),
        ...rounds(["library", "social"]),
        meBtn(), clock());
    }
    return banner ? [bar, h("div.cx-banner-slot", null, banner)] : [bar];
  }
  // (LB / RB on the top bar: shown only while a controller is in use, html.lx-pad)
  const bumper = (name) => h("span.cx-bumper", { "aria-hidden": "true", text: name });
  // Behind every other page: the picked game's picture, dimmed well down so the page reads over it.
  function pageBack() {
    // (the home's own backdrop, not the last game picked)
    return h("div.cx-pageback", { "aria-hidden": "true" }, h("div.cx-bg", null, backdrop({ home: true }, true)), ...ambient(), h("div.cx-shade"));
  }

  // ---- a collection (FNAF, Angry Birds, Minecraft's two versions): which of its games ----
  // On the row home its games sit under its name as a row of choices (PLAY starts the one
  // picked). Pressing the collection's own tile, anywhere, opens a picker over the page.
  const gameArt = (g) => L.groupArt(g, null).art;
  const memberLabel = (grp, g) => grp.labels?.[g.id] || g.name;
  function choices(e, onPick) {
    const games = L.groupGames(e.grp);
    return h("div.cx-choices", { role: "radiogroup", "aria-label": `${e.title}: which game` }, ...games.map((g) => {
      const on = e.picked?.id === g.id;
      return h("button.cx-choice" + (on ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(on), onclick: () => onPick(g) },
        square({ title: g.name, art: { art: gameArt(g) } }, ".cx-choice-sq"), h("span.cx-choice-name", { text: memberLabel(e.grp, g) }), L.serverTag(e.grp, g));
    }));
  }
  function picker(e, from, after) {
    document.querySelector(".cx-picker")?.remove();
    const back = document.activeElement;
    const close = () => { pop.classList.add("out"); setTimeout(() => pop.remove(), 200); back?.focus?.({ preventScroll: true }); };
    const games = L.groupGames(e.grp);
    const cards = games.map((g, n) => {
      const one = { ...e, picked: g, art: { art: gameArt(g) }, title: g.name };
      const a = action(one);
      return h("button.cx-pick" + (e.picked?.id === g.id ? ".on" : ""), { type: "button", style: `--n: ${n}`, "aria-label": `${memberLabel(e.grp, g)}: ${a.label}`,
        onclick: (ev) => {
          L.setPick(e.grp, g.id);
          remember(e.key);
          if (a.launch) { pop.classList.add("out"); launch(one, ev.currentTarget.querySelector(".cx-sq"), ev); }
          else { close(); e.picked = L.pickedIn(e.grp); if (after) after(e); else { spotKey = e.key; location.hash = "#/library"; } }
        } },
        square(one, ".cx-pick-sq"), h("span.cx-pick-name", { text: memberLabel(e.grp, g) }), L.serverTag(e.grp, g),
        h("span.cx-pick-sub", { text: a.launch ? (one.picked.tag || "Play") : a.label }));
    });
    const pop = h("div.cx-picker", { role: "dialog", "aria-modal": "true", "aria-label": `${e.title}: choose a game`,
      onclick: (ev) => { if (ev.target === pop) close(); },
      onkeydown: (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); } } },
      h("div.cx-picker-box", null,
        h("div.cx-picker-head", null, h("h2", { text: e.title }), h("span.cx-count", { text: L.groupCount(e.grp) }), h("span.cx-grow"),
          h("a.cx-round", { href: e.page, "aria-label": "Collection page", title: "Collection page", onclick: () => pop.remove() }, S.icon("more", 20)),
          h("button.cx-round", { type: "button", "aria-label": "Close", title: "Close", onclick: close }, S.icon("x", 20))),
        h("div.cx-picker-row", null, ...cards)));
    pop.cxClose = close;
    document.body.append(pop);
    (cards.find((c) => c.classList.contains("on")) || cards[0])?.focus({ preventScroll: true });
    return true;
  }
  // What pressing a game's tile does: a single game starts; a collection asks which game.
  // (a game of it that isn't installed yet is picked where the collection is shown, with its INSTALL,
  // rather than opening that game's own page; `after` repaints that spot)
  const pressTile = (e, from, ev, after) => {
    if (e.grp) { ev?.preventDefault(); return picker(e, from, after); }
    return launch(e, from, ev);
  };

  // ---- the apps beside Home (as the consoles' Game library / Media tiles) ----
  const APP_IDS = new Set(["storage", "streaming", "downloads", "backups", "hosting"]);
  function apps() {
    const items = L.navItems();
    const find = (id) => items.find((x) => x.id === id);
    const st = find("streaming"), dl = find("downloads"), bk = find("backups");
    return [
      { id: "hosting", label: "Server Hosting", icon: "mcserver", href: "#/hosting", about: "Run your own Minecraft server for your friends or for everyone, and see the servers you can join." },
      { id: "storage", label: "Storage", icon: "drive", href: "#/settings/storage", about: "The games installed in this browser, how much room they take, and how much is left." },
      st ? { id: "streaming", label: "Streaming", icon: "screenShare", href: st.href, about: "Play a game running on another computer, streamed to this one." } : null,
      dl ? { id: "downloads", label: "Downloads", icon: "download", href: dl.href, ext: !!dl.ext, about: "The game files, ready to download. Opens in a new tab." } : null,
      bk ? { id: "backups", label: "Backups", icon: "folder", href: bk.href, ext: !!bk.ext, about: "The backup sites, for when this one is down. Opens in a new tab." } : null,
      ...(globalThis.LauncherExternalApps || []).flatMap(app => {
        if (!app.port) return [{ ...app, icon: "external", ext: true }];
        const game = core.boot.games.find(g => g.id === app.id);
        return game?.path ? [{ ...app, href: game.path, icon: "library" }] : [];
      }),
    ].filter(Boolean);
  }
  // Redraw one area; a control in it that had focus gets it back (by its place among the area's controls).
  function keepFocus(box, paint) {
    const ctl = "a, button, [tabindex]";
    const had = box.contains(document.activeElement) ? [...box.querySelectorAll(ctl)].indexOf(document.activeElement) : -1;
    paint();
    if (had >= 0) box.querySelectorAll(ctl)[had]?.focus({ preventScroll: true });
  }
  const extLink = (a) => (a.ext ? { target: "_blank", rel: "noopener noreferrer" } : {});
  const LIB_APP = { id: "library", label: "Game library", icon: "library", href: "#/library/all", about: "Every game on the site, with search and filters." };
  // An app picked (either home): its name, what it's for, and OPEN, where a game's name and PLAY go.
  function appInfo(a) {
    return [h("div.cx-title", null, h("div.cx-title-name", { text: a.label })),
      h("div.cx-meta.cx-app-about", null, h("span", { text: a.about || "" })),
      h("div.cx-actions", null, h("a.cx-play", { href: a.href, ...extLink(a) }, h("span.cx-play-shine"), S.icon(a.ext ? "external" : "chevronRight", 22), a.ext ? "Open in a new tab" : "Open"))];
  }
  const COLL_APP = { id: "collections", label: "Collections", icon: "trophy", href: "#/collections", about: "Top this week, and groups of games: party games, ones to play with friends, quick ones." };
  const rooms = () => L.openRooms();
  const lfgApp = () => {
    const n = rooms().length;
    return { id: "lfg", label: "Looking for Group", icon: "userPlus", href: "#/social/lfg", count: n,
      about: n ? `${n} room${n === 1 ? " is" : "s are"} looking for players right now. Join one, or list your own.` : "Find a room to join, or list your own when you need players." };
  };
  const appEntry = (a) => ({ key: `app:${a.id}`, app: a, title: a.label, art: { art: "" }, page: a.href });

  // ---- shared bits ----
  const clock = () => h("time.cx-clock", { text: timeText() });
  const timeText = () => new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  setInterval(() => {
    if (document.hidden || !on()) return;
    const clocks = document.querySelectorAll(".cx-clock");
    if (!clocks.length) return;
    const now = timeText();
    for (const el of clocks) if (el.textContent !== now) el.textContent = now;
  }, 15_000);
  const me = () => core.data?.me || core.boot.me;
  // The page's glow takes the picked game's colour.
  const tint = (root, e) => { if (e) root.style.setProperty("--cx-tint", L.ART_COLOUR[e.art.art] || "#2f6fd6"); };
  const roundBtn = (icon, label, href, badge, extra) => h("a.cx-round", { href, "aria-label": label, title: label, ...extra }, S.icon(icon, 20),
    badge ? h("span.cx-badge", { text: badge > 99 ? "99+" : String(badge) }) : null);
  const onRound = (on, ...args) => { const b = roundBtn(...args); if (on) { b.classList.add("on"); b.setAttribute("aria-current", "page"); } return b; };
  const meBtn = () => h("button.cx-me", { type: "button", "aria-label": "Account menu", "aria-haspopup": "menu",
    onclick: (ev) => { ev.stopPropagation(); L.userMenu(ev.currentTarget, false); } }, L.avatar(me(), 36, core.shownStatus()));
  const friendsHere = (e) => (core.data?.friends || []).filter((f) => f.status !== "offline" && f.game && (e.grp ? e.grp.members.includes(f.game) : f.game === e.g.id));
  // (a played-time line that keeps itself current: console.js's minute tick below, so the home isn't
  // rebuilt every minute just to move "5m ago" on)
  const agoLine = (sel, e) => { const el = h(sel, { text: playedLine(e), "data-cx-ago": "" }); el.cxAgo = () => playedLine(e); return el; };
  setInterval(() => { if (document.hidden || !on()) return; for (const el of document.querySelectorAll("[data-cx-ago]")) { const t = el.cxAgo?.(); if (t && t !== el.textContent) el.textContent = t; } }, 30_000);
  const playedLine = (e) => (e.time ? (e.time.ms > 0 ? `${L.hours(e.time.ms)} played · last played ${core.ago(e.time.last)}` : `Last played ${core.ago(e.time.last)}`) + (!e.grp && e.time.activity ? ` · last time: ${e.time.activity}` : "") : "Not played yet");


  // ---- a game's name, PLAY and cards: under the row home's row, and the tiles home's spotlight ----
  function gameInfo(e, { repaint, more }) {
    const a = action(e);
    const play = a.off ? h("span.cx-play.off", { "aria-disabled": "true" }, S.icon(a.icon, 22), a.label)
      : h("a.cx-play" + (a.kind ? "." + a.kind : ""), { href: a.href, "data-cx-start": "1", "data-lx-job": a.kind === "busy" ? e.picked.id : null, onclick: (ev) => (e.grp && !e.picked ? pressTile(e, ev.currentTarget, ev, repaint) : launch(e, ev.currentTarget, ev)) }, h("span.cx-play-shine"), S.icon(a.icon, 22), a.kind === "busy" ? h("span.lx-job-text", { text: a.label }) : a.label);
    // (the "..." opens the game's options right here, growing out of the button: settings and saves,
    // controls, load game file, achievements...; the game page is one of them, "Game info")
    const moreEl = more ? more(e) : h("button.cx-more", { type: "button", "aria-label": `${e.title}: manage game`, "aria-haspopup": "dialog", title: "Manage game", onclick: (ev) => { ev.preventDefault(); manage(e, ev.currentTarget); } }, S.icon("more", 22));
    // Settings & saves sits right before the "..." (out of its menu): once the game's build is in.
    const g = e.picked, v = g ? L.installed.get(g.id) : null;
    const setEl = g?.path && L.hasFile(g.id) && v != null && v !== false
      ? h("button.cx-more.cx-setbtn", { type: "button", "aria-label": `${e.title}: settings and saves`, title: "Settings & saves", onclick: (ev) => { ev.preventDefault(); L.optionsSheet(g, ev.currentTarget); } }, S.icon("settings", 22)) : null;
    const here = friendsHere(e);
    // (your time and last played are on the line under the name; achievements and friends playing
    // sit on that line too, the friends only when someone is. The leaderboard keeps its card.)
    const cards = e.picked && L.boardOf(e.picked.id) ? h("div.cx-cards", null, boardCard(e)) : null;
    const tag = e.picked?.tag || (e.grp ? L.groupCount(e.grp) : "");
    // A collection: its games as choices; PLAY starts the one picked (and says which).
    const pickRow = e.grp ? choices(e, (g) => { L.setPick(e.grp, g.id); e.picked = L.pickedIn(e.grp); repaint(); }) : null;
    // (not while installing: the job line ("Downloading 83%") is kept up to date by itself, and a name added
    // here flickered in and out each time the info was drawn again)
    if (e.grp && e.picked && !a.off && a.kind !== "busy") play.lastChild.textContent = `${a.label} ${memberLabel(e.grp, e.picked)}`;
    // A line on what the game is (the user, 2026-11-26: "very brief and basic", plain text like the
    // hype text, no box): the picked game's own line in a collection, else the game's tagline.
    const blurb = e.grp ? (e.picked ? e.grp.about?.[e.picked.id] || e.picked.tagline : "") : e.g?.tagline;
    const fixing = e.picked?.fixing ? `Being fixed. ${(e.picked.fixNote || "It will be back soon").replace(/[.!?]+$/, "")}.` : "";
    return [h("div.cx-title", null, logoOrName(e, "cx-title")),
      ...(fixing ? [h("p.cx-blurb", { role: "status", text: fixing })] : []),
      ...(blurb && !fixing ? [h("p.cx-blurb", { text: blurb })] : []),
      h("div.cx-meta", null, tag ? h("span.cx-chip", { text: tag.toUpperCase() }) : null, agoLine("span", e), achInline(e),
        // (not installed: how big the download is, or how far a stopped one got)
        a.kind === "install" && L.installNote?.(e.picked) ? h("span.cx-meta-dl", null, S.icon("download", 14), L.installNote(e.picked)) : null,
        here.length ? h("a.cx-meta-link.cx-meta-friends", { href: "#/social", title: here.map((f) => f.name).slice(0, 5).join(", ") },
          h("span.cx-meta-faces", null, ...here.slice(0, 3).map((f) => L.avatar(f, 20))), `${here.length} friend${here.length === 1 ? "" : "s"} playing`) : null),
      ...(pickRow ? [pickRow] : []),
      h("div.cx-actions", null, play,
        L.extraOf(e.picked) ? h("button.cx-modsbtn" + (e.picked.id === "guitarhero" ? ".fretbtn" : ""), { type: "button", onclick: (ev) => L.openMods(ev.currentTarget, e.picked.id) }, S.icon(L.extraOf(e.picked).icon, 22), h("span", { text: L.extraOf(e.picked).label })) : null,
        setEl, moreEl), ...(cards ? [cards] : [])];
  }

  // The game's leaderboard: your place and best, or who's on top.
  function boardCard(e) {
    const b = L.boardOf(e.picked.id);
    const card = h("a.cx-card.cx-lb", { href: `#/library/${e.picked.id}/leaderboard` }, h("div.cx-card-k", null, S.icon("crown", 16), b.title));
    const data = L.peekBoard(e.picked.id);
    const lead = data?.top?.[0];
    if (!data) return card.append(h("div.cx-card-v.dim", { text: "—" }), h("div.cx-card-s", { text: "Loading the board" })), card;
    if (data.me) card.append(h("div.cx-card-v", null, h("span.cx-of", { text: "#" }), h("b", { text: String(data.me.rank) }), h("span.cx-of", { text: ` · ${b.score(data.me)}` })),
      h("div.cx-card-s", { text: lead && lead.name !== core.boot?.me?.name ? `1st: ${lead.name} · ${b.score(lead)}` : "You're on top" }));
    else card.append(h("div.cx-card-v" + (lead ? "" : ".dim"), { text: lead ? b.score(lead) : "Nobody yet" }), h("div.cx-card-s", { text: lead ? `1st: ${lead.name} · ${b.none}` : b.empty }));
    return card;
  }

  // "3/54 🏆" on the line under the name (nothing while loading, or for a game without achievements).
  function achInline(e) {
    const ach = e.picked && L.peekGameStats(e.picked.id)?.achievements;
    if (!ach?.length) return null;
    const got = ach.filter((x) => x.at).length;
    return h("a.cx-meta-link.cx-meta-ach", { href: `#/library/${e.picked.id}/achievements`, title: `${got} of ${ach.length} achievements unlocked` },
      h("b", { text: `${got}/${ach.length}` }), S.icon("trophy", 15));
  }

  // ---- "Manage game": everything about one game, over the page (the tiles home's ⋯) ----
  function manage(e, from) {
    document.querySelector(".cx-picker")?.remove();
    const back = document.activeElement;
    const close = () => { removeEventListener("hashchange", close); if (!pop.isConnected || pop.classList.contains("out")) return; pop.classList.add("out"); setTimeout(() => pop.remove(), 200); back?.focus?.({ preventScroll: true }); };
    addEventListener("hashchange", close); // (another page: the menu goes with the one it was opened on)
    const g = e.picked;
    const go = (href) => () => { close(); location.hash = href; };
    const it = (icon, label, fn, sub) => h("button.cx-mitem", { type: "button", onclick: fn }, h("span.cx-mitem-ic", null, S.icon(icon, 20)),
      h("span.cx-mitem-t", null, h("b", { text: label }), sub ? h("small", { text: sub }) : null));
    const a = action(e);
    const items = [];
    if (!a.off) items.push(it(a.icon, a.label, (ev) => { close(); if (!launch(e, from, ev)) location.hash = a.href; }, a.kind === "busy" ? "Installing now" : null));
    // (a collection with none picked yet: each of its games' own options, one step in)
    if (!g && e.grp) for (const m of L.groupGames(e.grp)) items.push(it("settings", memberLabel(e.grp, m), () => manage({ ...e, picked: m, art: { art: gameArt(m) }, title: m.name }, from),
      m.id === "minecraft" ? "Settings, controls, server hosting and its game file" : "Settings, controls and its game file"));
    // (the things that set a game up come first: controls, mods, its game file. Settings & saves has
    // its own button beside the "...", gameInfo)
    const file = !!(g?.path && L.hasFile(g.id));
    const v = g ? L.installed.get(g.id) : null, inst = v != null && v !== false; // (it holds the installed build)
    if (g && S.controls?.has(g.id)) items.push(it("keyboard", "Controls", () => { close(); S.controls.open(g.id); }, "Keys and controller buttons"));
    if (L.extraOf(g)) items.push(it(L.extraOf(g).icon, L.extraOf(g).label, () => { close(); L.openMods(from, g.id); }, L.extraOf(g).about));
    if (g?.id === "minecraft") items.push(it("mcserver", "Server hosting", go("#/hosting"), "Host a Java server, or join one that's on"));
    if (g && file) items.push(it("folder", "Load game file", () => { close(); L.loadFileSheet(g); }, "Install or update from a file of your own"));
    if (g) {
      items.push(it("trophy", "Achievements", go(`#/library/${g.id}/achievements`)));
      const b = L.boardOf(g.id);
      if (b) items.push(it("crown", b.title, go(`#/library/${g.id}/leaderboard`), "Leaderboard"));
    }
    items.push(it("gamepad", "Game info", go(g ? `#/library/${g.id}` : e.page), "About, patch notes and friends who play"));
    if (g) items.push(it("library", L.isHidden(g.id) ? "Show in my library" : "Hide from my library", () => { close(); L.setHidden(g.id, !L.isHidden(g.id)); }));
    if (g && file && inst && !L.jobOf(g.id)) items.push(it("trash", "Uninstall", async () => {
      close();
      if (await S.manage.confirm(`Remove ${g.name}?`, "This frees the space it takes in this browser. Your saves stay, and you can install it again any time.", { ok: "Remove", danger: true })) L.removeGame(g);
    }, "Frees its space; your saves stay"));
    const pop = h("div.cx-picker.cx-manage", { role: "dialog", "aria-modal": "true", "aria-label": `${g?.name || e.title}: manage`,
      onclick: (ev) => { if (ev.target === pop) close(); },
      onkeydown: (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); } } },
      h("div.cx-picker-box.cx-manage-box", null,
        h("div.cx-manage-head", null, square(g ? { title: g.name, art: { art: gameArt(g) } } : e, ".cx-manage-sq"),
          h("div.cx-manage-id", null, h("h2", { text: g?.name || e.title }), h("span.cx-count", { text: playedLine(e) })), h("span.cx-grow"),
          h("button.cx-round", { type: "button", "aria-label": "Close", title: "Close", onclick: close }, S.icon("x", 20))),
        h("div.cx-manage-list", null, ...items)));
    pop.cxClose = close;
    document.body.append(pop);
    // (opened from a "..." button: the box grows out of that button, so it reads as the button opening up)
    const box = pop.querySelector(".cx-manage-box");
    if (from?.classList?.contains("cx-more") && box.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches && !document.documentElement.classList.contains("lx-low")) {
      const f = from.getBoundingClientRect(), b = box.getBoundingClientRect();
      const dx = f.left + f.width / 2 - (b.left + b.width / 2), dy = f.top + f.height / 2 - (b.top + b.height / 2);
      box.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${f.width / b.width}, ${f.height / b.height})`, opacity: 0.4 }, { transform: "none", opacity: 1 }],
        { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" });
      [...box.querySelectorAll(".cx-mitem")].forEach((m, k) => m.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }],
        { duration: 220, delay: 140 + Math.min(k, 8) * 25, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }));
    }
    items[0]?.focus({ preventScroll: true });
  }
  // On a game's tile: how its install is going, or that it isn't installed / needs an update.
  function tileState(e) {
    const g = e.picked;
    if (!g?.path) return null;
    const j = L.jobOf?.(g.id);
    if (j) return h("span.cx-tjob", { "data-lx-job": g.id, style: `--p: ${j.pct || 0}%` }, h("span.lx-job-text", { text: L.jobLine(j) }), h("span.cx-tjob-bar", null, h("i")));
    if (L.installed.get(g.id) === false) return h("span.cx-tdl", { title: "Not installed" }, S.icon("download", 14));
    if (L.updateNeeded(g)) return h("span.cx-tdl.upd", { title: "Update needed" }, S.icon("download", 14));
    return null;
  }
  // The installs going on, as the console's queue: progress, and a way to cancel.
  function queue() {
    const INS = globalThis.LauncherInstalls;
    const jobs = (INS?.list?.() || []).filter((j) => L.jobOf(j.id));
    if (!jobs.length) return [];
    return [h("h2.cx-h", { text: `Queue · ${jobs.length}` }), h("div.cx-queue", null, ...jobs.map((j) => {
      const g = core.boot.games.find((x) => x.id === j.id);
      const jj = L.jobOf(j.id);
      const one = { title: g?.name || j.name || j.id, art: { art: g ? gameArt(g) : "" } };
      return h("a.cx-qitem", { href: `#/library/${j.id}`, "data-lx-job": j.id, style: `--p: ${jj.pct || 0}%` }, square(one, ".cx-q-sq"),
        h("div.cx-q-body", null, h("b.cx-ell", { text: one.title }), h("span.lx-job-text", { text: L.jobLine(jj) }), h("span.cx-q-bar", null, h("i"))),
        h("button.cx-round.cx-q-x", { type: "button", "aria-label": `Cancel ${one.title}`, title: "Cancel", onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); INS.cancel(j.id); } }, S.icon("x", 18)));
    }))];
  }

  // ---- the Row home's widgets, as on the PS5's Welcome hub: dark see-through cards with an icon
  // title. "Jump back in" pills (the last games with their achievement progress), then Online
  // Friends, Trophies (the four grades, level and its bar: achievements.js summary) and the latest
  // unlocks. Each card is a link (A opens it); nothing here that the site can't actually know. ----
  function psWidgets(games, friends) {
    const prof = L.myProfile?.();
    const sum = prof ? S.ach.summary(prof) : null;
    const me = core.boot.me.name;
    const out = [];
    // (the last few games played, with how far through their achievements you are)
    // (one pill: the last game you really played, a minute or more, that has achievements; a game
    // only opened, or never started, is left out)
    const last = (prof?.games || []).find((g) => g.achTotal > 0 && g.ms >= 60000 && core.boot.games.some((x) => x.id === g.game));
    if (last) {
      const pct = Math.round((last.ach / last.achTotal) * 100);
      out.push(h("div.cx-pills", null, h("a.cx-pill", { href: `#/library/${last.game}/achievements`, title: `${last.ach} of ${last.achTotal} achievements` },
        S.ui.helpers.gameIcon(last.game, 32), h("span.cx-ell.cx-pill-name", { text: core.gameName(last.game) }), h("span.cx-pill-sep"),
        h("span.cx-ring", { style: `--p: ${pct}` }, S.icon("trophy", 13)), h("b", { text: `${last.ach}/${last.achTotal}` }))));
    }
    const card = (cls, href, icon, title, right, ...body) => h("a.cx-widget" + cls, { href }, h("div.cx-widget-head", null, S.icon(icon, 18), h("b", { text: title }), h("span.cx-grow"), right || null), ...body);
    const cards = [];
    cards.push(card(".cx-w-friends", "#/social", "users", "Online Friends", friends.length ? h("span.cx-w-count", null, h("i.cx-w-dot"), String(friends.length)) : null,
      friends.length ? h("div.cx-w-faces", null, ...friends.slice(0, 6).map((f) => L.avatar(f, 34, f.status))) : h("div.cx-w-empty", { text: "Nobody's online right now." }),
      friends.length ? h("div.cx-w-names.cx-ell", { text: friends.slice(0, 4).map((f) => f.displayName || f.name).join(", ") + (friends.length > 4 ? ` and ${friends.length - 4} more` : "") }) : null));
    cards.push(card(".cx-w-trophies", `#/profile/${encodeURIComponent(me)}/trophies`, "trophy", "Achievements", null,
      // (how many you've unlocked, then by grade)
      sum ? h("div.cx-w-big", null, h("b", { text: sum.total.toLocaleString() }), h("span", { text: "unlocked" })) : null,
      sum ? h("div.cx-w-grades", null, ...S.ach.GRADES.map((g) => h("span.cx-w-grade", { title: `${sum.counts[g]} ${S.ach.GRADE_LABEL[g]}` }, S.ach.cup(g, 32), h("b", { text: sum.counts[g].toLocaleString() }))))
        : h("div.cx-w-empty", { text: "Loading your achievements…" }),
      sum ? h("div.cx-w-level", null, h("span", { text: `Level ${sum.level}` }), h("span.cx-grow"), h("span", { text: sum.pct + "% to next" })) : null,
      sum ? h("div.cx-w-bar", null, h("i", { style: { width: sum.pct + "%" } })) : null));
    const open = rooms();
    if (open.length) cards.splice(1, 0, card(".cx-w-lfg", "#/social/lfg", "userPlus", "Looking for group", h("span.cx-w-count", null, h("i.cx-w-dot"), String(open.length)),
      ...open.slice(0, 3).map((r) => h("div.cx-w-ach", null, S.ui.helpers.gameIcon(r.game, 36), h("div.cx-w-ach-t", null, h("b.cx-ell", { text: core.gameName(r.game) }), h("span.cx-ell", { text: `${S.shown(r.name)} · need ${r.need}` }))))));
    const week = open.length ? [] : L.topList().slice(0, 3);
    if (week.length >= 3) cards.push(card(".cx-w-top", "#/collections", "activity", "Top this week", null,
      ...week.map((r) => h("div.cx-w-ach", null, S.ui.helpers.gameIcon(r.g.id, 36), h("div.cx-w-ach-t", null, h("b.cx-ell", { text: r.g.name }), h("span.cx-ell", { text: `${r.players} player${r.players === 1 ? "" : "s"}` }))))));
    const latest = open.length ? [] : (prof?.recentAch || []).slice(0, 3);
    if (latest.length) cards.push(card(".cx-w-latest", `#/profile/${encodeURIComponent(me)}/trophies`, "clock", "Latest achievements", null,
      ...latest.map((a) => h("div.cx-w-ach", null, S.ach.icon(a, 36), h("div.cx-w-ach-t", null, h("b.cx-ell", { text: a.name }), h("span.cx-ell", { text: `${core.gameName(a.game)} · ${core.ago(a.at)}` })), S.ach.cup(S.ach.grade(a.rp ?? a.pct), 18)))));
    // (the icons load straight away: lazy ones on this one-screen home were never fetched, so the badges sat empty)
    for (const c of cards) c.querySelectorAll("img[loading=lazy]").forEach((img) => { img.loading = "eager"; });
    out.push(h("div.cx-widgets", null, ...cards));
    return out;
  }

  // ---- the "row" home ----
  let reslide = null;
  // (where the row was slid to: a repaint of the same home, for presence or loaded stats, keeps it there)
  let rowTx = 0, rowPush = 0;
  const RIGHT_FADE = 64; // (px: how wide the fade-out at the row's right end is; console.css .cx-rail)
  addEventListener("resize", () => reslide?.());
  function rowHome(banner) {
    const HOME = { key: HOME_KEY, home: true, title: "Home", art: { art: "" }, page: "#/library" };
    // Home sits between the apps: the everyday-upkeep ones to its left, the rest to its right, then
    // the games (as the user asked 2026-11-29). All are picked just like the games: the picked one
    // grows, its name shows beside it, and what it is and an OPEN button show below.
    const every = [LIB_APP, lfgApp(), COLL_APP, ...apps()];
    const LEFT = ["library", "hosting", "storage", "downloads"];
    const before = LEFT.map((id) => every.find((a) => a.id === id)).filter(Boolean).map(appEntry);
    const after = every.filter((a) => !LEFT.includes(a.id)).map(appEntry);
    const list = [...before, HOME, ...after, ...entries().recent];
    const H = before.length; // (where Home is: the row opens on it, with the apps to its left in view)
    // (coming to the home always starts on Home, as the user asked 2026-11-27; a repaint of the same
    // home, for presence or loaded stats, keeps whatever is picked)
    // (and the remembered pick becomes Home too, so the repaint that follows once stats load stays there)
    if (freshNext && !returnKey) remember(HOME_KEY);
    let i = list.findIndex((e) => e.key === (returnKey || selKey));
    if (i < 0) i = H;
    // (the picture behind an app is the home's own)
    const bgOf = (e) => (e?.app ? HOME : e);
    const root = h("section.cx.cx-row");
    const bg = h("div.cx-bg", { "aria-hidden": "true" }, backdrop(bgOf(list[i]) || { art: { art: "" } }, true));
    const shade = h("div.cx-shade", { "aria-hidden": "true" });
    const track = h("div.cx-track", { role: "listbox", "aria-label": "Games", "aria-orientation": "horizontal" });
    // A mouse resting on a tile picks it (its picture, name and PLAY show) without
    // starting it; a click on the picked tile starts it. The pick waits a moment so
    // sweeping across the row doesn't flick through every game on the way.
    let hoverTimer = 0, settleTimer = 0;
    // Once the mouse leaves the row, the picked game glides back to its place at the
    // start of the row, where it sits on the console (lined up with its name below).
    const settleSoon = () => { clearTimeout(settleTimer); settleTimer = setTimeout(() => { if (root.isConnected && !rail.matches(":hover")) slide(); }, 220); };
    // (and the mouse resting on the picked game a moment glides it into its place too, without
    // waiting for the mouse to leave the row: the user, 2026-11-30, "takes forever to scroll to it".
    // The tile then moves out from under a still mouse; only moving the mouse again picks another.)
    const restSoon = () => { clearTimeout(settleTimer); settleTimer = setTimeout(() => { if (root.isConnected) slide(); }, 260); };
    const hoverPick = (n) => (ev) => {
      if (ev.pointerType !== "mouse" || !(ev.movementX || ev.movementY)) return;
      clearTimeout(hoverTimer);
      clearTimeout(settleTimer);
      if (n !== i) hoverTimer = setTimeout(() => { pick(n, true, true); restSoon(); }, 60);
      else restSoon();
    };
    const tiles = list.map((e, n) => h("a.cx-tile" + (e.app ? ".cx-tile-app" : ""), { href: e.page, ...(e.app ? extLink(e.app) : {}), style: `--n: ${Math.min(n, 12)}`, role: "option", "aria-label": e.title, "data-cx-tile": String(n), "aria-selected": String(n === i),
      onfocus: () => pick(n), onpointermove: hoverPick(n), onpointerleave: () => { clearTimeout(hoverTimer); settleSoon(); },
      onclick: (ev) => { clearTimeout(hoverTimer); if (n !== i) { ev.preventDefault(); pick(n, true); } else if (e.home) { ev.preventDefault(); land(info.querySelector(".cx-hcard") || ev.currentTarget); } else if (e.app) { /* (opens: its own link) */ } else pressTile(e, ev.currentTarget.firstElementChild, ev, () => paintInfo()); } },
      e.home ? h("span.cx-sq.cx-sq-home", null, S.icon("home", 36))
        : e.app ? h("span.cx-sq.cx-sq-lib", null, S.icon(e.app.icon, 34), e.app.count ? h("span.cx-badge", { text: String(e.app.count) }) : null, e.app.ext ? h("span.cx-ext", null, S.icon("external", 12)) : null)
        : square(e), h("span.cx-tile-label", { text: e.title })));
    const lead = [];
    const P = 0;
    track.append(...tiles);
    const rail = h("div.cx-rail", { onwheel: (ev) => { const d = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY; if (Math.abs(d) < 4) return; ev.preventDefault(); wheel(d); } }, track);
    // (only slide() moves the row: a focus the browser scrolls into view, a Tab press, a find on the
    // page, would scroll the rail itself sideways, and the row jumped by that much)
    rail.addEventListener("scroll", () => { if (rail.scrollLeft) rail.scrollLeft = 0; }, { passive: true });
    const info = h("div.cx-info");
    root.append(bg, ...ambient(), shade, ...top("home", banner), rail, info);
    tint(root, bgOf(list[i]));
    const repaint = !freshNext;
    intro(root);
    let wheelAt = 0;
    const wheel = (d) => { const t = performance.now(); if (t - wheelAt < 140) return; wheelAt = t; pick(Math.max(0, Math.min(list.length - 1, i + Math.sign(d))), true); };

    function paintInfo() {
      // (a redraw, when the game's stats come in, say, swaps the parts in place: only a new pick
      // plays the entrance, showPicked adds it back after this; left on, everything slid in twice)
      info.classList.remove("cx-swap", "from-left", "from-right");
      const e = list[i];
      if (!e) { info.replaceChildren(h("div.cx-empty", { text: "No games yet." })); return; }
      root.classList.toggle("cx-on-home", !!(e.home || e.app));
      if (e.home) { info.replaceChildren(...homeInfo()); return; }
      if (e.app) { info.replaceChildren(...appInfo(e.app)); return; }
      info.replaceChildren(...gameInfo(e, { repaint: () => { paintInfo(); info.querySelector(".cx-choice.on")?.focus({ preventScroll: true }); } }));
    }
    // Home: a greeting, the date, how many games, and friends online (no cards: the user
    // asked for them gone), with the games to the right of it in the row.
    function homeInfo() {
      const games = list.filter((e) => !e.home && !e.app);
      const now = new Date(), hr = now.getHours();
      const greet = hr < 5 ? "Good evening" : hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
      const who = me();
      const friends = (core.data?.friends || []).filter((f) => f.status !== "offline");
      return [
        h("div.cx-title.cx-home-title", null, h("div.cx-home-greet", null, h("span.cx-home-hi", { text: `${greet},` }), h("span.cx-home-name", { text: who?.displayName || who?.name || "" }))),
        h("div.cx-meta", null, h("span", { text: now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" }) }),
          h("span.cx-dotsep"), (() => { const n = games.reduce((sum, e) => sum + (e.grp ? L.groupGames(e.grp).length : 1), 0); return h("span", { text: `${n} game${n === 1 ? "" : "s"} in your library` }); })(),
          ...(friends.length ? [h("a.cx-meta-link.cx-meta-friends.cx-home-friends", { href: "#/social", title: friends.map((f) => f.displayName || f.name).slice(0, 5).join(", ") },
            h("span.cx-meta-faces", null, ...friends.slice(0, 3).map((f) => L.avatar(f, 20, f.status))),
            `${friends.length} friend${friends.length === 1 ? "" : "s"} online${friends.some((f) => f.game) ? ` · ${friends.filter((f) => f.game).length} playing` : ""}`)] : [])),
        ...psWidgets(games, friends),
      ];
    }
    let statsTimer = 0, settleT = 0, lastPick = 0;
    const swapBg = backgroundSwap(root, bg, bgOf(list[i])?.key);
    // The picked game's background, name and cards. Flicking quickly along the row, they
    // wait until it stops (a background and an entrance started for every game flicked
    // past piled up and stuttered); only the game it stops on gets them.
    // The picture behind: the new one fades in over the old, and only once it's fully in are
    // the ones under it taken away (taken away sooner, a half-faded picture showed the bare
    // colour through it for a frame).
    function showBg(calm) {
      swapBg(bgOf(list[i]), { duration: calm ? 420 : 320, easing: "cubic-bezier(0.4, 0, 0.2, 1)" });
    }
    function showPicked(dir, calm) {
      if (!root.isConnected || !list[i]) return;
      const at = i;
      idle(() => { if (root.isConnected) for (const k of near(at)) warmEntry(list[k]); });
      showBg(calm);
      hold(1100); // (the cards' entrance plays out before any repaint)
      paintInfo();
      // The game's name, buttons and cards come in one after another.
      info.classList.remove("cx-swap", "from-left", "from-right");
      info.classList.add("cx-swap", dir > 0 ? "from-right" : "from-left");
      // The picked tile springs up and a light runs across it.
      if (calm) {
        const t = tiles[i];
        t?.classList.remove("cx-popping");
        void t?.offsetWidth;
        t?.classList.add("cx-popping");
      }
    }
    function pick(n, focus, byHover) {
      if (!root.isConnected || (n === i && !focus)) return;
      const was = i;
      const g = geo();
      const before = byHover ? xOf(n + P, g.step) : null;
      i = n;
      if (was !== i) {
        if (list[n]) remember(list[n].key);
        // (its spring-up and light stop with it: left running, the light crossed the tile the
        // pointer had just left, next to the one now picked)
        tiles[was]?.classList.remove("on", "cx-popping");
        tiles[was]?.setAttribute("aria-selected", "false");
        tiles[i]?.classList.add("on");
        tiles[i]?.setAttribute("aria-selected", "true");
      }
      if (focus) tiles[i]?.focus({ preventScroll: true });
      // (a tile picked by the mouse stays where it is under the pointer; picked by keys or a controller, the row slides it to the left)
      slide(before, null, g);
      if (was !== i && list[i]) {
        const now = performance.now();
        const fast = now - lastPick < 260;
        lastPick = now;
        clearTimeout(settleT);
        const dir = i - was;
        hold(1400);
        // The old game's name and cards fade out (never just vanish), then the new ones come
        // in. Flicking quickly, they stay faded until the row stops, and the picture behind
        // waits too, so only the game it stops on fades in.
        info.classList.add("cx-flicking");
        if (!fast) showBg(true);
        settleT = setTimeout(() => { info.classList.remove("cx-flicking"); showPicked(dir, !fast); }, fast ? 220 : 150);
      }
      // Achievements load once the row has been still a moment (not for every tile flicked past).
      clearTimeout(statsTimer);
      statsTimer = setTimeout(() => { if (root.isConnected && list[i]?.picked) L.gameStats(list[i].picked.id); }, 450);
    }
    // The tiles never change size in the page's layout (that made every frame of
    // the move re-lay the whole row, which stuttered): the picked one is scaled up
    // and the ones after it are moved along to make room for it and its name, all
    // as transforms the graphics chip does on its own. Where each tile sits is then
    // plain arithmetic, so the row can slide to exactly the right place.
    const all = [...lead, ...tiles];
    let tx = 0, push = 0;
    // (measured once per window size, not on every pick: reading the styles back each time made
    // the browser work out the whole page's styles mid-pick)
    let geoKey = "", geoVal = null;
    const geo = () => {
      const k = `${innerWidth}x${innerHeight}x${devicePixelRatio}`;
      if (geoVal && geoKey === k && root.isConnected) return geoVal;
      const t = all[0].offsetWidth || 100;
      const gap = parseFloat(getComputedStyle(track).columnGap) || 14;
      const scale = parseFloat(getComputedStyle(root).getPropertyValue("--cx-ts")) || 1.48;
      const padL = parseFloat(getComputedStyle(rail).paddingLeft) || 0;
      const g = { t, step: t + gap, scale, view: rail.clientWidth - padL - RIGHT_FADE };
      if (root.isConnected && rail.clientWidth > 0 && all[0].offsetWidth) { geoKey = k; geoVal = g; }
      return g;
    };
    // (where tile k sits along the row now, before the row's own slide)
    const xOf = (k, step) => k * step + (k > i + P ? push : 0); // (k: place in the whole row, the apps first)
    function slide(anchor, keep, g = geo()) {
      // (the picked game's name sits under it, so the games after it only move along for its size:
      // the same amount for every game, so flicking along the row doesn't jolt)
      push = tiles[i] ? g.t * (g.scale - 1) + 18 : 0;
      track.style.setProperty("--cx-push", `${push}px`);
      rowPush = push;
      all.forEach((t, k) => t.classList.toggle("after", k > i + P));
      // (the row may slide on past its end, leaving room after the last game, so even the last
      // one can sit in the first place)
      const max = Math.max(0, xOf(all.length - 1, g.step) - 8);
      // (Home picked: the row sits at its start, so the apps beside Home show too. Otherwise
      // the tile before the picked one stays in view on its left, so it's plain there's more
      // that way.)
      const left = xOf(i + P, g.step);
      let want = keep != null ? keep : anchor == null ? (i <= H ? -8 : left - g.step - 8) : tx + left - anchor;
      // However it was picked (the mouse, keys, a repaint), the picked game and its name
      // are always wholly in view: never half off either edge. (The left edge wins if
      // a very long name can't fit.)
      if (tiles[i]) {
        const right = left + g.t * g.scale;
        want = Math.min(Math.max(want, right - g.view), left - 8);
      }
      tx = Math.min(Math.max(-8, want), max); // (-8: the first game sits in the same place as any other)
      track.style.transform = `translateX(${-tx}px)`;
      rowTx = tx;
      // The games the row has slid past fade away, as on the console: the row starts at the
      // picked game. (Ones still in view, with the mouse picking in place, stay.)
      all.forEach((t, k) => t.classList.toggle("past", k < i + P && xOf(k, g.step) < tx - 2));
    }
    tiles[i]?.classList.add("on");
    paintInfo();
    // A repaint (presence, a game's achievements coming in) draws the row already where it was,
    // spaced as it was: measured only on the next frame, its first frame had the games after
    // the picked one sitting over its name, then snapping back.
    if (repaint) {
      push = rowPush;
      track.classList.add("cx-instant");
      track.style.transform = `translateX(${-rowTx}px)`;
      track.style.setProperty("--cx-push", `${push}px`);
      all.forEach((t, k) => t.classList.toggle("after", k > i + P));
    }
    // Placed as soon as it's on the page, before anything is drawn (launcher.js adds it in the
    // same task): left to the next frame, its first frame had the games after the picked one
    // sitting on its name, then jumping out of the way. The frame after checks again (fonts).
    const place = () => { if (!root.isConnected) return false; track.classList.add("cx-instant"); slide(null, repaint ? rowTx : null); void track.offsetWidth; return true; };
    queueMicrotask(place);
    requestAnimationFrame(() => { place(); requestAnimationFrame(() => track.classList.remove("cx-instant")); });
    reslide = () => { if (root.isConnected) { geoVal = null; slide(); } };
    root.cxRefresh = () => keepFocus(info, paintInfo);
    idle(() => { if (root.isConnected) for (const k of near(i)) warmEntry(list[k]); });
    root.cxStart = () => tiles[i] || tiles[H];
    return root;
  }

  // A row that runs off the side (the tiles home's rows) moves with the mouse alone:
  //  - pointing at a tile cut off at either edge slides the row so it shows, with a bit
  //    of the next one past it;
  //  - the wheel scrolls the row sideways while the pointer is over it (at either end
  //    of the row, the wheel scrolls the page again).
  function sideScroll(box) {
    let target = null, raf = 0, last = null, position = null;
    const frameMs = 1000 / 60;
    const ease = (now) => {
      raf = 0;
      if (target == null || !box.isConnected) return;
      // Browsers can round scrollLeft. Keep subpixel movement between frames.
      position ??= box.scrollLeft;
      const d = target - position;
      if (Math.abs(d) < 1) { box.scrollLeft = target; target = last = position = null; return; }
      const elapsed = last === null ? frameMs : now - last;
      last = now;
      // Match the 60 Hz curve even when frames arrive unevenly.
      position += d * (1 - 0.72 ** (elapsed / frameMs));
      box.scrollLeft = position;
      raf = requestAnimationFrame(ease);
    };
    const to = (x, max = box.scrollWidth - box.clientWidth) => {
      target = Math.max(0, Math.min(max, x));
      if (!raf) raf = requestAnimationFrame(ease);
    };
    box.addEventListener("wheel", (ev) => {
      if (ev.ctrlKey) return;
      const max = box.scrollWidth - box.clientWidth;
      if (max <= 0) return;
      const d = (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY) * (ev.deltaMode === 1 ? 40 : ev.deltaMode === 2 ? box.clientWidth : 1);
      const from = target ?? box.scrollLeft;
      if ((d < 0 && from <= 0) || (d > 0 && from >= max - 1)) return; // (the end: the page scrolls)
      ev.preventDefault();
      to(from + d * 1.6, max);
    }, { passive: false });
    box.addEventListener("pointerover", (ev) => {
      if (ev.pointerType !== "mouse") return;
      const t = ev.target.closest?.("a, button");
      if (!t || !box.contains(t) || t === box) return;
      // (rects are screen pixels; scrollLeft is in the row's own pixels, which the small-screen zoom shrinks)
      const z = box.currentCSSZoom || 1;
      const b = box.getBoundingClientRect(), r = t.getBoundingClientRect();
      const edge = 40 * z, peek = 90;
      if (r.right > b.right - edge) to((target ?? box.scrollLeft) + (r.right - b.right) / z + peek);
      else if (r.left < b.left + edge) to((target ?? box.scrollLeft) - (b.left - r.left) / z - peek);
    });
  }

  // ---- the "tiles" home ----
  let spotKey = "", shelfKey = "jump", returnKey = "";
  function tilesHome(banner) {
    const { recent, az } = entries();
    const root = h("section.cx.cx-dash");
    const first = recent[0];
    const lit = recent.find((x) => x.key === spotKey) || first;
    const bg = h("div.cx-bg", { "aria-hidden": "true" }, lit ? backdrop(lit, true) : null);
    // Hovering or focusing a tile shows its picture behind everything (softly).
    const swapBg = backgroundSwap(root, bg, lit?.key);
    // The spotlight at the top: the game you're on (hovered or focused), with its PLAY (or
    // INSTALL, with how far it's got), Manage game, and its cards, as the row home has.
    const spot = h("div.cx-spot");
    let spotE = recent.find((x) => x.key === spotKey) || first;
    const manageBtn = (e) => h("button.cx-more", { type: "button", "aria-label": `${e.title}: manage game`, title: "Manage game", onclick: (ev) => manage(e, ev.currentTarget) }, S.icon("more", 22));
    const paintSpot = () => { spot.classList.remove("cx-swap"); if (spotE?.app) spot.replaceChildren(...appInfo(spotE.app)); else if (spotE) spot.replaceChildren(...gameInfo(spotE, { more: manageBtn, repaint: () => { paintSpot(); spot.querySelector(".cx-choice.on")?.focus({ preventScroll: true }); } })); };
    // (its achievements and leaderboard load once it's been on a moment, not for every tile passed)
    let statT = 0;
    const loadSpot = () => { clearTimeout(statT); statT = setTimeout(() => { if (root.isConnected && spotE?.picked) { L.gameStats(spotE.picked.id); L.peekBoard(spotE.picked.id); } }, 450); };
    let spotT = 0;
    const toSpot = (e) => {
      if (!e || e.key === spotE?.key) return;
      spotE = e; spotKey = e.key;
      hold(1100);
      clearTimeout(spotT);
      spot.classList.add("cx-flicking");
      spotT = setTimeout(() => {
        if (!root.isConnected) return;
        spot.classList.remove("cx-flicking");
        paintSpot();
        spot.classList.add("cx-swap");
      }, 150);
      loadSpot();
    };
    paintSpot();
    loadSpot();
    root.cxRefresh = () => keepFocus(spot, paintSpot);
    const show = (e) => {
      if (!root.isConnected) return;
      toSpot(e);
      // (an app's picture is the home's own)
      swapBg(e.app ? { key: HOME_KEY, home: true, title: "Home", art: { art: "" } } : e, { duration: 420, easing: "ease-out" });
    };
    // (the mouse waits a moment on a tile first: sweeping across the dashboard flicked the
    // background through every game on the way)
    let showTimer = 0;
    const showSoon = (e) => { clearTimeout(showTimer); showTimer = setTimeout(() => show(e), 80); };
    let count = 0;
    const appHover = (e) => ({ onfocus: () => { clearTimeout(showTimer); show(e); }, onpointerenter: () => showSoon(e), onpointerleave: () => clearTimeout(showTimer) });
    const tile = (e, cls, big) => h("a.cx-dtile" + cls, { href: e.page, "aria-label": e.title, "data-cx-key": e.key, style: `--n: ${Math.min(count++, 16)}`,
      onfocus: () => { clearTimeout(showTimer); show(e); }, onpointerenter: () => showSoon(e), onpointerleave: () => clearTimeout(showTimer),
      onclick: (ev) => pressTile(e, ev.currentTarget, ev, () => { spotE = null; spotKey = ""; toSpot(e); }) },
      big ? bigArt(e) : square(e), h("span.cx-dtile-name", { text: e.title }),
      big ? agoLine("span.cx-dtile-sub", e) : null, tileState(e));
    // One screen, never scrolled (as the console's home): the spotlight fills the top, and
    // under it ONE shelf of tiles, with tabs to switch what it shows (Jump back in, All games,
    // Friends, Apps). Whatever tile you're on, the game's name, PLAY and cards stay in view.
    const friends = (core.data?.friends || []).filter((f) => f.status !== "offline");
    const shelves = [
      ["jump", "Jump back in", () => {
        // (the last played big, then the rest played, topped up from the library, then My games)
        const out = first ? [tile(first, ".big", true)] : [];
        const smalls = recent.slice(1, 12);
        for (const e of az) { if (smalls.length >= 7) break; if (e.key !== first?.key && !smalls.some((x) => x.key === e.key)) smalls.push(e); }
        for (const e of smalls) out.push(tile(e, ".small"));
        out.push(h("a.cx-dtile.cx-dtile-lib", { href: "#/library/all", "aria-label": "My games" }, h("span.cx-sq.cx-sq-lib", null, S.icon("library", 34)), h("span.cx-dtile-name", { text: "My games" })));
        return out;
      }],
      ["all", "All games", () => az.map((e) => tile(e, ".small"))],
      ["friends", `Friends${friends.length ? ` · ${friends.length}` : ""}`, () => friends.length
        ? friends.slice(0, 24).map((f) => h("a.cx-person", { href: `#/profile/${encodeURIComponent(f.name)}`, "aria-label": f.name },
          L.avatar(f, 56, f.status), h("span.cx-person-name", { text: f.displayName || f.name }), h("span.cx-person-sub", { text: f.game ? core.gameName(f.game) : "Online" })))
        : [h("a.cx-person.cx-person-add", { href: "#/social" }, h("span.cx-person-ic", null, S.icon("userPlus", 26)),
          h("span.cx-person-name", { text: "Find friends" }), h("span.cx-person-sub", { text: "Nobody's online" }))]],
      ...(apps().length ? [["apps", "Apps", () => [
        ...[{ ...LIB_APP, label: "My games" }, lfgApp(), COLL_APP, ...apps()].map((a) => h("a.cx-dtile.cx-dtile-lib.cx-dtile-app", { href: a.href, "aria-label": a.label, ...extLink(a), ...appHover(appEntry(a)) },
          h("span.cx-sq.cx-sq-lib", null, S.icon(a.icon, 34), a.count ? h("span.cx-badge", { text: String(a.count) }) : null, a.busy ? h("span.cx-busy-dot") : null), h("span.cx-dtile-name", { text: a.label }), a.ext ? h("span.cx-ext", null, S.icon("external", 12)) : null))]]] : []),
    ];
    if (!shelves.some((s) => s[0] === shelfKey)) shelfKey = "jump";
    const shelfBox = h("div.cx-shelf-box");
    const tabs = h("div.cx-shelf-tabs", { role: "tablist", "aria-label": "Shelves" });
    const fill = (key, anim) => {
      shelfKey = key;
      count = 0;
      const spec = shelves.find((s) => s[0] === key);
      const row = h("div.cx-strip.cx-shelf" + (key === "apps" ? ".cx-strip-apps" : ""), { role: "tabpanel", "aria-label": spec[1] }, ...spec[2]());
      for (const t of tabs.children) { const on = t.dataset.k === key; t.classList.toggle("on", on); t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1; }
      const old = shelfBox.firstElementChild;
      shelfBox.replaceChildren(row);
      sideScroll(row);
      if (anim && row.animate) {
        const dir = anim > 0 ? 1 : -1;
        row.animate([{ opacity: 0, transform: `translateX(${dir * 40}px)` }, { opacity: 1, transform: "none" }], { duration: 300, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
      }
      return old;
    };
    for (const [k, label] of shelves) tabs.append(h("button.cx-shelf-tab", { type: "button", role: "tab", "data-k": k, text: label,
      onclick: () => { if (k === shelfKey) return; const from = shelves.findIndex((s) => s[0] === shelfKey), to = shelves.findIndex((s) => s[0] === k); fill(k, to - from); } }));
    fill(shelfKey, 0);
    const returning = returnKey ? '[data-cx-key="' + CSS.escape(returnKey) + '"]' : null;
    if (returning && !shelfBox.querySelector(returning) && az.some((e) => e.key === returnKey)) fill("all", 0);
    const q = queue();
    root.append(bg, ...ambient(), h("div.cx-shade", { "aria-hidden": "true" }), ...top("home", banner),
      h("div.cx-dash-body.cx-one", null, spot,
        q.length ? h("div.cx-queue-row", null, h("span.cx-queue-k", { text: q[0].textContent }), q[1]) : null,
        tabs, shelfBox, xbWide(az, friends)));
    if (lit) tint(root, lit);
    intro(root);
    root.cxStart = () => (returning && shelfBox.querySelector(returning)) || shelfBox.querySelector(".cx-shelf > *");
    return root;
  }
  // The Tiles home's second row, as on the Xbox: wide cards with their name along the bottom.
  // Browse your games (four covers side by side), friends playing (Join goes to their profile),
  // your points, and Customize your home (Settings > Appearance).
  function xbWide(az, friends) {
    const wide = (href, label, art, extra) => h("a.cx-wide", { href, "aria-label": label }, art, h("span.cx-wide-shade"), h("span.cx-wide-name", { text: label }), extra || null);
    const cover = (e) => { const s = h("span.cx-wide-cover"); s.style.background = L.ART_COLOUR[e.art.art] || "#2a3140"; const src = L.heroSrc(e.art.art); if (src) s.append(L.artImg("img", src, {}, (img) => img.remove())); return s; };
    const cards = [wide("#/library/all", "Browse your games", h("span.cx-wide-art.cx-wide-four", null, ...az.slice(0, 4).map(cover)), h("span.cx-wide-ic", null, S.icon("library", 30)))];
    const playing = friends.filter((f) => f.game);
    const open = rooms();
    if (open.length) cards.push(wide("#/social/lfg", `Looking for group \u00b7 ${open.length} looking for players`,
      h("span.cx-wide-art.cx-wide-plain"), h("span.cx-wide-ic", null, S.icon("userPlus", 30))));
    else if (playing.length) {
      const top = playing[0];
      const same = playing.filter((f) => f.game === top.game);
      const g = core.boot.games.find((x) => x.id === top.game);
      const e = g && az.find((x) => x.picked?.id === g.id || x.grp?.members?.includes(g.id));
      cards.push(wide(`#/profile/${encodeURIComponent(top.name)}`, `${same.length} friend${same.length === 1 ? "" : "s"} playing ${core.gameName(top.game)}`,
        h("span.cx-wide-art", null, e ? cover(e) : null), h("span.cx-wide-faces", null, ...same.slice(0, 3).map((f) => L.avatar(f, 30, f.status)))));
    } else cards.push(wide("#/social", "Find friends to play with", h("span.cx-wide-art.cx-wide-plain"), h("span.cx-wide-ic", null, S.icon("userPlus", 30))));
    const sum = L.myTrophies?.();
    cards.push(wide(`#/profile/${encodeURIComponent(core.boot.me.name)}/trophies`, sum ? `${sum.score.toLocaleString()} points · ${sum.total.toLocaleString()} achievements` : "Your achievements",
      h("span.cx-wide-art.cx-wide-plain.cx-wide-gold"), h("span.cx-wide-ic", null, S.icon("trophy", 30))));
    const week = L.topList()[0];
    const weekEntry = week && az.find((x) => x.picked?.id === week.g.id || x.grp?.members?.includes(week.g.id));
    cards.push(wide("#/collections", week ? `Collections · top this week: ${week.g.name}` : "Collections",
      h("span.cx-wide-art" + (weekEntry ? "" : ".cx-wide-plain"), null, weekEntry ? cover(weekEntry) : null), h("span.cx-wide-ic", null, S.icon("trophy", 30))));
    cards.push(wide("#/settings/appearance", "Customize your home", h("span.cx-wide-art.cx-wide-plain.cx-wide-sky"), h("span.cx-wide-ic", null, S.icon("image", 30))));
    return h("div.cx-wide-row", null, ...cards);
  }
  function bigArt(e) {
    const box = h("span.cx-big-art");
    box.style.background = L.ART_COLOUR[e.art.art] || "#2a3140";
    const src = L.heroSrc(e.art.art);
    if (src) box.append(L.artImg("img.cx-big-img", src, {}, (img) => img.remove()));
    box.append(h("span.cx-big-logo", null, logoOrName(e, "cx-bl")));
    return box;
  }

  // ---- every game: a grid with a search box (#/library/all) ----
  // Picking a game: on the tiles dashboard it starts; on the row home it goes back
  // home with that game picked (its name, PLAY and cards), like opening its hub.
  function gridPick(e, ev) {
    if (layout() === "tiles" || e.grp) return pressTile(e, ev.currentTarget.firstElementChild, ev);
    ev.preventDefault();
    remember(e.key);
    location.hash = "#/library";
  }
  // Filters, as on the consoles' libraries: Tiles lists them down the side (like "My games &
  // apps"), Row as tabs along the top (like the Game Library). LT / RT step through them.
  const FILTERS = [["all", "All games", "library"], ["recent", "Recently played", "clock"], ["ready", "Ready to play", "play"], ["install", "Not installed", "download"]];
  // (the order is the account's libSort pref, shared with Classic's side list: launcher.js LIB_SORTS)
  let gridQuery = "", gridFilter = "all";
  const idsOf = (e) => (e.grp ? L.groupGames(e.grp).map((x) => x.id) : [e.g.id]);
  function grid(banner) {
    const dash = layout() === "tiles";
    const { az, recent } = entries();
    const ready = (e) => { const g = e.picked; return !!g?.path && L.installed.get(g.id) !== false && !L.updateNeeded(g); };
    const test = { all: () => true, recent: (e) => (e.time?.last || 0) > 0, ready, install: (e) => !!e.picked && L.installed.get(e.picked.id) === false };
    const tagged = L.tagFilters();
    for (const [tag] of tagged) test[tag] = (e) => (e.grp ? L.groupGames(e.grp) : [e.g]).some((g) => g.tags?.includes(tag));
    // (hidden games aren't in the library's own lists: their tab makes its own)
    const hidden = L.hiddenGames().map((g) => entry(g, null, new Map()));
    if (hidden.length) test.hidden = () => true;
    const list = [...FILTERS, ...tagged, ...(hidden.length ? [["hidden", "Hidden", "lock"]] : [])];
    if (!test[gridFilter]) gridFilter = "all";
    const root = h("section.cx.cx-grid" + (dash ? ".dash" : ""));
    const box = h("div.cx-grid-tiles");
    const title = h("h1.cx-grid-title");
    const count = h("span.cx-count");
    // (sorted by everyone's time: that time under each tile; otherwise your own)
    const sort = L.libSortKey();
    const ordered = sort === "az" ? az : L.libSorted(az, idsOf, sort);
    const site = sort === "site" || sort === "week" ? L.siteHours() || {} : null;
    const sub = (e) => {
      if (site) {
        const ms = idsOf(e).reduce((n, id) => n + ((sort === "week" ? site[id]?.week : site[id]?.ms) || 0), 0);
        return ms >= 60_000 ? L.hours(ms) + " by everyone" : "Not played yet";
      }
      if (e.time?.ms > 0) return L.hours(e.time.ms);
      if (e.picked && L.installed.get(e.picked.id) === false) return L.resumable?.(e.picked.id) ? L.installNote(e.picked) : "Not installed";
      return e.grp ? L.groupCount(e.grp) : "";
    };
    let painted = false, previous = [], previousEmpty = "";
    const paint = () => {
      const q = gridQuery.trim().toLowerCase();
      const base = gridFilter === "hidden" ? hidden : gridFilter === "recent" ? recent : ordered;
      const shown = base.filter(test[gridFilter]).filter((e) => !q || e.title.toLowerCase().includes(q) || (e.grp && L.groupGames(e.grp).some((g) => g.name.toLowerCase().includes(q) || e.grp.labels?.[g.id]?.toLowerCase().includes(q))));
      const rows = shown.map((e) => [e, sub(e)]);
      const empty = shown.length ? "" : q ? `Nothing matches "${gridQuery.trim()}".` : gridFilter === "recent" ? "Nothing played yet." : gridFilter === "install" ? "Everything's installed." : "Nothing here yet.";
      if (empty !== previousEmpty || rows.length !== previous.length ||
          rows.some(([e, label], i) => e !== previous[i][0] || label !== previous[i][1])) {
        box.replaceChildren(...rows.map(([e, label], n) => h("a.cx-gtile", { href: e.page, "aria-label": e.title, style: `--n: ${Math.min(n, 24)}`, onclick: (ev) => gridPick(e, ev) }, square(e), h("span.cx-gtile-name", { text: e.title }),
          h("span.cx-gtile-sub", { text: label }))));
        if (empty) box.append(h("div.cx-empty", { role: "status" }, h("span", { text: empty }),
          q ? h("button.cx-sort", { type: "button", text: "Clear search", onclick: () => {
            search.value = gridQuery = "";
            paint();
            search.focus();
          } }) : null));
        previous = rows;
        previousEmpty = empty;
        // Fresh tiles get the filter animation. Equivalent results keep their nodes.
        if (painted && !matchMedia("(prefers-reduced-motion: reduce)").matches) box.classList.add("cx-refilter");
      }
      title.textContent = gridFilter === "all" ? (dash ? "My games" : "Game library") : list.find(([k]) => k === gridFilter)[1];
      count.textContent = String(shown.length);
      filters.forEach((b) => { const on = b.dataset.k === gridFilter; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); });
      sortBtn.lastChild.textContent = L.libSortLabel();
      sortBtn.hidden = gridFilter === "recent";
      painted = true;
    };
    const filters = list.map(([k, label, icon]) => h("button.cx-filter", { type: "button", role: "tab", "data-k": k,
      onclick: () => { if (gridFilter === k) return; gridFilter = k; paint(); } },
      dash ? S.icon(icon, 20) : null, h("span", { text: label }), h("span.cx-filter-n", { text: String(k === "hidden" ? hidden.length : az.filter(test[k]).length) })));
    const sortBtn = h("button.cx-sort", { type: "button", "aria-label": "Sort games", "aria-haspopup": "menu", onclick: (ev) => L.libSortMenu(ev.currentTarget) },
      S.icon("sort", 16), h("span"));
    const search = h("input.cx-search", { type: "search", placeholder: "Search games", "aria-label": "Search games", value: gridQuery, spellcheck: false,
      oninput: (ev) => { gridQuery = ev.target.value; paint(); } });
    paint();
    const head = h("div.cx-subhead", null, h("a.cx-round", { href: "#/library", "aria-label": "Back to home", title: "Home" }, S.icon("chevronLeft", 22)),
      title, count, h("span.cx-grow"), h("a.cx-sort", { href: "#/collections" }, S.icon("trophy", 16), h("span", { text: "Collections" })), sortBtn, h("label.cx-search-wrap", null, S.icon("search", 18), search));
    const tabs = h("div.cx-filters", { role: "tablist", "aria-label": "Show" }, ...filters);
    root.append(h("div.cx-bg.cx-bg-plain", { "aria-hidden": "true" }), ...ambient(), ...top("all", banner),
      ...(dash ? [head, h("div.cx-lib", null, h("nav.cx-side", null, h("div.cx-side-h", { text: "My games & apps" }), tabs), box)] : [head, tabs, box]));
    intro(root);
    root.cxStart = () => box.querySelector(".cx-gtile") || filters[0];
    return root;
  }

  // ---- controller and arrow keys ----
  // Moves focus to the nearest thing in that direction on the page (a tile, a button, a link).
  const FOCUSABLE = "a[href], button:not([disabled]), input, select, textarea, summary, [tabindex]:not([tabindex='-1'])";
  function move(dir) {
    const app = document.getElementById("app");
    const modal = document.querySelector(".cx-picker:not(.out), .ls-modal-back, .ls-pop");
    const scope = modal || app;
    const cur = document.activeElement && scope.contains(document.activeElement) && document.activeElement !== document.body ? document.activeElement : null;
    if (!cur) {
      const start = (!modal && nearLast(app)) || (!modal && app.querySelector(".cx")?.cxStart?.()) || [...scope.querySelectorAll(FOCUSABLE)].find((el) => el.getClientRects().length && !el.closest("[hidden], [inert]"));
      if (start) land(start);
      return;
    }
    // The row home: down from the games goes to the first thing under the picked game's
    // name (its choices, else PLAY), and up from there goes back to the picked game, never
    // to whichever tile happens to sit above (which would pick that one instead).
    const row = cur.closest(".cx-row");
    // (down from the top bar onto the row: the picked game, not whichever one sits under the button,
    // which would pick that one)
    // The announcement banner sits between them (the user, 2026-11-30: it couldn't be reached with
    // the keys, and down from it jumped to a random game): top bar -> banner -> the picked game, and
    // back up the same way.
    const bannerBtn = !modal && [...scope.querySelectorAll(".cx-banner-slot .lx-banner-fold")].find((el) => el.getClientRects().length && !el.closest("[hidden]"));
    const picked = scope.querySelector(".cx-row .cx-tile.on, .cx-dash .cx-dtile.on");
    if (dir === "down" && cur.closest(".cx-top")) {
      if (bannerBtn) { buzz("move"); return land(bannerBtn); }
      if (picked) { buzz("move"); return land(picked); }
    }
    if (cur.closest(".cx-banner-slot")) {
      if (dir === "down" && picked) { buzz("move"); return land(picked); }
      if (dir === "left" || dir === "right") { buzz("edge"); return; }
    }
    if (dir === "up" && bannerBtn && cur.matches(".cx-row .cx-tile, .cx-dash .cx-dtile")) {
      const b = bannerBtn.closest(".cx-banner-slot").getBoundingClientRect();
      if (b.bottom <= cur.getBoundingClientRect().top + 8) { buzz("move"); return land(bannerBtn); }
    }
    if (row && (dir === "down" || dir === "up")) {
      const info = row.querySelector(".cx-info");
      if (dir === "down" && cur.matches(".cx-tile")) {
        const first = info?.querySelector(".cx-choice.on, .cx-choice, .cx-play:not(.off), .cx-more, .cx-hcard");
        if (first) { buzz("move"); return land(first); }
      }
      const firstRow = info?.querySelector(".cx-choice") ? ".cx-choice" : info?.querySelector(".cx-hcard") ? ".cx-hcard" : ".cx-play, .cx-more";
      if (dir === "up" && info?.contains(cur) && cur.matches(firstRow)) {
        const tile = row.querySelector(".cx-tile.on");
        if (tile) { buzz("move"); return land(tile); }
      }
    }
    // A collection's games (the choices under its name, or its picker): left and right stay in
    // that row and wrap around at its ends, never jumping off to whatever sits that way (the
    // user, 2026-11-29: right from the last one went up to a game tile far off).
    // The Row home's widgets the same (right from the last one went up to Backups).
    const ROWSET = ".cx-choice, .cx-pick, .cx-widgets > .cx-widget";
    if ((dir === "left" || dir === "right") && cur.matches(ROWSET)) {
      const set = [...cur.parentElement.children].filter((el) => el.matches(ROWSET) && el.getClientRects().length);
      const at = set.indexOf(cur);
      if (set.length > 1 && at >= 0) { buzz("move"); return land(set[(at + (dir === "right" ? 1 : -1) + set.length) % set.length]); }
    }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    const vert = dir === "up" || dir === "down";
    // Left and right stay on the row this is on, everywhere: only what sits level with it counts
    // (the user, 2026-11-30: right from a game's ⋯ went up to a game tile). At the row's end, it
    // wraps round to the row's other end (within the same card or panel); a side menu that way
    // is still reached.
    const level = (b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >= Math.min(a.height, b.height) * 0.5;
    const usable = (el) => !(el === cur || el.contains(cur) || cur.contains(el) || el.closest("[hidden], [inert]"));
    if (!vert) {
      const all = [...scope.querySelectorAll(FOCUSABLE)].filter(usable).map((el) => [el, el.getBoundingClientRect()]).filter(([, b]) => b.width && b.height && level(b));
      const ahead = all.filter(([, b]) => (dir === "right" ? b.left + b.width / 2 > ax + 2 && b.left >= a.right - 8 : b.left + b.width / 2 < ax - 2 && b.right <= a.left + 8));
      if (ahead.length) {
        const [el] = ahead.reduce((m, x) => (Math.abs(x[1].left + x[1].width / 2 - ax) < Math.abs(m[1].left + m[1].width / 2 - ax) ? x : m));
        const sideTo = el.closest(".lx-sub-nav, .ls-side");
        buzz("move");
        return land(sideTo && !sideTo.contains(cur) ? sideTo.querySelector(".on, [aria-current='page'], [aria-selected='true']") || el : el);
      }
      // (nothing level that way: a side menu that way, else round to the row's other end)
      const sideMenu = [...scope.querySelectorAll(".lx-sub-nav, .ls-side")].find((n) => !n.contains(cur) && n.getClientRects().length && (dir === "left" ? n.getBoundingClientRect().right <= a.left + 8 : n.getBoundingClientRect().left >= a.right - 8));
      if (sideMenu) { const on = sideMenu.querySelector(".on, [aria-current='page'], [aria-selected='true']") || sideMenu.querySelector(FOCUSABLE); if (on) { buzz("move"); return land(on); } }
      const box = cur.parentElement?.closest(".cx-info, .cx-top, .lx-group, .lx-card, .cx-widget, section, form, nav, .ls-modal, .cx-picker-box, .lx-pane") || scope;
      const ring = all.filter(([el]) => box.contains(el));
      if (ring.length) {
        const [el] = ring.reduce((m, x) => (dir === "right" ? (x[1].left < m[1].left ? x : m) : (x[1].right > m[1].right ? x : m)));
        buzz("move");
        return land(el);
      }
      buzz("edge");
      return;
    }
    // The nearest thing that way, lined up with this one if anything is (as a console's own menus move).
    let best = null, bestScore = Infinity;
    for (const el of scope.querySelectorAll(FOCUSABLE)) {
      if (!usable(el)) continue;
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      // Only what is really that way counts: it starts past this one's edge, or its middle does
      // (a menu row level with a tall card isn't "below" it because its middle sits a bit lower).
      // Then the nearest that way wins, with being off to the side costing far more than being
      // further on: down from a settings card goes to the next card, not across to the side menu.
      const fwd = dir === "down" ? b.top >= a.bottom - 8 || by >= a.bottom : dir === "up" ? b.bottom <= a.top + 8 || by <= a.top
        : dir === "right" ? b.left >= a.right - 8 || bx >= a.right : b.right <= a.left + 8 || bx <= a.left;
      if (!fwd || (dir === "down" && by <= ay) || (dir === "up" && by >= ay) || (dir === "right" && bx <= ax) || (dir === "left" && bx >= ax)) continue;
      const gap = Math.max(0, dir === "down" ? b.top - a.bottom : dir === "up" ? a.top - b.bottom : dir === "right" ? b.left - a.right : a.left - b.right);
      const cross = vert ? Math.max(0, b.left - a.right, a.left - b.right) : Math.max(0, b.top - a.bottom, a.top - b.bottom);
      const off = vert ? Math.abs(bx - ax) : Math.abs(by - ay);
      const score = gap + cross * 2.5 + off * 0.05;
      if (score < bestScore) { best = el; bestScore = score; }
    }
    // Into a side menu from the page beside it (Settings, Admin, Social): its open item, as a
    // console's own menus do, never whatever row happens to be level (Sign out, say).
    const side = best?.closest(".lx-sub-nav, .ls-side");
    if (side && !side.contains(cur)) best = side.querySelector(".on, [aria-current='page'], [aria-selected='true']") || best;
    // Nothing further that way on a long page (a guide, a list of settings): scroll it instead.
    if (!best) {
      // (nothing more that way: a long page scrolls on; at its very end, a bump)
      const end = dir === "left" || dir === "right" || modal || (dir === "down" ? innerHeight + scrollY >= document.documentElement.scrollHeight - 2 : scrollY <= 0);
      buzz(end ? "edge" : "move");
      if ((dir === "up" || dir === "down") && !modal) scrollBy({ top: (dir === "up" ? -1 : 1) * innerHeight * 0.4, behavior: "smooth" });
      return;
    }
    buzz("move");
    land(best);
  }
  let lastSpot = null;
  addEventListener("focusin", (ev) => { const r = ev.target.getBoundingClientRect?.(); if (r && r.width) lastSpot = { x: r.left + r.width / 2, y: r.top + r.height / 2, at: performance.now(), hash: location.hash }; });
  function nearLast(scope) {
    if (!lastSpot || lastSpot.hash !== location.hash || performance.now() - lastSpot.at > 60000) return null;
    let best = null, d = Infinity;
    for (const el of scope.querySelectorAll(FOCUSABLE)) {
      if (!el.getClientRects().length || el.closest("[hidden], [inert]")) continue;
      const r = el.getBoundingClientRect(), dd = Math.hypot(r.left + r.width / 2 - lastSpot.x, r.top + r.height / 2 - lastSpot.y);
      if (dd < d) { d = dd; best = el; }
    }
    return d < 260 ? best : null;
  }
  function land(el) {
    el.focus({ preventScroll: true, focusVisible: true });
    // (the row home never scrolls: its row slides itself, console.js slide)
    if (el.closest(".cx-row")) return;
    el.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  function back() {
    const picked = document.querySelector(".cx-picker:not(.out)");
    if (picked) return picked.cxClose();
    const pop = document.querySelector(".ls-pop, .ls-modal-back");
    if (pop) { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); pop.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return; }
    const r = L.route();
    const hub = document.querySelector("#app .cxg");
    if (hub) {
      returnKey = hub.dataset.cxGame;
      spotKey = returnKey;
      remember(returnKey);
      location.hash = "#/library";
      return;
    }
    if (r.page === "library" && !r.rest[0]) return;
    history.length > 1 ? history.back() : (location.hash = "#/library");
  }
  const typing = () => document.activeElement?.matches?.("input, textarea, select, [contenteditable]");
  // The arrow keys, or W A S D, move around every page while a console layout is
  // on (like a controller's D-pad); Esc goes back. Not while typing in a box.
  const KEY_DIR = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", KeyA: "left", KeyD: "right", KeyW: "up", KeyS: "down" };
  addEventListener("keydown", (ev) => {
    if (!on() || ev.ctrlKey || ev.metaKey || ev.altKey || typing()) return;
    if (!document.querySelector("#app .cx, #app .lx-cxpage, .cx-picker")) return;
    // (an open menu's own arrow keys come first; a picker's are ours)
    if (document.querySelector(".ls-pop") && ev.key.startsWith("Arrow")) return;
    const dir = KEY_DIR[ev.key.startsWith("Arrow") ? ev.key : ev.code];
    if (dir && !(ev.shiftKey && ev.code.startsWith("Key"))) { ev.preventDefault(); move(dir); }
    else if (ev.key === "Escape" && !document.querySelector(".ls-pop, .ls-modal-back")) back();
  });

  // ---- the on-screen keyboard: A on a text box while a controller drives opens it, as a console's own ----
  //  D-pad / stick  move over the keys     A  type the key     B  close (what's typed stays)
  //  X  delete       Y  space               LT / RT  move the cursor    LB  caps    Menu / Done  enter
  // Docked along the bottom; the box's text shows on top of the keys (the box itself may be
  // under them). Typing goes straight into the box (its input event fires, so search filters
  // and the like update as you go). A mouse or touch works on it too.
  const OSK_ROWS = {
    abc: ["1234567890", "qwertyuiop", "asdfghjkl'", "zxcvbnm,.-"],
    sym: ["1234567890", "!@#$%^&*()", "_=+[]{};:\"", "/?\\|~`<>€£"],
  };
  const osk = (() => {
    let el = null, field = null, layer = "abc", caps = false, at = [1, 0], keys = [], preview = null;
    const isOpen = () => !!el?.classList.contains("in");
    const canType = (f) => f?.matches?.("textarea, input:not([type]), input[type=text], input[type=search], input[type=email], input[type=url], input[type=password], [contenteditable='true']");
    function put(text) {
      if (!field) return;
      if (field.isContentEditable) { document.execCommand("insertText", false, text); return; }
      const max = field.maxLength > 0 ? field.maxLength : Infinity;
      let s = field.selectionStart, e = field.selectionEnd;
      if (s == null) { s = e = field.value.length; }
      if (text && field.value.length - (e - s) + text.length > max) { buzz("edge"); return; }
      try { field.setRangeText(text, s, e, "end"); } catch { field.value += text; }
      field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      paintPreview();
    }
    function del() {
      if (!field) return;
      if (field.isContentEditable) { document.execCommand("delete"); return; }
      let s = field.selectionStart, e = field.selectionEnd;
      if (s == null) { s = e = field.value.length; }
      if (s === e) { if (!s) { buzz("edge"); return; } s--; }
      try { field.setRangeText("", s, e, "end"); } catch { field.value = field.value.slice(0, -1); }
      field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
      paintPreview();
    }
    function caret(d) {
      if (!field || field.isContentEditable || field.selectionStart == null) return;
      const n = Math.max(0, Math.min(field.value.length, field.selectionStart + d));
      try { field.setSelectionRange(n, n); } catch {}
      paintPreview();
    }
    function enter() {
      const f = field;
      close();
      if (!f) return;
      if (f.matches("textarea") || f.isContentEditable) { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true })); return; }
      const form = f.closest("form");
      if (form) form.requestSubmit?.(); else f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
    }
    function paintPreview() {
      if (!preview || !field) return;
      const pw = field.type === "password";
      const v = field.isContentEditable ? field.textContent : field.value;
      const shown = pw ? "•".repeat(v.length) : v;
      const c = field.isContentEditable || field.selectionStart == null ? shown.length : field.selectionStart;
      preview.replaceChildren(shown ? h("span", { text: shown.slice(0, c) }) : h("span.cx-osk-ph", { text: field.placeholder || field.getAttribute("aria-label") || "Type here" }),
        h("i.cx-osk-caret"), h("span", { text: shown.slice(c) }));
    }
    // (one key: a letter, or a named one; its label and what pressing it does)
    const SPECIAL = {
      caps: () => [S.icon("arrowUp", 18), () => { caps = !caps; paint(); }],
      sym: () => [layer === "abc" ? "&123" : "abc", () => { layer = layer === "abc" ? "sym" : "abc"; paint(); }],
      left: () => [S.icon("chevronLeft", 18), () => caret(-1)],
      right: () => [S.icon("chevronRight", 18), () => caret(1)],
      space: () => ["space", () => put(" ")],
      del: () => [S.icon("x", 18), del],
      done: () => ["Done", enter],
    };
    function paint() {
      const rows = OSK_ROWS[layer].map((r) => [...r]);
      rows[3] = ["caps", ...rows[3], "del"];
      rows.push(["sym", "left", "right", "space", "done"]);
      keys = rows;
      const grid = el.querySelector(".cx-osk-keys");
      grid.replaceChildren(...rows.map((r, y) => h("div.cx-osk-row", null, ...r.map((k, x) => {
        const sp = SPECIAL[k] && k.length > 1 ? SPECIAL[k]() : null;
        const label = sp ? sp[0] : caps ? k.toUpperCase() : k;
        const b = h("button.cx-osk-key" + (sp ? ".k-" + k : "") + (k === "caps" && caps ? ".lit" : ""), { type: "button", tabIndex: -1, "data-x": x, "data-y": y,
          onmousedown: (ev) => ev.preventDefault(), onclick: () => { at = [y, x]; hit(); } }, label);
        return b;
      }))));
      at[0] = Math.min(at[0], rows.length - 1);
      at[1] = Math.min(at[1], rows[at[0]].length - 1);
      mark();
    }
    function mark() {
      el.querySelectorAll(".cx-osk-key.on").forEach((k) => k.classList.remove("on"));
      el.querySelector(`.cx-osk-key[data-y="${at[0]}"][data-x="${at[1]}"]`)?.classList.add("on");
    }
    function hit() {
      const k = keys[at[0]][at[1]];
      if (SPECIAL[k] && k.length > 1) { SPECIAL[k]()[1](); }
      else { put(caps ? k.toUpperCase() : k); }
      buzz("nudge");
    }
    function step(dir) {
      const [y, x] = at;
      if (dir === "left" || dir === "right") {
        const n = keys[y].length, nx = x + (dir === "right" ? 1 : -1);
        at = [y, (nx + n) % n];
      } else {
        const ny = y + (dir === "down" ? 1 : -1);
        if (ny < 0 || ny >= keys.length) { buzz("edge"); return; }
        // (the key nearest in line with this one: rows have different lengths)
        const from = el.querySelector(`.cx-osk-key[data-y="${y}"][data-x="${x}"]`)?.getBoundingClientRect();
        const mid = from ? from.left + from.width / 2 : 0;
        let best = 0, d = Infinity;
        el.querySelectorAll(`.cx-osk-key[data-y="${ny}"]`).forEach((k) => { const r = k.getBoundingClientRect(), dd = Math.abs(r.left + r.width / 2 - mid); if (dd < d) { d = dd; best = +k.dataset.x; } });
        at = [ny, best];
      }
      buzz("move");
      mark();
    }
    function open(f) {
      if (!canType(f)) return false;
      field = f;
      if (!el) {
        el = h("div.cx-osk", { role: "dialog", "aria-label": "On-screen keyboard" },
          h("div.cx-osk-panel", null, preview = h("div.cx-osk-preview"), h("div.cx-osk-keys"),
            h("div.cx-osk-legend", { "aria-hidden": "true" }, ...[["A", "Type"], ["X", "Delete"], ["Y", "Space"], ["LT", "RT", "Cursor"], ["LB", "Caps"], ["B", "Close"], ["≡", "Done"]].map((p) => h("span.lx-legend-item", null, ...p.slice(0, -1).map(cap), h("span", { text: p[p.length - 1] }))))));
        document.body.append(el);
      }
      layer = f.type === "email" || f.type === "url" ? "abc" : layer;
      caps = false; at = [1, 0];
      // (the button that opened it, still held, does not start typing)
      for (const n of ["a", "x"]) { const k = held.get(n); if (k) k.next = Infinity; }
      paint(); paintPreview();
      el.classList.remove("out"); el.classList.add("in");
      document.documentElement.classList.add("lx-osk-open");
      return true;
    }
    function close() {
      if (!isOpen()) return;
      el.classList.remove("in"); el.classList.add("out");
      document.documentElement.classList.remove("lx-osk-open");
      field = null;
    }
    addEventListener("hashchange", close);
    addEventListener("focusout", (ev) => { if (ev.target === field) setTimeout(() => { if (field && document.activeElement !== field) close(); }, 0); });
    addEventListener("mousedown", (ev) => { if (isOpen() && !el.contains(ev.target) && ev.target !== field) close(); }, true);
    // (the controller while it's open: everything goes to the keys)
    function poll(b, ax, ay, t) {
      press("up", b(12) || ay < -0.55, t, true, () => step("up"));
      press("down", b(13) || ay > 0.55, t, true, () => step("down"));
      press("left", b(14) || ax < -0.55, t, true, () => step("left"));
      press("right", b(15) || ax > 0.55, t, true, () => step("right"));
      press("a", b(0), t, true, hit);
      press("b", b(1), t, false, () => { buzz("back"); close(); });
      press("x", b(2), t, true, () => { buzz("nudge"); del(); });
      press("y", b(3), t, true, () => { buzz("nudge"); put(" "); });
      press("lt", b(6), t, true, () => caret(-1));
      press("rt", b(7), t, true, () => caret(1));
      press("lb", b(4), t, false, () => { caps = !caps; paint(); buzz("tab"); });
      press("rb", b(5), t, false, () => { layer = layer === "abc" ? "sym" : "abc"; paint(); buzz("tab"); });
      press("home", b(9), t, false, () => { buzz("select"); enter(); });
    }
    return { open, close, isOpen, poll, canType };
  })();

  // ---- controllers, on every page and in every layout (Classic too) ----
  //  D-pad / left stick  move around          A  press          B  back
  //  LB / RB             the top bar's pages, one after another (like a console's tabs)
  //  LT / RT             this page's own tabs (Social's, Settings' and Admin's side menu,
  //                      filters); a page with none: page up / page down
  //  Y  every game       X  search          View  Social          Menu  home
  //  right stick         scrolls whatever is under focus (a chat, a list), else the page
  const held = new Map(); // control -> { next }
  const REPEAT_WAIT = 300, REPEAT_EVERY = 90;
  let pads = 0, polling = false;
  addEventListener("gamepadconnected", (ev) => { pads++; startPoll(); padMode(true); note("Controller connected", true); buzz("connect", ev.gamepad); });
  addEventListener("gamepaddisconnected", () => { pads = Math.max(0, pads - 1); });
  function startPoll() { if (!polling) { polling = true; requestAnimationFrame(poll); } }
  // While a controller is driving, focus always shows (html.lx-pad); the mouse moving hands it back.
  const padMode = (yes) => { if (document.documentElement.classList.contains("lx-pad") !== yes) { document.documentElement.classList.toggle("lx-pad", yes); if (yes) legend(); } };
  // ---- what the buttons do here: a strip along the bottom while a controller drives ----
  let legendEl = null, noteEl = null, noteTimer = 0;
  const cap = (k) => h("span.lx-keycap" + (k.length > 1 ? ".wide" : ""), { text: k });
  function legend() {
    if (!legendEl) { legendEl = h("div.lx-legend", { "aria-hidden": "true" }); document.body.append(legendEl); }
    const tabs = TAB_SETS.some((sel) => [...document.querySelectorAll(sel)].filter(shown).length > 1);
    const parts = [[["A"], "Select"], [["B"], "Back"], [["LB", "RB"], "Pages"], [["LT", "RT"], tabs ? "Tabs" : "Scroll"], [["Y"], "All games"], [["X"], "Search"]];
    legendEl.replaceChildren(...parts.map(([keys, text]) => h("span.lx-legend-item", null, ...keys.map(cap), h("span", { text }))));
  }
  addEventListener("hashchange", () => { if (document.documentElement.classList.contains("lx-pad")) setTimeout(legend, 400); });
  function note(text, pad) {
    if (!noteEl) { noteEl = h("div.lx-padnote", { role: "status" }); document.body.append(noteEl); }
    noteEl.replaceChildren(...(pad ? [S.icon("gamepad", 20)] : []), h("span", { text }));
    noteEl.classList.remove("out"); noteEl.classList.add("in");
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { noteEl.classList.remove("in"); noteEl.classList.add("out"); }, 2600);
  }
  addEventListener("mousemove", (ev) => { if (ev.isTrusted && (ev.movementX || ev.movementY)) padMode(false); }, { passive: true });
  function press(name, down, t, repeat, fn) {
    const k = held.get(name);
    if (!down) { held.delete(name); return; }
    if (!k) { held.set(name, { next: t + REPEAT_WAIT }); padMode(true); fn(); return; }
    if (repeat && t >= k.next) { k.next = t + REPEAT_EVERY; fn(); }
  }
  let pad = null;
  // Rumble: a small set of distinct feels, firm enough that most controllers really give them
  // (the old 18 ms at a quarter strength was below what many motors even start for).
  // Each is pulses of [ms, weak motor, strong motor], with a gap between them.
  const FEEL = {
    move: [[26, 0.4, 0.1]],                          // focus moved on
    edge: [[30, 0.12, 0.5], [30, 0.12, 0.42]],       // nothing further that way: a double bump
    select: [[44, 0.62, 0.3]],                       // A
    back: [[34, 0.45, 0.22]],                        // B
    page: [[52, 0.66, 0.36]],                        // LB / RB, X, Y, View, Home
    tab: [[38, 0.52, 0.22]],                         // LT / RT
    nudge: [[20, 0.42, 0.08]],                       // a drop-down or slider changed
    launch: [[80, 0.45, 0.3], [170, 0.95, 0.75]],    // a game starting: a swell
    connect: [[60, 0.6, 0.3], [70, 0.7, 0.4]],       // a controller connected
    refuse: [[28, 0.2, 0.55], [28, 0.2, 0.55]],      // can't do that (a file picker, say)
  };
  // ---- menu sounds (Settings > Notifications > Console menu sounds; off unless turned on) ----
  // Made here from plain tones (WebAudio), nothing recorded or downloaded: a soft tick as focus
  // moves, a rising pair on select, a falling one on back, a low knock at an edge. Console
  // layouts only. Each is [start Hz, end Hz, ms, loudness, wave, delay ms].
  const TONES = {
    move: [[1250, 1180, 38, 0.05, "sine"]],
    select: [[700, 760, 60, 0.07, "sine"], [1050, 1120, 90, 0.06, "sine", 45]],
    launch: [[520, 540, 90, 0.07, "sine"], [780, 800, 110, 0.06, "sine", 70], [1040, 1080, 220, 0.05, "sine", 140]],
    back: [[900, 860, 55, 0.06, "sine"], [600, 560, 80, 0.055, "sine", 40]],
    page: [[980, 1020, 45, 0.05, "triangle"], [1320, 1360, 60, 0.04, "sine", 30]],
    tab: [[1100, 1140, 40, 0.05, "triangle"]],
    edge: [[210, 170, 70, 0.08, "sine"]],
    nudge: [[1500, 1450, 26, 0.035, "sine"]],
    type: [[1700, 1600, 18, 0.03, "triangle"]],
    open: [[660, 700, 70, 0.05, "sine"], [990, 1040, 110, 0.045, "sine", 50]],
    refuse: [[260, 240, 60, 0.07, "square"], [260, 240, 60, 0.05, "square", 90]],
    connect: [[520, 540, 80, 0.06, "sine"], [780, 800, 140, 0.05, "sine", 80]],
  };
  let actx = null;
  function lxSound(name, force) {
    if (!force && (!on() || !core.pref("uiSounds"))) return;
    const tones = TONES[name];
    if (!tones) return;
    try {
      actx ||= new AudioContext();
      if (actx.state === "suspended") actx.resume();
      const now = actx.currentTime + 0.005;
      for (const [f0, f1, ms, vol, wave, delay = 0] of tones) {
        const t0 = now + delay / 1000, t1 = t0 + ms / 1000;
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = wave;
        o.frequency.setValueAtTime(f0, t0);
        o.frequency.exponentialRampToValueAtTime(f1, t1);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(vol, t0 + Math.min(0.008, ms / 4000));
        g.gain.exponentialRampToValueAtTime(0.0001, t1);
        o.connect(g).connect(actx.destination);
        o.start(t0); o.stop(t1 + 0.02);
      }
    } catch {}
  }
  globalThis.lxSound = lxSound;
  // (a click with the mouse or a tap on a console page's own things gets the select sound too)
  addEventListener("click", (ev) => {
    if (!ev.isTrusted || !on() || !core.pref("uiSounds")) return;
    const t = ev.target.closest?.("#app a[href], #app button, #app [role=tab]");
    if (t && t.closest(".cx, .lx-cxpage")) lxSound(t.matches(".cx-play:not(.install):not(.update)") ? "launch" : "select");
  }, true);
  let buzzSeq = 0;
  function buzz(name = "move", on = pad) {
    lxSound(name);
    const act = on?.vibrationActuator;
    const feel = FEEL[name] || FEEL.move;
    if (!act?.playEffect || !document.documentElement.classList.contains("lx-pad") && name !== "connect") return;
    const seq = ++buzzSeq; // (a newer feel cuts in: no queue of old ones playing out after it)
    let at = 0;
    feel.forEach(([ms, weak, strong], i) => {
      setTimeout(() => { if (seq === buzzSeq) try { act.playEffect("dual-rumble", { duration: ms, weakMagnitude: weak, strongMagnitude: strong }); } catch {} }, at);
      at += ms + (i === 0 ? 55 : 45);
    });
  }
  const shown = (el) => !!el && el.getClientRects().length > 0 && !el.closest("[hidden], [inert]");
  // The top bar's own pages, in the order they sit along it.
  function topPages() {
    const bar = document.querySelector("#app .lx-shell > .cx-top, #app .cx > .cx-top, #app .lx-shell > .lx-top");
    if (!bar) return [];
    return [...bar.querySelectorAll("a[href^='#/']")].filter((a) => shown(a) && !a.matches(".cx-me, .lx-me, .ls-me, .lx-brand"));
  }
  function stepTop(d) {
    const links = topPages();
    if (!links.length) return;
    let at = links.findIndex((a) => a.matches(".on, [aria-current='page']"));
    if (at < 0) at = links.findIndex((a) => location.hash.startsWith(a.getAttribute("href")));
    const next = links[((at < 0 ? (d > 0 ? -1 : 0) : at) + d + links.length) % links.length];
    buzz("page");
    const href = next.getAttribute("href");
    location.hash = href;
    refocus(() => topPages().find((a) => a.getAttribute("href") === href || a.matches(".on, [aria-current='page']")));
  }
  // After a page change or repaint the old element is gone: put focus back on the right one
  // once the new page is drawn (tried for a moment, as pages finish drawing in steps).
  function refocus(find, tries = 12) {
    const go = () => {
      const el = find();
      if (el && shown(el)) { el.focus({ preventScroll: true, focusVisible: true }); return; }
      if (--tries > 0) setTimeout(go, 50);
    };
    setTimeout(go, 30);
  }
  // This page's own tabs: the first set of them that's showing.
  const TAB_SETS = [".cx-picker:not(.out) .cx-pick", ".cx-filters .cx-filter",".ls-main-head > .ls-tab:not(.add)", ".lx-sub-nav .ls-side-row", "[role='tablist'] [role='tab']", ".ls-seg-btn"];
  const isCur = (t) => t.matches(".on, [aria-selected='true'], [aria-current='page']");
  function stepTabs(d) {
    for (const sel of TAB_SETS) {
      const set = [...document.querySelectorAll(sel)].filter(shown);
      if (set.length < 2) continue;
      const at = set.findIndex(isCur);
      const next = set[((at < 0 ? (d > 0 ? -1 : 0) : at) + d + set.length) % set.length];
      buzz("tab");
      next.click();
      // (the page repaints: focus the tab that's now open)
      requestAnimationFrame(() => {
        const now = [...document.querySelectorAll(sel)].filter(shown).find(isCur) || (next.isConnected ? next : null);
        now?.focus({ preventScroll: true, focusVisible: true });
      });
      return;
    }
    scrollBy({ top: d * innerHeight * 0.8, behavior: "smooth" });
  }
  // A drop-down or a slider under focus: left / right change its value (A can't open a drop-down).
  function nudge(d) {
    const el = document.activeElement;
    if (el?.matches("select")) {
      const i = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + d));
      if (i !== el.selectedIndex) { el.selectedIndex = i; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); buzz("nudge"); } else buzz("edge");
      return true;
    }
    if (el?.matches("input[type=range]")) {
      const was = el.value;
      d > 0 ? el.stepUp() : el.stepDown();
      buzz(el.value === was ? "edge" : "nudge");
      el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
    return false;
  }
  // The right stick scrolls the box under focus (a chat, a long list) if it can, else the page.
  function scroller() {
    for (let el = document.activeElement; el && el !== document.body; el = el.parentElement) {
      const st = getComputedStyle(el);
      if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 2) return el;
    }
    return null;
  }
  function poll(t) {
    const list = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    if (!list.length && !pads) { polling = false; held.clear(); return; }
    requestAnimationFrame(poll);
    if (document.hidden || !document.getElementById("app")?.querySelector(".lx-shell, .cx")) return;
    const p = list.find((x) => x.mapping === "standard") || list[0];
    if (!p) return;
    pad = p;
    const b = (n) => !!p.buttons[n]?.pressed || (p.buttons[n]?.value || 0) > 0.5;
    const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
    if (osk.isOpen()) { osk.poll(b, ax, ay, t); return; }
    // (typing in a box: the D-pad still leaves it; A, X and the bumpers don't type)
    press("up", b(12) || ay < -0.55, t, true, () => move("up"));
    press("down", b(13) || ay > 0.55, t, true, () => move("down"));
    press("left", b(14) || ax < -0.55, t, true, () => { if (!nudge(-1) && !typing()) move("left"); });
    press("right", b(15) || ax > 0.55, t, true, () => { if (!nudge(1) && !typing()) move("right"); });
    press("a", b(0), t, false, () => {
      const el = document.activeElement;
      if (!el || el === document.body) return move("down");
      // (starting a game: PLAY, a picked tile, a collection's game in its picker)
      buzz(el.matches(".cx-play:not(.install):not(.update), .cx-row .cx-tile.on, .cx-dtile, .cx-pick") ? "launch" : "select");
      if ((el.matches("input[type=file]") || el.querySelector?.("input[type=file]")) && !navigator.userActivation?.isActive) { buzz("refuse"); note("Files can only be picked with a click or a tap (the browser's rule)"); return; }
      // (a text box: the on-screen keyboard; its Done sends what's typed)
      if (osk.open(el)) return;
      el.click();
    });
    press("b", b(1), t, false, () => { buzz("back"); if (typing()) { document.activeElement.blur(); return; } back(); });
    press("x", b(2), t, false, () => {
      buzz("page");
      const box = [...document.querySelectorAll("#app input[type=search], #app .cx-search, #app .ls-find")].find(shown);
      const field = box?.matches("input") ? box : box?.querySelector("input");
      if (field) { field.focus({ focusVisible: true }); field.scrollIntoView?.({ block: "nearest" }); osk.open(field); } else location.hash = "#/library/all";
    });
    press("y", b(3), t, false, () => { buzz("page"); if (location.hash !== "#/library/all") location.hash = "#/library/all"; });
    press("lb", b(4), t, false, () => stepTop(-1));
    press("rb", b(5), t, false, () => stepTop(1));
    press("lt", b(6), t, true, () => stepTabs(-1));
    press("rt", b(7), t, true, () => stepTabs(1));
    press("view", b(8), t, false, () => { buzz("page"); location.hash = location.hash.startsWith("#/social") ? "#/library" : "#/social"; });
    press("home", b(16) || b(9), t, false, () => { buzz("page"); location.hash = "#/library"; });
    const sy = p.axes[3] || 0;
    if (Math.abs(sy) > 0.2) {
      padMode(true);
      const step = Math.sign(sy) * Math.pow((Math.abs(sy) - 0.2) / 0.8, 1.6) * 26;
      const box = scroller();
      if (box) box.scrollTop += step; else scrollBy(0, step);
    }
  }
  if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) startPoll();

  // After a console page is drawn, focus lands on its first tile (so a controller works straight away).
  function settle(root, fresh) {
    // (a dialog is open, the new-themes sheet showing a layout behind itself, say: focus stays in it)
    if (!fresh || typing() || document.querySelector(".ls-modal-back")) return;
    const start = root.querySelector(".cx")?.cxStart?.();
    if (start && returnKey && !start.closest(".cxg")) {
      returnKey = "";
      land(start);
    } else if (start && (start.closest(".cxg") || pads || [...(navigator.getGamepads?.() || [])].some(Boolean))) start.focus({ preventScroll: true });
  }

  // A game's achievements or leaderboard came in (launcher.js repaintSoon): only the console home's
  // info area is drawn again, not the whole page (a full rebuild hitched on a Chromebook right
  // after every pick). false: no console home is showing, so the launcher repaints as usual.
  const refresh = () => { const r = document.querySelector(".cx-row, .cx-dash"); if (!r?.isConnected || !r.cxRefresh) return false; r.cxRefresh(); return true; };
  return { on, home: (banner) => (layout() === "tiles" ? tilesHome(banner) : rowHome(banner)), grid, top, pageBack, replaceScene, settle, busy, refresh };
};
