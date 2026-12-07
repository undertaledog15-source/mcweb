// The Gardendless page: unpacks the player's own pvzge .exe into this
// browser (pvzge-file.js finds the files, install-worker.js unpacks them),
// runs the game in a frame served by sw.js, keeps a save per account
// (bridge.js) and plugs into the launcher's social layer like Minecraft's
// page does. The page is only served to signed-in accounts allowed to play.
(() => {
  const S = globalThis.LauncherSocial;
  const GF = globalThis.GardendlessFile;
  if (!S?.core || !GF) return;
  const { core, ui } = S;

  const SCOPE = GF.PLAY;
  const META_CACHE = "gardendless-meta";
  const META_URL = "/games/gardendless/__install.json";
  // An unpack that hasn't finished (closed tab, crash, out of space): loading
  // the same file again picks up where it stopped.
  const PARTIAL_URL = "/games/gardendless/__partial.json";
  const FILES_PREFIX = "gardendless-files-";
  // The newest build that changed what an install holds (patch-notes.json,
  // newGameFile): an install records it, and the site shows Update Needed
  // when a newer one comes out (launcher/builds.js).
  const INSTALL_BUILD = 1;
  const $ = (id) => document.getElementById(id);
  const GB = (n) => `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`;
  const sizeText = (n) => (n >= 1e9 ? GB(n) : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

  let meta = null;
  let unfinished = null; // {version, source, ...}: an unpack to finish, or an install that lost files
  let busy = false;
  let frame = null;
  let gameLeftFullscreen = false; // the game's settings asked for a window: no "you left fullscreen" prompt

  // ---- status line and progress bar ----
  function status(text, state = "") {
    const el = $("runtime-status");
    el.textContent = text;
    if (state) el.dataset.state = state; else delete el.dataset.state;
  }
  function progress(fraction, label) {
    $("runtime-progress").hidden = fraction === null;
    $("runtime-progress-label").hidden = !label;
    if (fraction !== null) $("runtime-progress-bar").style.width = `${Math.round(Math.min(1, fraction) * 1000) / 10}%`;
    if (label) $("runtime-progress-label").textContent = label;
  }

  // ---- service worker (serves the game frame) ----
  async function serviceWorker() {
    if (!("serviceWorker" in navigator)) {
      throw Object.assign(new Error("This browser can't run Gardendless here. Use Chrome or Edge, and not a private window."), { friendly: true });
    }
    const reg = await navigator.serviceWorker.register("/games/gardendless/sw.js", { scope: SCOPE, updateViaCache: "none" });
    const worker = reg.installing || reg.waiting || reg.active;
    if (worker && worker.state !== "activated") {
      await new Promise((resolve) => {
        const check = () => { if (worker.state === "activated" || worker.state === "redundant") resolve(); };
        worker.addEventListener("statechange", check);
        check();
      });
    }
    return reg;
  }
  async function tellServiceWorker() {
    const reg = await navigator.serviceWorker?.getRegistration(SCOPE);
    for (const w of [reg?.active, reg?.waiting, reg?.installing]) w?.postMessage("gardendless:changed");
  }

  // ---- what's installed ----
  async function readJson(url) {
    const res = await (await caches.open(META_CACHE)).match(url);
    return res ? res.json() : null;
  }
  // Sets `unfinished` too: a started unpack, or an install missing files.
  async function readMeta() {
    unfinished = null;
    try {
      const m = await readJson(META_URL);
      const part = await readJson(PARTIAL_URL);
      if (part?.cache && await caches.has(part.cache)) unfinished = part;
      if (!m?.cache || !(await caches.has(m.cache))) return null;
      const files = await caches.open(m.cache);
      // The browser may clear storage when the device runs low on space; a part-cleared install isn't one.
      let whole = (await files.keys()).length === m.files;
      for (const path of GF.REQUIRED) if (whole && !(await files.match(SCOPE + path.slice(1)))) whole = false;
      if (!whole) { unfinished ||= m; return null; }
      return m;
    } catch {
      return null;
    }
  }

  // Until readMeta has answered, the page keeps the install state it first painted (the
  // head script's guess) instead of flashing "not loaded yet".
  let checked = false;
  function paint() {
    const ready = !!meta && !busy;
    if (checked) {
      document.documentElement.classList.toggle("gd-locked", !meta);
      document.documentElement.classList.toggle("gd-ready", !!meta);
      document.documentElement.classList.toggle("gd-leftovers", !meta && !!unfinished);
    }
    $("gd-play").disabled = !ready || !core.boot;
    $("load-game-file").disabled = busy;
    $("delete-local-install").disabled = busy;
    if (meta) {
      $("gd-install-info").textContent = `Installed: Gardendless ${meta.version || "(unknown version)"}, ${meta.files.toLocaleString()} files, ${sizeText(meta.bytes)} in this browser${meta.audio === false ? " (no sound)" : ""}${meta.source ? `, from ${meta.source}` : ""}.`;
      if (!busy) status(`Gardendless${meta.version ? ` ${meta.version}` : ""} is ready to play.`, "accepted");
    } else if (!checked) {
      // (still checking)
    } else if (!busy && unfinished) {
      status(`Loading ${unfinished.source || "the game file"} didn't finish. Press LOAD GAME FILE and pick the same file again: it picks up where it stopped.`, "locked");
    } else if (!busy) {
      status("Game: not loaded yet.");
    }
    paintSave();
    const builds = globalThis.McWebBuilds?.paint("gardendless");
    if (checked && !busy) Promise.resolve(builds).then(() => globalThis.GamePage?.settle(meta ? "ready" : unfinished ? "leftovers" : "none", !!core.boot));
  }

  // ---- install ----
  const friendly = (message, more = {}) => Object.assign(new Error(message), { friendly: true }, more);
  // Out of space: what's in this browser can go with More's Remove button.
  const REMOVE_HINT = "If that keeps happening, open More at the bottom of this page and press REMOVE FROM THIS BROWSER, then load the game file again.";

  // The game's animation sheets go in at half size (install-worker.js, halve)
  // on devices that need the memory or can't show the detail: 4 GB or less, or
  // a screen 900 pixels tall or less, where the game draws them at about half
  // size anyway. That's most of what the game holds in graphics memory.
  const HALF_SHEETS = (navigator.deviceMemory || 8) <= 4 || screen.height <= 900;
  const SHEET_FROM = 256 * 256; // pixels: smaller sheets aren't worth it
  const isImport = (path) => /^\/assets\/[^/]+\/import\/.+\.json$/.test(path);
  const sheetSize = (atlases, path) => {
    const size = atlases[path.replace(/\.[^./]+$/, "")];
    return size && GF.picture(path) && size[0] * size[1] >= SHEET_FROM ? size : null;
  };

  // Fewer workers on small devices: each holds a batch plus a big picture or
  // two (4096x2048 is 32 MB unpacked). One per core: the page itself only
  // shows progress meanwhile (a two-core Chromebook got one before).
  function startWorkers(batchCount) {
    const memory = navigator.deviceMemory || 4;
    const count = Math.max(1, Math.min(memory <= 2 ? 1 : memory <= 4 ? 2 : 4, navigator.hardwareConcurrency || 2, batchCount));
    return Array.from({ length: count }, () => new Worker("/games/gardendless/install-worker.js", { type: "module" }));
  }
  // Runs batches through the workers, one batch per worker at a time.
  // `describe` turns a file into what the worker gets (see install-worker.js);
  // `each` sees every result and returns a failure to stop. A batch from the
  // download is {start, end, files}; from the cache, {files: [paths]}.
  let messageId = 0;
  async function runBatches(workers, batches, { file, cacheName, fromCache = false, describe, each }) {
    let next = 0;
    let failure = null;
    await Promise.all(workers.map(async (worker) => {
      while (next < batches.length && !failure) {
        const batch = batches[next++];
        const buffer = fromCache ? null : await file.slice(batch.start, batch.end).arrayBuffer();
        const result = await new Promise((resolve) => {
          const myId = ++messageId;
          const onMessage = (e) => { if (e.data?.id === myId) { worker.removeEventListener("message", onMessage); resolve(e.data); } };
          worker.addEventListener("message", onMessage);
          worker.onerror = (e) => resolve({ ok: false, error: `The unpacker stopped: ${e.message || "unknown error"}` });
          worker.postMessage({ id: myId, cacheName, fromCache, buffer, base: batch.start, files: batch.files.map(describe) }, buffer ? [buffer] : []);
        });
        if (!result.ok) { failure ||= result; return; }
        const stop = await each(result, batch);
        if (stop) { failure ||= stop; return; }
      }
    }));
    return failure;
  }
  const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => ({ files: list.slice(i * size, (i + 1) * size) }));

  // Animation sheets already in the cache, to half size: an install from
  // before half-size sheets, or sheets an unpack that stopped had stored. Finds
  // them in the cached import files unless `atlases` is given. A sheet already
  // halved is left as it is. Returns the change in stored bytes.
  async function halveStored(workers, cacheName, paths, atlases, label) {
    if (!atlases) {
      atlases = {};
      const imports = paths.filter(isImport);
      let done = 0;
      const failure = await runBatches(workers, chunks(imports, 64), {
        cacheName, fromCache: true,
        describe: (path) => ({ path, scan: true, store: false }),
        each: (result, batch) => { Object.assign(atlases, result.atlases); progress(0.2 * (done += batch.files.length) / imports.length, label); },
      });
      if (failure) throw friendly(failure.error);
    }
    const sheets = paths.filter((path) => sheetSize(atlases, path));
    let done = 0;
    let change = 0;
    const failure = await runBatches(workers, chunks(sheets, 4), {
      cacheName, fromCache: true,
      describe: (path) => ({ path, type: GF.contentType(path), picture: true, half: sheetSize(atlases, path) }),
      each: (result, batch) => { change += result.out - result.before; progress(0.2 + 0.8 * (done += batch.files.length) / sheets.length, label); },
    });
    if (failure) throw failure.quota ? friendly(`This browser ran out of storage space (its quota). ${REMOVE_HINT}`, { quota: true }) : friendly(failure.error);
    return change;
  }

  async function saveMeta(next) {
    const metaCache = await caches.open(META_CACHE);
    await metaCache.put(META_URL, new Response(JSON.stringify(next), { headers: { "content-type": "application/json" } }));
  }

  // An install from before half-size sheets, on a device that gets them: done
  // once, from what's in the cache (no need for the game file again).
  async function lighten() {
    if (busy || !meta?.cache || !HALF_SHEETS || meta.sheets === "half") return;
    busy = true;
    paint();
    const label = "Making the game lighter for this device. This happens once.";
    status("Making Gardendless lighter for this device…", "reading");
    progress(0, label);
    let workers = [];
    try {
      const paths = (await (await caches.open(meta.cache)).keys()).map((r) => `/${new URL(r.url).pathname.slice(SCOPE.length)}`);
      workers = startWorkers(64);
      const change = await halveStored(workers, meta.cache, paths, null, label);
      meta = { ...meta, sheets: "half", bytes: Math.max(0, meta.bytes + change) };
      await saveMeta(meta);
      await tellServiceWorker();
    } catch (error) {
      // The game still plays as it was; this runs again next time.
      if (!error?.friendly) console.error("[gardendless] making the game lighter failed", error);
      ui.toast(`Couldn't make the game lighter: ${error?.message || error}`, true);
    } finally {
      for (const w of workers) w.terminate();
      progress(null, "");
      busy = false;
      paint();
    }
  }

  async function install(file) {
    if (busy) return;
    busy = true;
    paint();
    let cacheName = null;
    const workers = [];
    const guard = (e) => { e.preventDefault(); e.returnValue = ""; };
    addEventListener("beforeunload", guard);
    try {
      status(`Reading ${file.name}…`, "reading");
      progress(0, "Looking for the game inside the file…");
      const game = await GF.open(file, (p) => progress(p * 0.03, "Looking for the game inside the file…"));
      // Sound stays out (the game plays muted here); pictures shrink to WebP
      // (about 1/8, allow 1/3), everything else stored deflated (allow 1.5x
      // its size in the .exe). For 0.14.0 that's about 200 MB of 1.2 GB.
      const keep = game.entries.filter((e) => !GF.isAudio(e.path));
      // Picking up an unpack that stopped, or mending an install that lost
      // files: the same file goes into the same cache, and only what's
      // missing is unpacked.
      const same = [unfinished, meta].find((m) => m?.cache && m.source === file.name && m.version === game.version && (m.size == null || m.size === file.size));
      cacheName = same?.cache || `${FILES_PREFIX}${String(game.version || "v").replace(/[^\w.-]/g, "")}-${file.size}`;
      const urlOf = (path) => new URL(SCOPE + path.slice(1), location.origin).pathname;
      const have = new Set((await (await caches.open(cacheName)).keys()).map((r) => new URL(r.url).pathname));
      const skipped = (same?.skipped || []).filter((p) => keep.some((e) => e.path === p));
      const work = keep.filter((e) => !have.has(urlOf(e.path)) && !skipped.includes(e.path));
      const workBytes = work.reduce((sum, e) => sum + e.length, 0);
      const need = work.reduce((sum, e) => sum + e.length * (GF.picture(e.path) ? 0.33 : 1.5), 0);
      const estimate = await navigator.storage?.estimate?.().catch(() => null);
      const free = estimate ? estimate.quota - estimate.usage : Infinity;
      // Only a note: some browsers (Brave) report far less room than they really give, so this
      // never stops a load. A load that really runs out says so (the worker's quota error).
      if (free < need + 256e6) console.warn("storage estimate says", Math.round(free / 1e6), "MB free; trying anyway");
      await serviceWorker();
      // Without "persistent" storage, a browser short on space clears a site's
      // data all at once, Minecraft worlds included. Ask (quietly: no popup).
      await navigator.storage?.persisted?.().catch(() => false)
        || await navigator.storage?.persist?.().catch(() => false);

      // Unpacks of other files or versions that never finished.
      for (const name of await caches.keys()) {
        if (name.startsWith(FILES_PREFIX) && name !== cacheName && name !== meta?.cache) await caches.delete(name);
      }
      const partial = { cache: cacheName, source: file.name, size: file.size, version: game.version, skipped };
      const savePartial = () => caches.open(META_CACHE).then((c) => c.put(PARTIAL_URL, new Response(JSON.stringify(partial), { headers: { "content-type": "application/json" } })));
      await savePartial();
      unfinished = partial;

      // Smaller batches on small devices. With half-size animation sheets, the
      // game's import files (which say which pictures are sheets) go first,
      // all of them: ones an earlier unpack stored are only read again.
      const batchSize = (navigator.deviceMemory || 4) <= 4 ? 8 * 1024 * 1024 : 24 * 1024 * 1024;
      const first = HALF_SHEETS ? keep.filter((e) => isImport(e.path)) : [];
      const firstSet = new Set(first);
      const phases = [GF.batches(first, batchSize), GF.batches(work.filter((e) => !firstSet.has(e)), batchSize)];
      const batches = phases.flat();
      const totalBytes = workBytes + first.reduce((sum, e) => sum + (have.has(urlOf(e.path)) ? e.length : 0), 0);
      let read = 0;
      let out = 0;
      const atlases = {};
      const started = performance.now();
      if (have.size) progress(0.03, `Picking up where it stopped: ${work.length.toLocaleString()} of ${keep.length.toLocaleString()} files left.`);
      // A file from the first batch, looked for now and then: if it's gone,
      // the browser cleared this site's storage, and unpacking stops.
      const sentinel = batches.length ? SCOPE + (batches[0].files.find((f) => !/\.zip$/i.test(f.path)) || batches[0].files[0]).path.slice(1) : null;
      let checked = 0;
      const cleared = async () => !!sentinel && !(await (await caches.open(cacheName)).match(sentinel));
      const describe = (f) => ({
        path: f.path, offset: f.offset, length: f.length, type: GF.contentType(f.path), pack: GF.packable(f.path), picture: GF.picture(f.path),
        scan: firstSet.has(f), store: !have.has(urlOf(f.path)), half: HALF_SHEETS ? sheetSize(atlases, f.path) : null,
      });
      const each = async (result, batch) => {
        if (++checked % 16 === 0 && await cleared()) return { cleared: true };
        out += result.out;
        Object.assign(atlases, result.atlases);
        if (result.skipped.length) { skipped.push(...result.skipped); await savePartial(); }
        read += batch.files.reduce((sum, f) => sum + f.length, 0);
        const fraction = read / totalBytes;
        const seconds = (performance.now() - started) / 1000;
        const left = fraction > 0.05 ? Math.max(1, Math.round((seconds / fraction) * (1 - fraction))) : null;
        progress(0.03 + fraction * 0.97, `Unpacking: ${Math.floor(fraction * 100)}%${left ? `, about ${left < 90 ? `${left} s` : `${Math.round(left / 60)} min`} left` : ""}. Keep this tab open.`);
        return null;
      };
      workers.push(...startWorkers(batches.length));
      let failure = null;
      for (const phase of phases) failure ||= await runBatches(workers, phase, { file, cacheName, describe, each });
      // Sheets an earlier, stopped unpack stored at full size.
      if (!failure && HALF_SHEETS && have.size) {
        out += await halveStored(workers, cacheName, [...have].map((p) => `/${p.slice(SCOPE.length)}`), atlases, "Making the game lighter for this device…");
      }
      const clearedMessage = `Your browser cleared this site's storage while unpacking, which happens when the device is low on space. Free up a few GB, then load the game file again. If you play Minecraft here, check your worlds are still there. ${REMOVE_HINT}`;
      if (failure) throw failure.cleared ? friendly(clearedMessage, { quota: true }) : failure.quota ? friendly(`This browser ran out of storage space (its quota) while unpacking. Free up disk space, then load the same file again: it picks up where it stopped. ${REMOVE_HINT}`, { quota: true }) : friendly(failure.error);
      progress(1, "Checking the unpacked files…");
      const stored = keep.length - skipped.length;
      const files = await caches.open(cacheName);
      const keys = await files.keys();
      if (await cleared() || keys.length !== stored) throw friendly(clearedMessage, { quota: true });
      // Stored sizes, for the "installed" line (sizes of files from an earlier, stopped unpack included).
      if (have.size) {
        out = 0;
        for (const r of keys) {
          const h = (await files.match(r))?.headers;
          out += Number(h?.get("x-gd-stored") || h?.get("x-gd-size") || 0);
        }
      }

      // sw.js answers sound, and the skipped sound archives, with silence.
      const fresh = { version: game.version, build: INSTALL_BUILD, cache: cacheName, files: stored, bytes: out, audio: false, sheets: HALF_SHEETS ? "half" : "full", skipped, source: file.name, size: file.size, installed: Date.now() };
      await saveMeta(fresh);
      await (await caches.open(META_CACHE)).delete(PARTIAL_URL);
      for (const name of await caches.keys()) if (name.startsWith(FILES_PREFIX) && name !== cacheName) await caches.delete(name);
      cacheName = null;
      unfinished = null;
      await tellServiceWorker();
      meta = fresh;
      progress(null, "");
      ui.toast(`Gardendless${fresh.version ? ` ${fresh.version}` : ""} is ready. Press PLAY.`);
    } catch (error) {
      progress(null, "");
      if (!error?.friendly) console.error("[gardendless] install failed", error);
      // What was unpacked stays: loading the same file again picks up from there.
      meta = await readMeta();
      busy = false;
      paint(); // shows the installed game, if any, then the error below it
      status(error?.friendly ? error.message : `Couldn't load the game: ${error?.message || error}`, "locked");
      if (error?.quota && (meta || unfinished)) $("gd-more").open = true;
      return;
    } finally {
      for (const w of workers) w.terminate();
      removeEventListener("beforeunload", guard);
    }
    busy = false;
    paint();
  }

  async function removeInstall() {
    if (busy || !(meta || unfinished)) return;
    if (!confirm("Remove Gardendless from this browser? Your save stays, and you can load the game file again later.")) return;
    busy = true;
    paint();
    try {
      const metaCache = await caches.open(META_CACHE);
      await metaCache.delete(META_URL);
      await metaCache.delete(PARTIAL_URL);
      for (const name of await caches.keys()) if (name.startsWith(FILES_PREFIX)) await caches.delete(name);
      await tellServiceWorker();
      meta = null;
      unfinished = null;
    } finally {
      busy = false;
      paint();
    }
  }

  // ---- saves (bridge.js keeps them under this prefix) ----
  const savePrefix = () => (core.boot?.me?.id ? `gardendless:${core.boot.me.id}:` : null);
  function saveItems() {
    const prefix = savePrefix();
    const items = {};
    if (!prefix) return items;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) items[key.slice(prefix.length)] = localStorage.getItem(key);
    }
    return items;
  }
  function paintSave() {
    const el = $("gd-save-status");
    if (!el || !savePrefix()) return;
    const items = saveItems();
    const size = Object.entries(items).reduce((sum, [k, v]) => sum + (k.length + (v || "").length) * 2, 0);
    el.textContent = Object.keys(items).length
      ? `Your save is on this device (${sizeText(size)}). It belongs to ${core.boot.me.name}; other accounts here have their own.`
      : "No save yet. It starts the first time you play.";
    $("gd-save-export").disabled = !Object.keys(items).length;
    $("gd-save-import").disabled = !!frame;
  }
  function exportSave() {
    const items = saveItems();
    if (!Object.keys(items).length) return;
    const body = JSON.stringify({ format: "gardendless-save", version: 1, exported: new Date().toISOString(), game: meta?.version || null, items }, null, 1);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([body], { type: "application/json" }));
    a.download = `gardendless-save-${core.boot.me.name}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }
  async function importSave(file) {
    const prefix = savePrefix();
    if (!prefix || frame) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { data = null; }
    const items = data?.format === "gardendless-save" && data.items && typeof data.items === "object" ? data.items : null;
    if (!items || !Object.keys(items).length || Object.entries(items).some(([k, v]) => typeof v !== "string" || !k || k.length > 200)) {
      ui.toast("That file isn't a Gardendless save backup.", true);
      return;
    }
    if (!confirm(`Replace your Gardendless save on this device with the backup from ${data.exported ? new Date(data.exported).toLocaleString() : "that file"}?`)) return;
    const before = saveItems();
    const write = (set) => {
      for (const key of Object.keys(saveItems())) localStorage.removeItem(prefix + key);
      for (const [k, v] of Object.entries(set)) localStorage.setItem(prefix + k, v);
    };
    try {
      write(items);
      ui.toast("Save restored.");
    } catch {
      write(before);
      ui.toast("Couldn't restore that save: this browser is out of storage space. Your old save is unchanged.", true);
    }
    paintSave();
  }

  // ---- playing ----
  const fullscreenReturn = $("fullscreen-return");
  const windowQuit = $("gd-window-quit");
  const inFullscreen = () => !!document.fullscreenElement;
  async function enterFullscreen() {
    if (globalThis.LauncherShell) return globalThis.LauncherShell.fullscreen(); // (the same on every game page)
    if (!inFullscreen() && document.documentElement.requestFullscreen) {
      // Some browsers never settle the request; play on in a window then.
      await Promise.race([
        document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
    // Esc reaches the game (its pause menu); holding Esc still leaves fullscreen.
    if (inFullscreen()) navigator.keyboard?.lock?.(["Escape"]).catch(() => {});
  }

  // The social hotkey works while the game has the keyboard: the frame's key
  // events are handed to this page, where ui.js listens. bridge.js hooks the
  // frame as its first script, so this runs before the game's own listeners
  // and while the game loads; the frame's load event is a fallback.
  const editable = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""));
  function forwardKey(e) {
    if (e.type === "keydown" && !editable(e.target)) ui.noteKey?.(e);
    if (e.code !== core.pref("hotkey") || editable(e.target)) return;
    const copy = new KeyboardEvent(e.type, {
      key: e.key, code: e.code, repeat: e.repeat, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, shiftKey: e.shiftKey,
      bubbles: true, cancelable: true,
    });
    window.dispatchEvent(copy);
    if (copy.defaultPrevented) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  // Keyed by document: the frame's window object stays the same across loads.
  const hookedDocs = new WeakSet();
  function hookKeys(win) {
    if (!win?.document || hookedDocs.has(win.document)) return;
    hookedDocs.add(win.document);
    win.addEventListener("keydown", core.quickRedirect, true);
    win.addEventListener("keydown", forwardKey, true);
    win.addEventListener("keyup", forwardKey, true);
  }
  function hookFrame() {
    if (!frame?.contentWindow) return;
    hookKeys(frame.contentWindow);
    frame.focus();
  }

  async function play() {
    if (!meta || busy || frame || !core.boot?.me?.id) return;
    const fullscreen = enterFullscreen(); // first, while the click still counts
    try {
      await serviceWorker();
    } catch (error) {
      if (inFullscreen()) document.exitFullscreen().catch(() => {});
      status(error.message, "locked");
      return;
    }
    globalThis.GardendlessHost = {
      storagePrefix: savePrefix(),
      playerName: core.boot.me.name,
      quit: () => stop(),
      hookKeys,
      // The game's own fullscreen setting.
      fullscreen: async (on) => {
        if (on) { await enterFullscreen(); return; }
        if (!inFullscreen()) return;
        gameLeftFullscreen = true;
        await document.exitFullscreen().catch(() => {});
      },
      isFullscreen: () => inFullscreen(),
    };
    document.body.dataset.gameActive = "true";
    document.body.style.overflow = "hidden";
    $("dev-shell").hidden = true;
    $("gd-stage").hidden = false;
    frame = document.createElement("iframe");
    frame.title = "PvZ2 Gardendless";
    frame.allow = "fullscreen; autoplay; gamepad; clipboard-write";
    frame.src = SCOPE;
    frame.addEventListener("load", hookFrame);
    $("gd-stage").append(frame);
    await fullscreen;
    windowQuit.hidden = inFullscreen();
    frame.focus();
    core.sync();
  }

  function stop() {
    if (!frame) return;
    frame.remove();
    frame = null;
    delete globalThis.GardendlessHost;
    navigator.keyboard?.unlock?.();
    if (inFullscreen()) document.exitFullscreen().catch(() => {});
    fullscreenReturn.hidden = true;
    windowQuit.hidden = true;
    $("gd-stage").hidden = true;
    $("dev-shell").hidden = false;
    delete document.body.dataset.gameActive;
    document.body.style.overflow = "";
    paint();
    core.sync();
  }

  document.addEventListener("fullscreenchange", () => {
    if (!frame) return;
    if (inFullscreen()) { fullscreenReturn.hidden = true; windowQuit.hidden = true; frame.focus(); return; }
    navigator.keyboard?.unlock?.();
    if (gameLeftFullscreen) {
      gameLeftFullscreen = false;
      windowQuit.hidden = false;
      frame.focus();
      return;
    }
    fullscreenReturn.hidden = false;
    $("fullscreen-return-button").focus();
  });
  $("fullscreen-return-button").addEventListener("click", async () => {
    await enterFullscreen();
    if (inFullscreen()) fullscreenReturn.hidden = true;
  });
  $("fullscreen-return-dismiss").addEventListener("click", () => {
    fullscreenReturn.hidden = true;
    windowQuit.hidden = false;
    frame?.focus();
  });
  $("fullscreen-return-quit").addEventListener("click", stop);
  windowQuit.addEventListener("click", stop);

  async function screenshot() {
    const canvas = frame?.contentDocument?.getElementById("GameCanvas");
    if (!canvas) return "Start the game to take a screenshot.";
    await new Promise((resolve) => frame.contentWindow.requestAnimationFrame(resolve));
    // WebGL canvases can read back blank; check a small copy first.
    const test = document.createElement("canvas");
    test.width = 64;
    test.height = Math.max(1, Math.round((64 * canvas.height) / Math.max(1, canvas.width)));
    const ctx = test.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, test.width, test.height);
    const px = ctx.getImageData(0, 0, test.width, test.height).data;
    let lit = false;
    for (let i = 0; i < px.length && !lit; i += 4) lit = px[i] + px[i + 1] + px[i + 2] > 24;
    if (!lit) return "The screenshot came out blank. Take one with your device's screenshot key instead, then send it with ＋.";
    return { source: canvas, width: canvas.width, height: canvas.height };
  }

  core.game = {
    id: "gardendless",
    presence: () => ({ playing: !!frame }),
    screenshot,
    hotkeyBlocked: () => false,
    onHide: () => frame?.focus(),
  };

  // ---- page wiring ----
  const fileInput = $("game-file-input");
  const pick = () => { if (!busy) { fileInput.value = ""; fileInput.click(); } };
  $("load-game-file").addEventListener("click", pick);
  fileInput.addEventListener("change", () => { if (fileInput.files?.[0]) install(fileInput.files[0]); });
  $("gd-play").addEventListener("click", play);
  $("delete-local-install").addEventListener("click", removeInstall);
  $("gd-save-export").addEventListener("click", exportSave);
  const saveInput = $("gd-save-input");
  $("gd-save-import").addEventListener("click", () => { saveInput.value = ""; saveInput.click(); });
  saveInput.addEventListener("change", () => { if (saveInput.files?.[0]) importSave(saveInput.files[0]); });
  addEventListener("storage", paintSave);

  // The admin's announcement banner, above the steps.
  function paintBanner() {
    const el = $("site-banner");
    const text = core.boot?.site?.gameBanners?.["gardendless"] || core.boot?.site?.banner || ""; // (this game's own banner replaces the main one here)
    el.hidden = !text;
    el.querySelector(".lx-banner-text").textContent = text;
  }
  function paintHotkey() {
    const key = core.pref?.("hotkey");
    if (key && core.keyLabel) $("gd-hotkey").textContent = core.keyLabel(key);
  }
  core.on("boot", () => { paintBanner(); paintHotkey(); paint(); });
  core.on("signedout", () => location.replace("/"));

  async function startUp() {
    ui.mount(null, { mode: "overlay" });
    paint();
    meta = await readMeta();
    checked = true;
    paint();
    let ok = false;
    try { ok = await core.start(); } catch (e) { ui.toast(e.message, true); return; }
    if (!ok) { location.replace("/"); return; }
    paintBanner();
    paintHotkey();
    paint();
    // Register early so the frame is served from the first Play.
    if (meta) serviceWorker().catch(() => {});
    await lighten();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startUp);
  else startUp();
})();
