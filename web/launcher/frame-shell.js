// Runs first inside every game frame, before the engine. It does only what has
// to be set up before the engine starts:
//  - keeps a list of the game's audio outputs, so the page can silence them
//    while the social overlay is open;
//  - "lower settings" (launcher/gameshell.js asks the player): the engine sees
//    a smaller devicePixelRatio, so it draws fewer pixels;
//  - key remaps from the Controls panel;
//  - passes the frame's errors to the page.
(() => {
  "use strict";
  if (globalThis.LauncherFrame) return;
  const game = (location.pathname.match(/^\/games\/([\w-]+)\//) || [])[1] || "";
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

  // Capture before game key remaps and engine input handlers.
  if (parent !== globalThis) addEventListener("keydown", (event) => {
    if (!event.shiftKey) return;
    try { parent.LauncherSocial?.core?.quickRedirect(event); } catch { /* cross-origin embed */ }
  }, true);

  // ---- sound ----
  const contexts = new Set();
  const paused = new Set();
  let muted = false;
  for (const name of ["AudioContext", "webkitAudioContext"]) {
    const Real = globalThis[name];
    if (!Real) continue;
    globalThis[name] = class extends Real {
      constructor(...args) {
        super(...args);
        contexts.add(this);
        // (an engine that resumes its sound while muted, say on a click, is put back)
        this.addEventListener?.("statechange", () => { if (muted && this.state === "running") { paused.add(this); this.suspend().catch(() => {}); } });
      }
    };
  }
  const media = new Set();
  function mute(on) {
    muted = on;
    if (on) {
      for (const c of contexts) if (c.state === "running") { paused.add(c); c.suspend().catch(() => {}); }
      for (const el of document.querySelectorAll("audio, video")) if (!el.muted) { el.muted = true; media.add(el); }
    } else {
      for (const c of paused) c.resume?.().catch(() => {});
      paused.clear();
      for (const el of media) el.muted = false;
      media.clear();
    }
  }

  // ---- lower settings ----
  const low = read(`lx-quality:${game}`) === "low";
  if (low) {
    try {
      const real = globalThis.devicePixelRatio || 1;
      const scaled = Math.max(0.5, Math.min(1, real) * 0.7);
      Object.defineProperty(globalThis, "devicePixelRatio", { configurable: true, get: () => scaled });
    } catch {}
  }

  // ---- key remaps: "From>To,From>To" per game, from the account's prefs (gameshell.js keeps it here) ----
  const KEY_OF = (code) => {
    if (/^Key[A-Z]$/.test(code)) return [code[3].toLowerCase(), code.charCodeAt(3)];
    if (/^Digit\d$/.test(code)) return [code[5], code.charCodeAt(5)];
    const f = /^F(\d{1,2})$/.exec(code);
    if (f) return [code, 111 + Number(f[1])];
    return {
      Space: [" ", 32], Escape: ["Escape", 27], Tab: ["Tab", 9], Enter: ["Enter", 13], Backspace: ["Backspace", 8], Delete: ["Delete", 46], Insert: ["Insert", 45],
      Home: ["Home", 36], End: ["End", 35], PageUp: ["PageUp", 33], PageDown: ["PageDown", 34],
      ShiftLeft: ["Shift", 16], ShiftRight: ["Shift", 16], ControlLeft: ["Control", 17], ControlRight: ["Control", 17], AltLeft: ["Alt", 18],
      ArrowUp: ["ArrowUp", 38], ArrowDown: ["ArrowDown", 40], ArrowLeft: ["ArrowLeft", 37], ArrowRight: ["ArrowRight", 39],
      Minus: ["-", 189], Equal: ["=", 187], Comma: [",", 188], Period: [".", 190], Slash: ["/", 191], Semicolon: [";", 186], Quote: ["'", 222], Backquote: ["`", 192],
    }[code] || null;
  };
  let map = {};
  function setRemaps(text) {
    map = {};
    for (const pair of String(text || "").split(",")) {
      const [from, to] = pair.split(">");
      if (from && to && KEY_OF(to)) map[from] = to;
    }
  }
  setRemaps(read(`lx-remap:${game}`));
  const ours = new WeakSet();
  function remap(e) {
    const to = map[e.code];
    if (!to || ours.has(e) || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName || ""))) return; // (typing stays typing)
    const [key, keyCode] = KEY_OF(to);
    e.preventDefault();
    e.stopImmediatePropagation();
    const copy = new KeyboardEvent(e.type, { key, code: to, repeat: e.repeat, shiftKey: e.shiftKey, altKey: e.altKey, bubbles: true, cancelable: true });
    for (const k of ["keyCode", "which"]) Object.defineProperty(copy, k, { get: () => keyCode });
    ours.add(copy);
    (t?.dispatchEvent ? t : window).dispatchEvent(copy);
  }
  addEventListener("keydown", remap, true);
  addEventListener("keyup", remap, true);

  // ---- errors ----
  const shell = () => { try { return parent !== self ? parent.LauncherShell : globalThis.LauncherShell; } catch { return null; } };
  addEventListener("error", (e) => { if (e.message) shell()?.frameError(e.message, e.filename, e.lineno); });
  addEventListener("unhandledrejection", (e) => shell()?.frameError(String(e.reason?.message || e.reason), "", 0));

  globalThis.LauncherFrame = { mute, setRemaps, low, contexts };
})();
