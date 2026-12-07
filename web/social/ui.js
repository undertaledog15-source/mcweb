// Launcher social UI (Discord-style): server rail, DMs and group DMs,
// friends, channels, chat, member list and voice. One component, two homes:
//   LauncherSocial.ui.mount(el, {mode: "page"})   the launcher's Social page
//   LauncherSocial.ui.mount(null, {mode: "overlay"}) a hotkey popup in a game
(() => {
  const S = (globalThis.LauncherSocial ||= {});
  if (S.ui) return;
  const core = S.core;
  const voice = S.voice;

  // Server permission bits (same as server/perms.js).
  const P = {
    VIEW_CHANNEL: 1, SEND_MESSAGES: 2, READ_HISTORY: 4, ATTACH_FILES: 8, ADD_REACTIONS: 16, MENTION_EVERYONE: 32,
    MANAGE_MESSAGES: 64, CREATE_INVITE: 128, CHANGE_NICKNAME: 256, MANAGE_NICKNAMES: 512, KICK_MEMBERS: 1024,
    BAN_MEMBERS: 2048, MANAGE_CHANNELS: 4096, MANAGE_ROLES: 8192, MANAGE_SERVER: 16384, ADMINISTRATOR: 32768,
    CONNECT: 65536, SPEAK: 131072, MUTE_MEMBERS: 262144,
  };
  const has = (perms, bit) => (perms & bit) === bit;
  // Games with banner art in /launcher/art/ (the same list as the launcher's).
  const GAME_ART = new Set(["minecraft", "terraria", "gettingoverit", "btd6", "stickfight", "amongus", "gardendless", "stardew", "brotato", "escapists2", "peak"]);
  const ic = (name, size) => S.icon(name, size);
  const emo = S.emoji;
  const STATUS_LABEL = { online: "Online", away: "Away", dnd: "Do Not Disturb", invisible: "Invisible", offline: "Offline" };
  const STATUS_HINT = {
    online: "Friends see you're on and can join your game",
    away: "Shows you're away; nobody can join",
    dnd: "No pop-ups; nobody can join",
    invisible: "Look offline; you can still chat and play",
  };

  // ---- DOM helpers ----
  function h(tag, props, ...kids) {
    const [name, ...classes] = tag.split(".");
    const n = document.createElement(name || "div");
    if (classes.length) n.className = classes.join(" ");
    if (props) {
      for (const [k, val] of Object.entries(props)) {
        if (val == null || val === false) continue;
        if (k === "class") n.className += (n.className ? " " : "") + val;
        else if (k === "style" && typeof val === "object") Object.assign(n.style, val);
        else if (k.startsWith("on")) n.addEventListener(k.slice(2), val);
        else if (k === "text") { if (val instanceof Node) n.replaceChildren(val); else n.textContent = val; }
        else if (k in n && k !== "list") n[k] = val;
        else n.setAttribute(k, val === true ? "" : val);
      }
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid instanceof Node ? kid : String(kid));
    return n;
  }
  // Redraws build every element new, and a new list starts at the top. This
  // notes how far each list inside `root` is scrolled (named by its place:
  // tag and first class, up to `root`) and the returned function puts each
  // one back on the redrawn list in the same place. keep(key) picks which.
  const scrolledIn = new WeakMap(); // root -> elements inside it seen scrolling
  function keepScrolls(root, keep = () => true) {
    const place = (el) => {
      let key = "";
      for (let n = el; n && n !== root; n = n.parentElement) {
        const name = n.tagName + (n.classList[0] ? "." + n.classList[0] : "");
        let i = 0;
        for (let s = n.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === n.tagName && s.classList[0] === n.classList[0]) i++;
        key = name + (i ? ":" + i : "") + (key ? ">" + key : "");
      }
      return key;
    };
    const saved = [];
    // Only the elements that have scrolled since `root` was first looked at are checked (scroll
    // events, caught on the way down), not every element of the page each redraw; the first
    // time, everything is.
    let look = scrolledIn.get(root);
    if (!look) {
      look = new Set();
      scrolledIn.set(root, look);
      root.addEventListener("scroll", (e) => { if (e.target instanceof Element) look.add(e.target); }, { capture: true, passive: true });
      for (const el of root.querySelectorAll("*")) if (el.scrollTop > 0 || el.scrollLeft > 0) look.add(el);
    }
    for (const el of look) {
      if (!el.isConnected || !root.contains(el)) { look.delete(el); continue; }
      if (el.scrollTop > 0 || el.scrollLeft > 0) { const k = place(el); if (keep(k)) saved.push([k, el.scrollTop, el.scrollLeft]); }
      else look.delete(el);
    }
    if (!saved.length) return () => {};
    return () => {
      const want = new Map(saved.map(([k, t, l]) => [k, [t, l]]));
      // (every place on the way to a saved list, so the walk only goes down those paths)
      const paths = new Set();
      for (const k of want.keys()) for (let i = k.indexOf(">"); i > 0; i = k.indexOf(">", i + 1)) paths.add(k.slice(0, i));
      // Keys are built going down, a count per name among each element's children: the same names
      // place() gives, without walking back up and along the siblings for every child (that made
      // a long chat's redraw slow on a Chromebook).
      const found = [];
      const walk = (el, above) => {
        const seen = new Map();
        for (const kid of el.children) {
          const name = kid.tagName + (kid.classList[0] ? "." + kid.classList[0] : "");
          const i = seen.get(name) || 0;
          seen.set(name, i + 1);
          const k = (above ? above + ">" : "") + name + (i ? ":" + i : "");
          const at = want.get(k);
          if (at) { found.push([kid, at]); want.delete(k); }
          if (!want.size) return;
          if (paths.has(k)) walk(kid, k);
        }
      };
      walk(root, "");
      // (all the writes together, after the reads: one layout, not one per list)
      for (const [kid, [t, l]] of found) { if (kid.scrollTop !== t) kid.scrollTop = t; if (kid.scrollLeft !== l) kid.scrollLeft = l; }
    };
  }
  const btn = (cls, label, onclick, title, extra = {}) => h("button." + cls, { type: "button", title, "aria-label": title || undefined, ...extra, onclick: (e) => { e.stopPropagation(); onclick(e); } }, label);
  // Clickable rows that aren't <button>s (they hold buttons of their own) are
  // still reachable by keyboard: Tab to them, Enter or Space clicks (keyClick).
  // fk names the row so render() can focus it again after a redraw.
  const rowKeys = (fk) => ({ role: "button", tabindex: 0, "data-fk": fk });
  const keyClick = (e) => {
    if ((e.key === "Enter" || e.key === " ") && !e.repeat && e.target instanceof Element && e.target.matches('[role="button"]:not(button)')) { e.preventDefault(); e.target.click(); }
  };

  // ---- drag to reorder ----
  // Rows marked data-drag inside `box` can be dragged: with a mouse or pen
  // after a few pixels, by touch after holding still a moment (a quick swipe
  // still scrolls). accepts(dragged, over) says where it may go: "edge"
  // (before or after `over`), "into" (onto a group header) or false;
  // drop(dragged, over, where) applies the move. The dragged row follows the
  // pointer, and the social panel waits to redraw until the drag ends.
  // onStart(dragged) runs as the drag begins (e.g. to fold the list).
  function sortable(box, { accepts, drop, onStart, onEnd, scroller }) {
    box.addEventListener("pointerdown", (down) => {
      if (down.button !== 0 || ui.dragging || down.target.closest("button, input, textarea, a, select")) return;
      const src = down.target.closest("[data-drag]");
      if (!src || !box.contains(src)) return;
      const touch = down.pointerType === "touch";
      const scrollBox = scroller || box;
      const grab = down.clientY - src.getBoundingClientRect().top;
      let started = false, over = null, where = null, lastY = down.clientY, timer = 0, raf = 0;
      const unmark = () => over?.classList.remove("ls-drop-before", "ls-drop-after", "ls-drop-into");
      const place = () => {
        src.style.transform = "";
        src.style.transform = `translateY(${Math.round((lastY - grab - src.getBoundingClientRect().top) / (src.currentCSSZoom || 1))}px)`;
        unmark();
        over = null;
        where = null;
        for (const el of box.querySelectorAll("[data-drag]")) {
          if (el === src || el.offsetParent === null) continue;
          const r = el.getBoundingClientRect();
          if (lastY < r.top || lastY >= r.bottom) continue;
          const ok = accepts(src, el);
          if (ok === "into") where = "into";
          else if (ok === "edge") where = lastY < r.top + r.height / 2 ? "before" : "after";
          if (where) { over = el; el.classList.add("ls-drop-" + where); }
          break;
        }
      };
      // Near the top or bottom edge, the list scrolls.
      const edgeScroll = () => {
        const r = scrollBox.getBoundingClientRect();
        const v = lastY < r.top + 40 ? -9 : lastY > r.bottom - 40 ? 9 : 0;
        if (v) { scrollBox.scrollTop += v; place(); }
        raf = requestAnimationFrame(edgeScroll);
      };
      const begin = () => {
        started = true;
        ui.dragging = true;
        onStart?.(src);
        src.classList.add("ls-drag-src");
        box.classList.add("ls-sorting");
        document.documentElement.classList.add("ls-dragging");
        if (touch) navigator.vibrate?.(12);
        place();
        raf = requestAnimationFrame(edgeScroll);
      };
      const move = (e) => {
        lastY = e.clientY;
        if (!started) {
          const far = Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > (touch ? 10 : 5);
          if (touch) { if (far) end(true); return; } // moved before the hold: a scroll
          if (!far) return;
          begin();
        }
        e.preventDefault();
        place();
      };
      const stopScroll = (e) => { if (started) e.preventDefault(); };
      const noMenu = (e) => e.preventDefault();
      const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(true); } };
      const up = () => end(false);
      const cancel = () => end(true);
      function end(cancelled) {
        clearTimeout(timer);
        cancelAnimationFrame(raf);
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", cancel);
        removeEventListener("keydown", key, true);
        removeEventListener("touchmove", stopScroll);
        removeEventListener("contextmenu", noMenu);
        if (!started) return;
        const target = over;
        const at = where;
        unmark();
        src.style.transform = "";
        src.classList.remove("ls-drag-src");
        box.classList.remove("ls-sorting");
        document.documentElement.classList.remove("ls-dragging");
        // The click that ends a drag isn't a click on the row under it.
        const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
        addEventListener("click", swallow, true);
        setTimeout(() => removeEventListener("click", swallow, true), 0);
        ui.dragging = false;
        onEnd?.(src);
        if (!cancelled && target) drop(src, target, at);
        if (ui.renderAfterDrag) { ui.renderAfterDrag = false; renderSoon(); }
      }
      addEventListener("pointermove", move, { passive: false });
      addEventListener("pointerup", up);
      addEventListener("pointercancel", cancel);
      addEventListener("keydown", key, true);
      addEventListener("touchmove", stopScroll, { passive: false });
      if (touch) {
        addEventListener("contextmenu", noMenu);
        timer = setTimeout(begin, 380);
      }
    });
  }

  // A friendly "nothing here yet": an icon, a title, a hint and maybe one button ([label, onclick]).
  function emptyState(icon, title, hint, action) {
    return h("div.ls-empty-state", null, h("div.ls-empty-art", null, ic(icon, 30)), h("b", { text: title }), h("div.ls-sub", { text: hint }),
      action ? btn("ls-btn.small", action[0], action[1]) : null);
  }
  const hue =(name) => [...String(name || "?")].reduce((x, c) => (x * 31 + c.charCodeAt(0)) % 360, 7);
  // A picture that couldn't be loaded (gone, or the link changed): its letter is shown instead from then on.
  const badAvatars = new Set();
  function avatar(who, size, status, speaking, speakKey) {
    const wrap = h("div.ls-av" + (speaking ? ".speaking" : ""), { style: { width: size + "px", height: size + "px" } });
    if (speakKey) wrap.dataset.vspeak = speakKey; // speaking rings update in place (see "voice-speaking")
    // The letter is always there, and a picture lies over it: until the picture is
    // in (or if it never comes) the face is the letter, never a blank or broken box.
    wrap.append(h("div.ls-av-letter", {
      style: { background: `hsl(${hue(who?.name)} 45% 42%)`, fontSize: Math.round(size * 0.44) + "px" },
      text: String(who?.name || "?")[0].toUpperCase(),
    }));
    const src = who?.avatar;
    if (src && !badAvatars.has(src)) {
      const img = h("img", { src, alt: "", decoding: "async", style: { position: "absolute", inset: "0" } });
      img.addEventListener("error", () => { badAvatars.add(src); img.remove(); }, { once: true });
      wrap.append(img);
    }
    if (status) wrap.append(statusDot(status, size, (who?.name || "?") + "|" + size));
    return wrap;
  }
  // A group chat's picture: two of its people, overlapped (one letter when there's only one).
  function groupAvatar(p, size) {
    const [a, b] = p?.members || [];
    if (!a || !b) return avatar({ name: p?.name }, size);
    const s = Math.round(size * 0.64);
    return h("div.ls-av.ls-av-group", { style: { width: size + "px", height: size + "px" } }, avatar(a, s), avatar(b, s));
  }
  function serverIcon(s, size) {
    if (s.icon) return h("img.ls-sicon", { src: s.icon, alt: "", style: { width: size + "px", height: size + "px" } });
    const initials = s.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 3);
    return h("div.ls-sicon.ls-sicon-text", { style: { width: size + "px", height: size + "px", background: `hsl(${hue(s.name)} 35% 32%)` } }, initials);
  }
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dayLabel = (t) => {
    const d = new Date(t);
    const today = new Date();
    const y = new Date(Date.now() - 86_400_000);
    if (d.toDateString() === today.toDateString()) return "Today";
    if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
  };
  const meName = () => core.data?.me?.name;
  // A red count: "99+" past 99 (the exact number is in its tooltip), so a busy chat never stretches a row.
  const pill = (n, cls = "") => h("span.ls-pill" + cls, { text: n > 99 ? "99+" : String(n), title: n > 99 ? n.toLocaleString() : undefined });
  // Redraws build every element new, so a little arrival (a count bouncing, a call tile
  // scaling in) would play on every redraw. This notes when each one last changed (sig): it
  // plays only then, and a redraw part-way through carries it on rather than restarting it.
  const changes = new Map();
  function changedLately(key, sig, dur, quiet) {
    const now = performance.now();
    const was = changes.get(key);
    if (!was || was[0] !== sig) changes.set(key, [sig, quiet ? -1e9 : now]);
    const t = now - changes.get(key)[1];
    return t < dur ? t : -1;
  }
  function arriving(el, t, cls) {
    if (t < 0) return el;
    el.classList.add(cls);
    if (t > 0) el.style.animationDelay = -Math.round(t) + "ms";
    return el;
  }

  // ---- presence: indicators, lines, rich presence, live timers ----
  // One timer for every "12:34 elapsed" and "Away · 12m" on the page: once a second it
  // changes the words of the ones still showing (text only, never a redraw), and it
  // stops when none are left. A custom status that runs out redraws once.
  const liveEls = new Set();
  let liveTimer = 0;
  function liveTick() {
    if (document.hidden) return;
    const now = core.now();
    let expired = false;
    for (const el of liveEls) {
      // (a part built just before it's put on the page isn't gone: only one missing three times over)
      if (!el.isConnected) { if (++el._gone > 2) liveEls.delete(el); continue; }
      el._gone = 0;
      if (el._until) { if (now >= el._until) { expired = true; liveEls.delete(el); } continue; }
      const t = el._fmt(Math.max(0, now - el._since));
      if (el.textContent !== t) el.textContent = t;
    }
    if (expired && core.data) core.emit("state", core.data);
    if (!liveEls.size) { clearInterval(liveTimer); liveTimer = 0; }
  }
  function track(el) {
    el._gone = 0;
    liveEls.add(el);
    if (!liveTimer) liveTimer = setInterval(liveTick, 1000);
    return el;
  }
  const pad2 = (n) => String(n).padStart(2, "0");
  // Elapsed, Discord style: 4:05, 12:34, 1:02:33.
  const clockText = (ms) => {
    const s = Math.floor(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
    return hh ? `${hh}:${pad2(mm)}:${pad2(ss)}` : `${mm}:${pad2(ss)}`;
  };
  // Short: <1m, 12m, 1h 5m, 2d.
  const shortText = (ms) => {
    const m = Math.floor(ms / 60_000);
    return m < 1 ? "<1m" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${Math.floor(m / 1440)}d`;
  };
  /** A span whose words count up from `t` in place (fmt "clock" or "short"). */
  function since(t, fmt = "clock", cls = "") {
    const f = fmt === "short" ? shortText : clockText;
    const el = h("span.ls-elapsed" + cls, { text: f(Math.max(0, core.now() - t)) });
    el._since = t;
    el._fmt = f;
    return track(el);
  }
  /** Marks an element that shows a custom status, so the timer redraws when it runs out. */
  const expires = (el, until) => { if (until) { el._until = until; track(el); } return el; };

  // Game icons: the launcher's app icons (/launcher/logos), a letter tile without one.
  const ICON_ART = new Set([...GAME_ART, "fnaf1", "fnaf2", "fnaf3", "fnaf4", "fnaf4he", "fnafworld", "fnafsl", "fnafucn", "fnafcollection", "angrybirds", "angrybirdsspace", "angrybirdsstarwars", "angrybirdsstarwars2", "angrybirdsgo", "angrybirdscollection", "balatro", "landlord", "badpiggies", "guitarhero", "domekeeper", "cookieclicker", "henrystickmin", "blackjack", "holdem", "roblox", "roulette", "casinocollection"]);
  // (bumped when a game's icon changes, so browsers drop the old one: keep in step with launcher.js ART_V)
  const ICON_V = { casinocollection: 2, roblox: 2, fnaf1: 2, fnaf2: 2, fnaf3: 2, fnaf4: 2, fnaf4he: 2, fnafworld: 2, fnafsl: 2, fnafucn: 2, fnafcollection: 2, stardew: 3, terraria: 2, brotato: 2, minecraft: 3, balatro: 2 };
  /** A game art id's icon picture, with its version. */
  S.iconUrl = (art) => `/launcher/logos/${art}-icon.webp${ICON_V[art] ? "?v=" + ICON_V[art] : ""}`;
  const badIcons = new Set();
  function gameIcon(id, size) {
    const game = core.boot?.games?.find((g) => g.id === id);
    const art = game?.art || "";
    const name = core.gameName(id);
    const box = h("span.ls-gicon", { style: { width: size + "px", height: size + "px", borderRadius: `calc(${Math.max(3, Math.round(size * 0.24))}px * var(--sq, 1))` }, title: name });
    const letter = () => h("span.ls-gicon-letter", { text: (name || "?")[0].toUpperCase(), style: { background: `hsl(${hue(name)} 38% 34%)`, fontSize: Math.round(size * 0.5) + "px" } });
    const src = ICON_ART.has(art) ? S.iconUrl(art) : null;
    if (src && !badIcons.has(src)) {
      const img = h("img", { src, alt: "", decoding: "async", draggable: false });
      img.addEventListener("error", () => { badIcons.add(src); img.replaceWith(letter()); }, { once: true });
      box.append(img);
    } else box.append(letter());
    return box;
  }

  // The status indicator: a shape as well as a colour (online a dot, away a moon, do not
  // disturb a dot with a bar, offline a ring), sized in whole pixels for its avatar so it
  // stays crisp, and cut out of the avatar by a ring of what it sits on (social.css).
  function dotGeom(size) {
    const ring = size < 28 ? 2 : size < 60 ? 3 : size < 100 ? 4 : 5;
    const inner = Math.max(6, Math.min(24, Math.round(size * (size < 60 ? 0.3 : 0.24))));
    const total = inner + ring * 2;
    // (its middle on the avatar's edge, down and to the right)
    const off = Math.max(-2, Math.round(size * 0.146 - total / 2));
    return { total, ring, off };
  }
  // A status that changed swaps once (the old shape shrinks away as the new one pops in),
  // never on a redraw: noted per person and size, played only within its first moments.
  const DOT_SWAP = 320;
  const dotSeen = new Map();
  function dotSwap(key, status) {
    const now = performance.now();
    const e = dotSeen.get(key);
    if (!e) { dotSeen.set(key, { s: status, was: null, at: -1e9 }); return null; }
    if (e.s !== status) { e.was = e.s; e.s = status; e.at = now; }
    const t = now - e.at;
    return t < DOT_SWAP ? { t, was: e.was } : null;
  }
  function statusDot(status, size, key, title) {
    const g = dotGeom(size);
    const dot = h("span.ls-dot.ls-" + status, {
      title: title || STATUS_LABEL[status], role: "img", "aria-label": STATUS_LABEL[status],
      style: { width: g.total + "px", height: g.total + "px", right: g.off + "px", bottom: g.off + "px", borderWidth: g.ring + "px" },
    });
    const swap = key && !matchMedia("(prefers-reduced-motion: reduce)").matches ? dotSwap(key, status) : null;
    if (swap) {
      dot.classList.add("swap");
      if (swap.was) dot.dataset.was = swap.was;
      if (swap.t > 0) dot.style.setProperty("--dot-delay", -Math.round(swap.t) + "ms");
    }
    return dot;
  }
  /** A status shape on its own (menus, pickers), size px across. */
  const statusShape = (status, size = 12) => h("span.ls-dot.static.ls-" + status, { "aria-hidden": "true", style: { width: size + "px", height: size + "px" } });

  const playing = (f) => !!(f?.game && f.status && f.status !== "offline");
  /** Where they are in it, for a line: their activity, or whose world. */
  function whereText(f) {
    if (f.activity) return f.activity;
    if (f.playingWith) return f.playingWith === meName() ? "In your world" : `In ${f.playingWith}'s world`;
    if (f.worldCode) return "Hosting a world";
    return null;
  }
  /** The one short line for a list row, as words (the launcher's lists use these too). */
  function statusText(f) {
    if (!f?.status || f.status === "offline") return f?.lastSeen ? `Offline · last online ${core.ago(f.lastSeen)}` : "Offline";
    if (playing(f)) return [`Playing ${core.gameName(f.game)}`, whereText(f)].filter(Boolean).join(" · ");
    if (f.status === "away") return f.idleSince ? `Away · ${shortText(Math.max(0, core.now() - f.idleSince))}` : "Away";
    if (f.status === "dnd") return "Do Not Disturb";
    return "Online";
  }
  /**
   * The line under a name in a list: their custom status when they set one, else what they're
   * doing ("Playing Minecraft · In the Nether", "Away · 12m" counting up). A game shows its small
   * icon first. opts.quiet: nothing for plain "Online" or offline (the DM list).
   */
  function presenceLine(f, opts = {}) {
    if (!f?.status) return null;
    const note = core.noteOf(f);
    const off = f.status === "offline";
    if (!note && opts.quiet && (off || (f.status === "online" && !playing(f)))) return null;
    const line = h("div.ls-sub.ls-ell.ls-pline");
    if (playing(f)) line.append(gameIcon(f.game, 14));
    if (note) {
      line.classList.add("note");
      line.append(expires(h("span.ls-note-text", { text: note }), f.noteUntil));
      line.title = playing(f) ? `${note}\n${statusText(f)}` : note;
      return line;
    }
    if (f.status === "away" && f.idleSince && !playing(f)) line.append("Away · ", since(f.idleSince, "short"));
    else line.append(statusText(f));
    if (playing(f)) line.classList.add("playing");
    line.title = statusText(f);
    return line;
  }
  // The old names other pages still use: how long they've played, and the line under "Playing X".
  const playTime = (t) => (core.now() - t < 60_000 ? "just started" : `for ${shortText(core.now() - t)}`);
  const activityText = (f) => [whereText(f), f.since ? playTime(f.since) : null].filter(Boolean).join(" · ");

  /**
   * Rich presence, where there's room: the game's icon, its name, what they're doing and
   * whose world, and how long, counting up in place. opts.size: the icon; opts.title: false
   * leaves out the game's name (a card that shows it already); opts.kicker: false leaves out
   * the "Playing a game" heading; opts.join: a button at the end.
   */
  function richPresence(f, opts = {}) {
    if (!playing(f)) return null;
    const where = whereText(f);
    const world = f.activity && f.playingWith ? (f.playingWith === meName() ? "In your world" : `In ${f.playingWith}'s world`) : null;
    const text = h("div.ls-rp-text", null,
      opts.title === false ? null : h("div.ls-rp-game.ls-ell", { text: core.gameName(f.game) }),
      where ? h("div.ls-rp-where.ls-ell", { text: where, title: where }) : null,
      world ? h("div.ls-rp-where.ls-ell", { text: world }) : null,
      f.since ? h("div.ls-rp-time", null, ic("clock", 12), since(f.since), h("span", { text: " elapsed" })) : null);
    return h("div.ls-rp", null,
      opts.kicker === false ? null : h("div.ls-rp-kicker", { text: "Playing a game" }),
      h("div.ls-rp-body", null, gameIcon(f.game, opts.size || 44), text, opts.join || null));
  }

  // ---- state ----
  const ui = {
    mode: "page",
    host: null, // element we render into
    open: true, // overlay: shown
    view: { kind: "home", server: null, chat: null, home: "friends" },
    friendsTab: "online",
    showMembers: true,
    // (narrower than 900px the member list / DM profile is a drawer over the chat, closed until asked for)
    memberDrawer: false,
    drawer: false,
    error: "",
    statusMenu: false,
  };
  S.ui = ui;
  ui.sortable = sortable;
  const chats = new Map(); // chat key -> {msgs, lastId, since, more, seenUpTo, perms, loaded}
  const servers = new Map(); // server id -> server_get result
  const voiceRooms = new Map(); // room -> members (for rooms we display)
  const typing = new Map(); // chat key -> Map(name -> until)
  const drafts = new Map(); // chat key -> text
  let replyTo = null; // {id, from, body}
  let editing = null; // message id
  let newMark = null; // {key, count, ready, from}: where the "New" line goes in the chat just opened

  const chatKey = (c) => (!c ? "" : c.channel != null ? "c:" + c.channel : c.party != null ? "p:" + c.party : "u:" + c.dm);
  const evKey = (ev) => (ev.channel != null ? "c:" + ev.channel : ev.party != null ? "p:" + ev.party : ev.dm ? "u:" + ev.dm : "");
  const target = (c) => (c.channel != null ? { channel: c.channel } : c.party != null ? { party: c.party } : { with: c.dm });
  const visibleNow = () => !document.hidden && ui.host && (ui.mode === "page" ? ui.host.isConnected : ui.open);

  const currentServer = () => (ui.view.kind === "server" ? servers.get(ui.view.server) : null);
  const channelOf = (id) => currentServer()?.channels.find((ch) => ch.id === id) || null;
  // Presence and server refreshes replace the members array. Index each
  // snapshot once for message names, role colors, mentions and member cards.
  const memberIndexes = new WeakMap();
  function memberOf(srv, name) {
    if (!srv?.members) return null;
    let members = memberIndexes.get(srv.members);
    if (!members) {
      members = new Map(srv.members.map((member) => [member.name, member]));
      memberIndexes.set(srv.members, members);
    }
    return members.get(name) || null;
  }
  // @mentions: the longest known username after each "@" (names can have spaces
  // and any characters: admin renames). A copy of server/util.js findMentions.
  const findMentions = (text, names, simple = false) => {
    const out = [];
    const body = String(text || "");
    if (!body.includes("@")) return out;
    const low = body.toLowerCase();
    const word = /[A-Za-z0-9_]/;
    const list = [...new Set(names.filter(Boolean))].map((n) => [n, n.toLowerCase()]).sort((a, b) => b[1].length - a[1].length);
    for (let i = low.indexOf("@"); i >= 0; i = low.indexOf("@", i + 1)) {
      if (i > 0 && word.test(body[i - 1])) continue; // (an email address, not a mention)
      let hit = null;
      for (const [n, l] of list) {
        if (!low.startsWith(l, i + 1)) continue;
        const after = body[i + 1 + l.length];
        if (after && word.test(after) && word.test(l[l.length - 1])) continue; // "@Bob" isn't in "@Bobby"
        hit = { at: i, len: l.length + 1, name: n };
        break;
      }
      if (!hit && simple) { const m = /^[A-Za-z0-9_]{3,16}\b/.exec(body.slice(i + 1)); if (m) hit = { at: i, len: m[0].length + 1, name: m[0] }; }
      if (hit) { out.push(hit); i += hit.len - 1; }
    }
    return out;
  };
  // The usernames a message here could mention: the server's members, or your friends, chats and groups.
  const knownNames = (srv) => {
    const d = core.data || {};
    return [meName(), ...(srv?.members || []).map((m) => m.name), ...(d.friends || []).map((f) => f.name), ...(d.dms || []).map((f) => f.name),
      ...(d.parties || []).flatMap((p) => (p.members || []).map((m) => m.name))];
  };
  function topColor(srv, member) {
    if (!srv || !member) return null;
    let best = null;
    for (const rid of member.roles) {
      const r = srv.roles.find((x) => x.id === rid);
      if (r?.color && (!best || r.position > best.position)) best = r;
    }
    return best?.color || null;
  }
  const displayName = (srv, name) => memberOf(srv, name)?.nick || S.shown(name); // (server nickname, else display name, else username)

  // ---- navigation ----
  ui.repaint = () => renderSoon();
  ui.openHome = (home = "friends") => { ui.view = { kind: "home", server: null, chat: null, home }; ui.drawer = ui.memberDrawer = false; render(); };
  ui.openChat = (c) => {
    // Opened with unread messages: a "New" line goes above the first of them (see paintMessages).
    const unread = c.channel != null ? channelOf(c.channel)?.unread : c.party != null ? core.data?.parties.find((p) => p.id === c.party)?.unread : core.data?.unread?.[c.dm];
    newMark = unread > 0 ? { key: chatKey(c), count: unread, ready: false, from: 0 } : null;
    const was = chats.get(chatKey(c));
    if (was) was.failed = ""; // opened again: the skeleton while it retries
    // A conversation found and opened: the whole list again, and typing goes to its composer.
    if (ui.find) { findBox.input.value = ""; ui.find = ""; findBox.input.blur(); }
    ui.view = c.channel != null ? { kind: "server", server: ui.view.server, chat: c } : { kind: "home", server: null, chat: c, home: "dm" };
    replyTo = editing = null;
    ui.drawer = ui.memberDrawer = false;
    if (ui.mode === "overlay") ui.show(true);
    // On the website's other pages (a toast's Open, a profile's Message), go to Social first;
    // its page calls ui.refresh once it is shown.
    else if (ui.mode === "page" && !ui.host?.isConnected && ui.goPage) { ui.goPage(); return; }
    render();
    loadChat();
    lookForCall(c);
  };
  /** The page is shown again (the website's Social page): fetch what arrived while it was away. */
  ui.refresh = () => {
    if (ui.view.chat) loadChat();
    if (ui.view.server) refreshServerSoon(ui.view.server, 0);
  };
  ui.openDm = (name) => ui.openChat({ dm: name });
  ui.openServer = async (id, channel) => {
    ui.view = { kind: "server", server: id, chat: null };
    ui.drawer = ui.memberDrawer = false;
    const pickIn = (srv) => (channel ? srv.channels.find((ch) => ch.id === channel)
      : srv.channels.find((ch) => ch.id === ui.lastChannel?.[id]) || orderedChannels(srv).find((ch) => ch.kind === "text"));
    // A server seen before opens its channel at once (no "Pick a channel" flash); the refresh below updates it.
    const early = servers.has(id) ? pickIn(servers.get(id)) : null;
    if (early) selectChannel(early);
    else render();
    await refreshServer(id);
    const srv = servers.get(id);
    // (moved on meanwhile, or the early channel is already showing)
    if (!srv || ui.view.server !== id || ui.view.chat || ui.view.voice) return;
    const pick = pickIn(srv);
    if (pick) selectChannel(pick);
    else render();
  };
  ui.lastChannel = {};
  try { ui.lastChannel = JSON.parse(localStorage.getItem("launcher_last_channel") || "{}"); } catch {}
  function selectChannel(ch) {
    ui.lastChannel[ui.view.server] = ch.id;
    try { localStorage.setItem("launcher_last_channel", JSON.stringify(ui.lastChannel)); } catch {}
    if (ch.kind === "voice") {
      ui.view = { kind: "server", server: ui.view.server, chat: null, voice: ch.id };
      ui.drawer = ui.memberDrawer = false;
      render();
      return;
    }
    ui.openChat({ channel: ch.id });
  }

  async function refreshServer(id) {
    try {
      servers.set(id, await core.api("server_get", { id }));
      refreshVoice(id);
    } catch (e) {
      if (e.status === 404) {
        servers.delete(id);
        if (ui.view.server === id) ui.openHome();
        core.syncSoon(0);
      }
    }
    if (ui.view.server === id) render();
  }
  const serverTimers = new Map();
  function refreshServerSoon(id, ms = 400) {
    clearTimeout(serverTimers.get(id));
    serverTimers.set(id, setTimeout(() => refreshServer(id), ms));
  }
  async function refreshVoice(id) {
    try {
      const out = await core.api("voice_rooms", { server: id });
      for (const [room, members] of Object.entries(out.rooms || {})) voiceRooms.set(room, members);
      if (ui.view.server === id) render();
    } catch {}
  }
  async function refreshCall(c) {
    try {
      const out = await core.api("voice_rooms", target(c));
      for (const [room, members] of Object.entries(out.rooms || {})) { voiceRooms.set(room, members); voiceRooms.set(chatKey(c), members); }
      render();
    } catch {}
  }
  // Opening a DM or group shows its call if one is going. Asked at most every
  // 20 s per chat; live "voice" events keep it fresh after that.
  const callLooked = new Map();
  function lookForCall(c) {
    if (!c || c.channel != null || Date.now() - (callLooked.get(chatKey(c)) || 0) < 20_000) return;
    callLooked.set(chatKey(c), Date.now());
    refreshCall(c);
  }

  // ---- chat loading ----
  // pending: messages this tab is still sending (or failed to), shown after the rest.
  const chatState = (key) => {
    let st = chats.get(key);
    if (!st) chats.set(key, st = { msgs: [], pending: [], lastId: 0, since: 0, more: false, seenUpTo: 0, perms: null, loaded: false });
    return st;
  };
  async function loadChat(older) {
    const c = ui.view.chat;
    if (!c || !visibleNow()) return;
    const key = chatKey(c);
    const st = chatState(key);
    if (st.loading) { st.again = true; return; }
    st.loading = true;
    try {
      const body = older ? { ...target(c), before: st.msgs[0]?.id || 0 } : { ...target(c), after: st.lastId, ...(st.since ? { since: st.since } : {}) };
      const out = await core.api("messages", body);
      if (chatKey(ui.view.chat) !== key) return;
      if (out.messages.length) {
        let last = st.msgs.at(-1)?.id ?? 0;
        const appendOnly = out.messages.every((message) => {
          if (message.deleted || message.id <= last) return false;
          last = message.id;
          return true;
        });
        if (appendOnly) {
          st.msgs.push(...out.messages);
          st.lastId = Math.max(st.lastId, last);
        } else {
          const byId = new Map(st.msgs.map((m) => [m.id, m]));
          for (const m of out.messages) {
            if (m.deleted) byId.delete(m.id); else byId.set(m.id, m);
            st.lastId = Math.max(st.lastId, m.id);
          }
          st.msgs = [...byId.values()].sort((a, b) => a.id - b.id);
        }
      }
      if (st.pending.length) settlePending(st);
      if (older) st.more = out.more;
      else if (!st.loaded) st.more = out.more;
      if (!older) st.since = out.now;
      st.seenUpTo = out.seenUpTo;
      st.perms = out.perms;
      st.loaded = true;
      // The "New" line sits above the oldest of the last `count` messages from others.
      if (!older && newMark?.key === key && !newMark.ready) {
        newMark.ready = true;
        let left = newMark.count;
        for (let i = st.msgs.length - 1; i >= 0 && left > 0; i--) if (!st.msgs[i].mine) { newMark.from = st.msgs[i].id; left--; }
      }
      clearUnread(c);
      paintChat(older ? "older" : "new");
    } catch (e) {
      if (e.status === 403 || e.status === 404) { ui.error = e.message; ui.view.chat = null; render(); }
      // Nothing shown yet: the list itself says so, with Try again, instead of an endless skeleton.
      else if (!older && !st.loaded && chatKey(ui.view.chat) === key) { st.failed = e.message || "Something went wrong."; paintChat("new"); }
      else ui.error = e.message;
    } finally {
      st.loading = false;
      if (st.again) { st.again = false; loadChat(); }
    }
  }
  function clearUnread(c) {
    const d = core.data;
    if (!d) return;
    if (c.dm && d.unread?.[c.dm]) { delete d.unread[c.dm]; core.emit("state", d); }
    if (c.party != null) { const p = d.parties.find((x) => x.id === c.party); if (p?.unread) { p.unread = 0; core.emit("state", d); } }
    if (c.channel != null) {
      const srv = currentServer();
      const ch = srv?.channels.find((x) => x.id === c.channel);
      if (ch && (ch.unread || ch.mentions)) {
        ch.unread = ch.mentions = 0;
        const sum = d.servers?.find((s) => s.id === ui.view.server);
        if (sum) {
          sum.unread = srv.channels.some((x) => x.unread);
          sum.mentions = srv.channels.reduce((a, x) => a + (x.mentions || 0), 0);
        }
        core.emit("state", d);
        renderSoon();
      }
    }
  }

  // ---- sending ----
  // A message shows at once, faded, and the server's copy takes its place
  // when the send answers (the answer carries it: no second request). Each
  // chat sends one message at a time, so quick bursts keep their order. A
  // failed one stays, marked, with Retry and Delete.
  const sendQueues = new Map(); // chat key -> the promise of its latest send
  const localPics = new Map(); // picture id -> the data URL this tab sent (no download, no flash)
  const settled = new Set(); // ids that just replaced a pending copy (they fade up instead of rising in)
  let pendingSeq = 0;
  const sendTarget = (c) => (c.channel != null ? { channel: c.channel } : c.party != null ? { party: c.party } : { to: c.dm });
  function send(body, extra) {
    const c = ui.view.chat;
    if (!c || !core.data) return;
    const key = chatKey(c);
    const reply = replyTo ? { id: replyTo.id, from: replyTo.from, body: String(replyTo.body || "").slice(0, 120), deleted: false } : null;
    replyTo = null;
    paintReply();
    newMark = null; // answering means it's read (as in Discord)
    const p = { local: "p" + ++pendingSeq, c, key, mine: true, from: meName(), avatar: core.data.me.avatar || null, created: Date.now(), body, reply, reactions: [], state: "sending", ...extra };
    chatState(key).pending.push(p);
    stickToBottom = true;
    paintChat();
    // DMs and groups move to the top of the list now, not on the next sync.
    if (c.channel == null) { recentAt.set(key, Date.now()); renderSoon(); }
    queueSend(p);
  }
  ui.send = send;
  function queueSend(p) {
    sendQueues.set(p.key, (sendQueues.get(p.key) || Promise.resolve()).then(() => deliver(p)));
  }
  async function deliver(p) {
    const st = chats.get(p.key);
    if (!st?.pending.includes(p)) return; // deleted while it waited
    p.state = "sending";
    // Everything newer than this was sent after it started (see settlePending).
    p.after = st.msgs.reduce((a, m) => Math.max(a, m.id), st.lastId);
    try {
      if (p.pictures) {
        // One at a time (light on a Chromebook); ones already up stay up after a Retry.
        p.ids ||= [];
        for (let i = p.ids.length; i < p.pictures.length; i++) {
          const id = (await core.api("image", { data: p.pictures[i] })).id;
          p.ids.push(id);
          localPics.set(id, p.pictures[i]);
        }
        const caption = p.caption ? await emo.expand(p.caption) : "";
        p.body = p.ids.length === 1 && !caption ? "::img::" + p.ids[0] : "::imgs::" + p.ids.join(",") + (caption ? "\n" + caption : "");
      }
      if (p.picture && !p.imageId) {
        p.imageId = (await core.api("image", { data: p.picture })).id;
        localPics.set(p.imageId, p.picture);
        p.body = "::img::" + p.imageId;
      }
      p.sent = p.body.startsWith("::") ? p.body : await emo.expand(p.body);
      const out = await core.api("send", { ...sendTarget(p.c), body: p.sent, reply: p.reply?.id });
      // "Share to profile" was ticked: each picture goes on it once the message is in.
      if (p.share) for (const id of p.ids || [p.imageId]) core.api("shot_share", { image: id, game: p.share }).catch((e) => toast(e.message, true));
      st.pending = st.pending.filter((x) => x !== p);
      const here = p.key === chatKey(ui.view.chat);
      if (out.message) {
        if (!st.msgs.some((m) => m.id === out.id)) st.msgs = [...st.msgs, out.message].sort((a, b) => a.id - b.id);
        settled.add(out.id);
        // Nothing arrived between what this tab has and the new message, so
        // it counts as fetched; otherwise the gap is fetched now.
        if (st.loaded && out.prev <= st.lastId) st.lastId = Math.max(st.lastId, out.id);
        else if (here) loadChat();
      } else if (here) loadChat(); // an older server: fetch it like before
    } catch (e) {
      p.state = "failed";
      p.error = e.message;
    }
    if (p.key === chatKey(ui.view.chat)) paintChat();
  }
  function retrySend(p) {
    const st = chats.get(p.key);
    if (!st) return;
    st.pending = [...st.pending.filter((x) => x !== p), p];
    Object.assign(p, { state: "sending", error: "", created: Date.now() });
    stickToBottom = true;
    paintChat();
    queueSend(p);
  }
  function discardSend(p) {
    const st = chats.get(p.key);
    if (st) st.pending = st.pending.filter((x) => x !== p);
    paintChat();
  }
  // A send whose answer hasn't come (or never did) but which a fetch already
  // lists: the listed copy wins, so it never shows twice, and a "failed" one
  // that really went through goes away.
  function settlePending(st) {
    const claimed = new Set();
    for (const p of [...st.pending]) {
      if (p.after == null || !p.sent) continue;
      const m = st.msgs.find((x) => x.mine && x.id > p.after && x.body === p.sent.trim() && !claimed.has(x.id));
      p.hidden = !!m && p.state === "sending";
      if (!m) continue;
      claimed.add(m.id);
      if (p.state === "failed") st.pending = st.pending.filter((x) => x !== p);
    }
  }
  /** Changes a shown message at once (null removes it); returns a function that puts it back. */
  function patchLocal(id, change) {
    const st = chats.get(chatKey(ui.view.chat));
    const before = st?.msgs.find((m) => m.id === id);
    if (!before) return () => {};
    const after = change({ ...before, reactions: before.reactions.map((r) => ({ ...r })) });
    st.msgs = after ? st.msgs.map((m) => (m === before ? after : m)) : st.msgs.filter((m) => m !== before);
    paintChat();
    return () => {
      st.msgs = [...st.msgs.filter((m) => m.id !== id), before].sort((a, b) => a.id - b.id);
      paintChat();
    };
  }

  // ---- commands ----
  // /purge <amount>: deletes a channel's newest messages, for those who can
  // delete others' messages there (Manage Messages).
  const PURGE_MAX = 100; // the server's cap too
  const chatPerms = (c) => chats.get(chatKey(c))?.perms ?? channelOf(c.channel)?.perms ?? 0;
  const COMMANDS = [
    { name: "purge", args: "<amount>", hint: `Delete the newest messages here (1 to ${PURGE_MAX})`, can: (c) => c?.channel != null && has(chatPerms(c), P.MANAGE_MESSAGES) },
  ];
  /** A typed command (true: handled, not sent as a message). */
  function command(body) {
    const m = body.match(/^\/purge(?:\s+(\S+))?\s*$/i);
    if (!m) return false;
    purge(m[1]);
    return true;
  }
  async function purge(arg) {
    const c = ui.view.chat;
    if (c?.channel == null) return toast("/purge works in server channels.", true);
    if (!has(chatPerms(c), P.MANAGE_MESSAGES)) return toast("You need the Manage Messages permission to purge.", true);
    const n = Number(arg);
    if (!Number.isInteger(n) || n < 1 || n > PURGE_MAX) return toast(`Give an amount from 1 to ${PURGE_MAX}, like /purge 10.`, true);
    if (!(await S.manage.confirm("Purge messages", `Delete the newest ${n} message${n === 1 ? "" : "s"} in #${channelOf(c.channel)?.name || "this channel"}? This can't be undone.`, { ok: "Delete", danger: true }))) return;
    try {
      const out = await core.api("purge", { channel: c.channel, count: n });
      toast(`Deleted ${out.n} message${out.n === 1 ? "" : "s"}.`);
      await loadChat();
    } catch (e) { toast(e.message, true); }
  }
  let typingSent = 0;
  function sendTyping() {
    if (Date.now() - typingSent < 6000 || !ui.view.chat) return;
    typingSent = Date.now();
    core.api("typing", target(ui.view.chat)).catch(() => {});
  }

  // ---- pictures ----
  function shrink(source, w, hgt, max, quality) {
    const scale = Math.min(1, max / Math.max(w, hgt));
    const canvas = h("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(hgt * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return { canvas, ctx, url: canvas.toDataURL("image/jpeg", quality) };
  }
  // Picked, pasted, dropped and screenshotted pictures wait above the message box
  // (up to 10) and go with the next message. Kept per chat, like the typed draft.
  const TRAY_MAX = 10;
  const trays = new Map(); // chat key -> { items: [dataURL], share: bool }
  const trayOf = (key) => { let t = trays.get(key); if (!t) trays.set(key, t = { items: [], share: false }); return t; };
  async function sendPicture(source, w, hgt) {
    let { url } = shrink(source, w, hgt, 1280, 0.8);
    if (url.length > 690_000) url = shrink(source, w, hgt, 960, 0.6).url;
    if (!composer.key) return;
    const tray = trayOf(composer.key);
    if (tray.items.length >= TRAY_MAX) { toast(`Up to ${TRAY_MAX} pictures go in one message.`, true); return; }
    tray.items.push(url);
    paintTray();
    composer.input?.focus({ preventScroll: true });
  }
  function paintTray() {
    const el = composer.tray;
    if (!el) return;
    const tray = trays.get(composer.key);
    el.hidden = !tray?.items.length;
    composer.box?.classList.toggle("has-text", !!tray?.items.length || !!composer.input?.value.trim());
    if (el.hidden) { el.replaceChildren(); return; }
    const share = h("input", { type: "checkbox", checked: tray.share, onchange: (e) => { tray.share = e.target.checked; } });
    el.replaceChildren(...tray.items.map((url, i) => h("div.ls-tray-item", null, h("img", { src: url, alt: `Picture ${i + 1}` }),
      btn("", ic("x", 14), () => { tray.items.splice(i, 1); paintTray(); composer.input?.focus(); }, "Remove picture"))),
      h("label.ls-tray-share", null, share, "Share to profile too"));
  }
  const addFiles = async (files) => {
    for (const file of files) {
      if (!file.type.startsWith("image/")) { toast("Only pictures can be attached.", true); continue; }
      try { const bmp = await createImageBitmap(file); await sendPicture(bmp, bmp.width, bmp.height); } catch { toast("That picture couldn't be read.", true); }
    }
  };
  ui.sendPicture = sendPicture;
  ui.shrink = shrink;
  function pickFile(accept, then, multiple) {
    const input = h("input", { type: "file", accept, multiple: !!multiple });
    input.onchange = () => { const files = [...(input.files || [])]; if (files.length) then(multiple ? files : files[0]); };
    input.click();
  }
  const attachPicture = () => pickFile("image/*", addFiles, true);
  ui.pickFile = pickFile;

  // ---- worlds (game adapters) ----
  /** Join a friend's game world: in a game page through its adapter, otherwise by opening the game. */
  ui.joinWorld = (name, code, game = "minecraft") => {
    if (core.game?.id === game && core.game.join) {
      core.game.join(name, code);
      if (ui.mode === "overlay") ui.show(false);
      S.extras?.afterJoin(name, true);
      return;
    }
    const g = core.boot?.games?.find((x) => x.id === game);
    if (!g?.path) { toast(g ? `You don't have access to ${g.name}.` : "That game isn't in your library.", true); return; }
    S.extras?.afterJoin(name, false);
    const frag = new URLSearchParams({ join: name, ...(code ? { code } : {}) });
    location.href = `${g.path}#${frag}`;
  };
  const inviteCode = () => core.game?.inviteCode?.() || null;
  // "::invite::<code>::<game id>" (older invites are "::invite::<code>" and mean Minecraft).
  const inviteBody = (code) => "::invite::" + code + (core.game?.id && core.game.id !== "minecraft" ? "::" + core.game.id : "");
  const gameName = (id) => core.boot?.games?.find((x) => x.id === id)?.name || "a game";

  // ---- toasts ----
  // Up to four at once (the oldest goes); each slides away when it's done.
  function toast(text, bad, action) {
    const box = document.querySelector(".ls-toasts") || document.body.appendChild(h("div.ls-toasts.ls-theme", { "aria-live": "polite" }));
    const t = h("div.ls-toast" + (bad ? ".bad" : action ? ".note" : ""), { role: bad ? "alert" : "status" },
      h("span.ls-toast-ic", null, ic(bad ? "alert" : "bell", 16)), h("span.ls-grow", { text }));
    const close = () => {
      if (t.classList.contains("out")) return;
      t.classList.add("out");
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      setTimeout(() => {
        // The ones below glide up into its place (transform only) instead of jumping.
        const rest = [...box.children].filter((x) => x !== t);
        const was = still ? null : rest.map((x) => x.getBoundingClientRect().top);
        t.remove();
        if (was) rest.forEach((x, i) => { const dy = was[i] - x.getBoundingClientRect().top; if (dy) x.animate?.([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 180, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }); });
      }, still ? 0 : 180);
    };
    t._close = close;
    if (action) t.append(btn("ls-btn.small", action.label, () => { close(); action.run(); }));
    t.append(btn("ls-x", ic("x", 16), close, "Dismiss"));
    box.append(t);
    const live = [...box.children].filter((x) => !x.classList.contains("out"));
    if (live.length > 4) { if (live[0]._close) live[0]._close(); else live[0].remove(); }
    setTimeout(close, action ? 15000 : bad ? 7000 : 5000);
  }
  ui.toast = toast;
  core.on("toast", ({ text, action }) => {
    if (core.myStatus() === "dnd") return;
    toast(text, false, action);
  });

  // ---- events ----
  core.on("state", () => renderSoon());
  core.on("boot", () => renderSoon());
  core.on("voice", () => { renderSoon(); paintRing(); });
  core.on("error", (msg) => { if (msg !== ui.error) { ui.error = msg; renderSoon(); } });
  core.on("poll", () => { if (ui.view.chat) loadChat(); });
  core.on("socket", (up) => { if (up && ui.view.chat) loadChat(); if (up && ui.view.server) refreshServerSoon(ui.view.server, 0); });
  // When a message last arrived in each DM and group chat, so the list
  // reorders at once instead of on the next sync.
  const recentAt = new Map();
  core.on("ev:msg", (ev) => {
    const key = evKey(ev);
    const here = key && key === chatKey(ui.view.chat) && visibleNow();
    if (key && ev.channel == null) { recentAt.set(key, Date.now()); if (here) renderSoon(); }
    // This tab's own message: the send's answer put it in place already (or is about to).
    const st = chats.get(key);
    const own = ev.from === meName() && ev.id != null && st && (st.msgs.some((m) => m.id === ev.id && m.id <= st.lastId) || st.pending.some((p) => p.state === "sending"));
    if (here) {
      // Show it straight from the event when nothing came in between (`prev` is the chat's
      // newest id before it); the delayed load then marks it seen and catches reactions.
      // lastId stays put: the catch-up load must fetch this message too, because that fetch is what
      // marks a channel / group chat read on the server (otherwise it comes back unread later).
      if (!own && ev.message && st?.loaded && ev.prev != null && Math.max(st.lastId, st.shownId || 0) >= ev.prev && !st.msgs.some((m) => m.id === ev.id)) {
        st.msgs.push({ ...ev.message, mine: ev.message.from === meName() });
        if (st.msgs.at(-2)?.id > ev.message.id) st.msgs.sort((a, b) => a.id - b.id);
        st.shownId = Math.max(st.shownId || 0, ev.id);
        settlePending(st);
        clearUnread(ui.view.chat);
        paintChat("new");
        clearTimeout(st.catchUp);
        st.catchUp = setTimeout(loadChat, 1200);
      } else if (!own) loadChat();
    }
    else {
      if (ev.channel != null) {
        if (ev.server === ui.view.server) refreshServerSoon(ev.server, 800);
        core.syncSoon(800);
      } else core.syncSoon(200);
      if (ev.from !== meName() && ev.channel == null && core.pref("dmToasts") && !core.pref("mentionsOnly")) {
        const party = ev.party != null ? core.data?.parties.find((p) => p.id === ev.party) : null;
        core.notify(party ? `${ev.from} messaged ${party.name}` : `New message from ${ev.from}`, {
          tag: key, action: { label: "Open", run: () => ui.openChat(party ? { party: party.id } : { dm: ev.from }) },
        });
      }
    }
    if (typing.get(key)?.delete(ev.from) && key === chatKey(ui.view.chat)) paintTyping();
  });
  core.on("ev:mention", (ev) => {
    const key = "c:" + ev.channel;
    if (key === chatKey(ui.view.chat) && visibleNow()) return;
    const name = core.data?.servers?.find((s) => s.id === ev.server)?.name || "a server";
    core.notify(`@ ${ev.from} mentioned you in ${name}`, { kind: "mention", action: { label: "Open", run: () => ui.openServer(ev.server, ev.channel) } });
  });
  core.on("ev:edit", (ev) => { if (evKey(ev) === chatKey(ui.view.chat)) loadChat(); });
  core.on("ev:seen", (ev) => { if (evKey(ev) === chatKey(ui.view.chat)) loadChat(); });
  core.on("ev:typing", (ev) => {
    const key = evKey(ev);
    if (!typing.has(key)) typing.set(key, new Map());
    typing.get(key).set(ev.from, Date.now() + 8000);
    if (!typingTimer) typingTimer = setTimeout(expireTyping, 8000);
    paintTyping();
  });
  core.on("ev:server", (ev) => { if (servers.has(ev.server) || ev.server === ui.view.server) refreshServerSoon(ev.server); core.syncSoon(500); });
  // A presence push carries the person's new presence (core.js patches the friends, DMs and
  // groups): the server member lists seen here take it too, so nothing is fetched again.
  core.on("ev:presence", (ev) => {
    const p = ev.p;
    if (!p) { if (ui.view.server) refreshServerSoon(ui.view.server, 4000); return; }
    let shown = false;
    for (const [id, srv] of servers) {
      if (!srv?.members?.some((m) => m.name === p.name)) continue;
      srv.members = srv.members.map((m) => (m.name === p.name ? core.mergePresence(m, p) : m));
      if (id === ui.view.server) shown = true;
    }
    if (shown) renderSoon();
  });
  core.on("ev:voice", (ev) => {
    if (ev.room?.startsWith("c")) {
      const id = Number(ev.room.slice(1));
      const srv = currentServer();
      if (srv?.channels.some((ch) => ch.id === id)) {
        clearTimeout(ui.voiceTimer);
        ui.voiceTimer = setTimeout(() => refreshVoice(srv.server.id), 250);
      }
    } else if (ui.view.chat && ui.view.chat.channel == null) {
      clearTimeout(ui.voiceTimer);
      ui.voiceTimer = setTimeout(() => refreshCall(ui.view.chat), 250);
    }
  });
  core.on("ev:call", (ev) => {
    // The ringing card is voice.incoming (see paintRing). Show the call in its chat too.
    const c = ev.party != null ? { party: ev.party } : { dm: ev.from };
    callLooked.delete(chatKey(c));
    if (chatKey(c) === chatKey(ui.view.chat)) lookForCall(c);
  });
  core.on("ev:kick", (ev) => core.game?.onKick?.(ev.from));
  core.on("signedout", () => { chats.clear(); servers.clear(); typing.clear(); clearTimeout(typingTimer); typingTimer = null; ui.view = { kind: "home", server: null, chat: null, home: "friends" }; render(); });
  // Expire typing notices only while any are active, including chats we left.
  let typingTimer;
  function expireTyping() {
    typingTimer = null;
    const now = Date.now();
    let next = Infinity;
    for (const [key, names] of typing) {
      for (const [name, until] of names) {
        if (until <= now) names.delete(name);
        else next = Math.min(next, until);
      }
      if (!names.size) typing.delete(key);
    }
    if (next !== Infinity) typingTimer = setTimeout(expireTyping, next - now);
    paintTyping();
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && ui.view.chat) loadChat(); });

  // ---- rendering ----
  let renderQueued = false;
  function renderSoon() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; render(); });
  }
  ui.render = render;
  let lastViewKey = "";
  let lastSideKey = "";
  let viewChangedAt = -1e9;
  let sideChangedAt = -1e9;
  // Every redraw builds new elements, which would play their arrival again: the fade goes on
  // only within its first moments, picked up where it was (a negative delay), so it never restarts.
  const VIEW_FADE = 200;
  function fadeIn(el, since) {
    const t = performance.now() - since;
    if (!el || t >= VIEW_FADE) return;
    el.classList.add("ls-view-in");
    if (t > 0) el.style.animationDelay = -Math.round(t) + "ms";
  }
  // The same for any one-off motion that has to live through redraws: the class's animation,
  // from when it started (since) and for dur ms, carried on where it was. Returns whether it's playing.
  function carry(el, cls, since, dur) {
    const t = performance.now() - since;
    if (!el || t < 0 || t >= dur) return false;
    el.classList.add(cls);
    if (t > 0) el.style.animationDelay = -Math.round(t) + "ms";
    // (and for its rows, if they come in one after another: .ls-stagger)
    el.style.setProperty("--ls-carry", -Math.round(t) + "ms");
    return true;
  }
  // Rows coming in one after another (a server's channels, the member list sliding in), for
  // the first moments only and carried through redraws like the rest.
  const STAGGER = 460;
  const stagger = (el, since) => carry(el, "ls-stagger", since, STAGGER);

  // ---- the side panels: the member list (a DM's profile) and the phone's drawers ----
  // Wide screens: the member list is the grid's 4th column. Its button slides it in from the
  // right while the chat's column eases narrower (the root's grid-template-columns
  // transitions, .ls-mslide, the root being the one element a redraw keeps); closing, the
  // old column is kept, inert (the ghost), while the column eases back to nothing. Another
  // page just shows or hides it (no slide on top of the page's own fade).
  // Narrower than 900px it's a drawer over the chat (ui.memberDrawer, closed until asked
  // for), and under 640px the server rail and lists are a drawer from the left (ui.drawer).
  // Both dim the chat behind (.ls-scrim): a tap there, a swipe back or Esc closes them.
  const NARROW = matchMedia("(max-width: 900px)");
  const PHONE = matchMedia("(max-width: 640px)");
  const TOUCH = matchMedia("(hover: none)");
  const SLIDE = 260;
  const membersOpen = () => (NARROW.matches ? ui.memberDrawer : ui.showMembers);
  let membersToggled = false; // its button was pressed (the next redraw slides it)
  let leftAt = -1e9, rightAt = -1e9, scrimAt = -1e9;
  let lastLeft = false, lastRight = false, lastScrim = false;
  let ghost = null; // {el, at, scroll}: the panel sliding out
  let mslideTimer = 0;
  function toggleMembers() {
    // (search showing in the column: the button brings the member list back)
    if (ui.search && searchHere()) {
      ui.search = null;
      if (searchBox) searchBox.input.value = "";
      if (!NARROW.matches) ui.showMembers = true;
      render();
      return;
    }
    if (NARROW.matches) { ui.memberDrawer = !ui.memberDrawer; ui.drawer = false; } else ui.showMembers = !ui.showMembers;
    membersToggled = true;
    render();
  }
  ui.toggleMembers = toggleMembers;
  function closeDrawers() {
    if (!ui.drawer && !ui.memberDrawer) return false;
    ui.drawer = ui.memberDrawer = false;
    render();
    return true;
  }
  ui.closeDrawers = closeDrawers;
  // (crossing a size: a drawer that was open doesn't come back as a column, or the other way round)
  NARROW.addEventListener?.("change", () => { ui.memberDrawer = false; ghost = null; render(); });
  PHONE.addEventListener?.("change", () => { ui.drawer = false; render(); });
  const membersBtn = (icon, label) => btn("ls-icon.ls-members-btn" + (membersOpen() ? ".on" : ""), ic(icon, 19), toggleMembers, label, { "aria-expanded": String(membersOpen()) });
  // Before the redraw: note what opened or closed, and keep a panel that's closing.
  function panelsBefore(members, sameView) {
    const now = performance.now();
    if (ui.drawer !== lastLeft) { lastLeft = ui.drawer; leftAt = now; }
    const open = !!members;
    const prev = ui.root.querySelector(":scope > .ls-members:not(.ls-ghost)");
    // a drawer always slides; the column only when its button was pressed on this page
    const slide = NARROW.matches ? open !== lastRight : membersToggled && sameView && open !== lastRight;
    membersToggled = false;
    lastRight = open;
    if (open) ghost = null;
    if (slide) {
      rightAt = now;
      if (!open && prev && !still()) {
        prev.classList.add("ls-ghost");
        prev.classList.remove("ls-m-in", "ls-view-in", "ls-stagger");
        prev.style.animationDelay = "";
        prev.inert = true;
        prev.setAttribute("aria-hidden", "true");
        const g = ghost = { el: prev, at: now, scroll: prev.scrollTop };
        setTimeout(() => { if (ghost === g) ghost = null; g.el.remove(); }, SLIDE + 40);
      }
      if (!NARROW.matches) {
        ui.root.classList.add("ls-mslide");
        clearTimeout(mslideTimer);
        mslideTimer = setTimeout(() => ui.root.classList.remove("ls-mslide"), SLIDE + 60);
      }
    }
    const scrim = (PHONE.matches && ui.drawer) || (NARROW.matches && open);
    if (scrim !== lastScrim) { lastScrim = scrim; scrimAt = now; }
    return scrim;
  }
  // After it: the slides, carried on where they were.
  function panelsAfter(members, scrimEl, scrimOn) {
    if (PHONE.matches) for (const el of ui.root.querySelectorAll(":scope > :is(.ls-rail, .ls-side)")) carry(el, ui.drawer ? "ls-dw-in" : "ls-dw-out", leftAt, SLIDE);
    if (members && carry(members, "ls-m-in", rightAt, SLIDE)) stagger(members, rightAt);
    if (ghost?.el.isConnected) {
      ghost.el.scrollTop = ghost.scroll;
      carry(ghost.el, "ls-m-out", ghost.at, SLIDE);
    }
    if (scrimOn) scrimEl.classList.add("on");
    carry(scrimEl, scrimOn ? "ls-scrim-in" : "ls-scrim-out", scrimAt, SLIDE);
  }
  // A swipe toward its edge closes a drawer; on a phone, one in from the left edge opens the lists.
  function drawerGestures(root) {
    let start = null;
    root.addEventListener("touchstart", (e) => {
      const t = e.touches[0];
      start = e.touches.length === 1 && NARROW.matches ? { x: t.clientX, y: t.clientY, edge: t.clientX - root.getBoundingClientRect().left < 28 } : null;
    }, { passive: true });
    root.addEventListener("touchend", (e) => {
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x, dy = t.clientY - start.y;
      const edge = start.edge;
      start = null;
      if (Math.abs(dx) < 56 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
      if ((ui.drawer && dx < 0) || (ui.memberDrawer && dx > 0)) closeDrawers();
      else if (dx > 0 && edge && PHONE.matches && !ui.drawer && !ui.memberDrawer && !document.querySelector(".ls-modal-back, .ls-pop")) { ui.drawer = true; render(); }
    }, { passive: true });
    root.addEventListener("keydown", (e) => { if (e.key === "Escape" && closeDrawers()) e.stopPropagation(); });
  }

  // ---- motion through redraws (transform and opacity only; none of it with reduced motion) ----
  // A redraw replaces the rows, so where they were is noted first (snapshot) and then:
  // rows that moved glide to their new place (a friend coming online, a DM jumping to the
  // top), new rows fade in, call tiles that went shrink away, counts that changed bounce,
  // and the selected server / row's marker slides to its new place (motion).
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const GLIDE = { duration: 260, easing: "cubic-bezier(0.2, 0.8, 0.25, 1)" };
  const FLIP_ROWS = ".ls-side-list .ls-side-row[data-fk], .ls-side-list .ls-sect.ls-cat[data-fk], .ls-friend-list > [data-key], .ls-members .ls-member[data-fk]";
  const rowId = (el) => el.dataset.key || el.dataset.fk;
  function snapshot() {
    // (a Chromebook, html.lx-low: no glides, since noting every row's place before and after
    // costs the whole page's layout twice on every redraw)
    if (still() || document.documentElement.classList.contains("lx-low")) return null;
    const rows = new Map();
    for (const el of ui.root.querySelectorAll(FLIP_ROWS)) rows.set(rowId(el), el.getBoundingClientRect().top);
    const tiles = [...ui.root.querySelectorAll(".ls-tile[data-tk]")].map((el) => [el.dataset.tk, el, el.getBoundingClientRect()]);
    return { rows, tiles };
  }
  function motion(before, same, sideKey) {
    if (before) {
      const fresh = [];
      for (const el of ui.root.querySelectorAll(FLIP_ROWS)) {
        const was = before.rows.get(rowId(el));
        if (was == null) { if (before.rows.size) fresh.push(el); continue; }
        const dy = was - el.getBoundingClientRect().top;
        if (Math.abs(dy) > 0.5 && Math.abs(dy) < innerHeight) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], GLIDE);
      }
      // (a whole new list, like another Friends tab, just shows: only a few newcomers fade in)
      if (fresh.length <= 12) for (const el of fresh) el.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { ...GLIDE, duration: 220 });
      for (const [k, el, r] of before.tiles) if (!ui.root.querySelector(`.ls-tile[data-tk="${CSS.escape(k)}"]`)) tileLeft(el, r, k);
    }
    bouncePills(same);
    slideMark(ui.root.querySelector(":scope > .ls-rail"), ":scope > .ls-rail-item.on", "rail", "rail", 36);
    slideMark(ui.root.querySelector(":scope > .ls-side > .ls-side-list"), ".ls-side-row.on", "side", sideKey);
  }
  // Someone left the call: a copy of their tile shrinks and fades where it was, over the
  // regrown grid, then goes (and always goes, even if the animation never runs).
  function tileLeft(el, r, key) {
    changes.delete("tile:" + key);
    if (!r.width || !r.height) return;
    const ghost = el.cloneNode(true);
    ghost.removeAttribute("data-tk");
    ghost.removeAttribute("data-vspeak");
    ghost.classList.remove("ls-tile-in");
    ghost.classList.add("ls-theme");
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: "0", zIndex: "2147483001", pointerEvents: "none", animation: "none" });
    document.body.append(ghost);
    const a = ghost.animate?.([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.9)" }], { duration: 200, easing: "cubic-bezier(0.5, 0, 0.75, 0)", fill: "forwards" });
    if (a) a.onfinish = a.oncancel = () => ghost.remove();
    setTimeout(() => ghost.remove(), 400);
  }
  // Counts (unread, mentions, requests) bounce once when their number changes or they first
  // show up; not on the first paint or a page change, and not on a redraw.
  let pillsPrimed = false;
  function bouncePills(same) {
    const quiet = !pillsPrimed || !same || still();
    pillsPrimed = true;
    const seen = new Set();
    for (const p of ui.root.querySelectorAll(".ls-pill")) {
      const host = p.closest("[data-fk], [data-key]");
      const key = "pill:" + (host ? host.dataset.fk || host.dataset.key : p.parentElement?.classList[0] || "");
      if (seen.has(key)) continue;
      seen.add(key);
      arriving(p, changedLately(key, p.textContent, 420, quiet), "pop");
    }
    // (gone counts are noted as gone, so the same number coming back bounces again)
    for (const [k, v] of changes) if (k.startsWith("pill:") && !seen.has(k) && v[0] !== "") changes.set(k, ["", -1e9]);
  }
  // The selected server's notch and the selected row's highlight are one marker per list,
  // which slides from the last selected item to this one (and carries on through a redraw).
  const markAt = {};
  function slideMark(list, sel, slot, key, size) {
    const on = list?.querySelector(sel);
    if (!on) { delete markAt[slot]; return; }
    const lr = list.getBoundingClientRect(), r = on.getBoundingClientRect();
    // (from the item's place in the list's content, not where a glide has it right now)
    const top = Math.round(on.offsetParent === list ? on.offsetTop + (size ? (on.offsetHeight - size) / 2 : 0) : r.top - lr.top + list.scrollTop - list.clientTop);
    const style = { top: top + "px", height: (size || on.offsetHeight) + "px" };
    if (!size) Object.assign(style, { left: Math.round(r.left - lr.left - list.clientLeft) + "px", width: on.offsetWidth + "px" });
    const mark = h("div.ls-mark.ls-mark-" + slot, { "aria-hidden": "true", style });
    list.prepend(mark);
    list.classList.add("has-mark");
    const now = performance.now();
    const was = markAt[slot];
    let next = { key, top, from: null, at: 0 };
    if (was && was.key === key) {
      if (Math.abs(was.top - top) > 0.5) next = { key, top, from: was.top, at: now };
      else if (was.from != null && now - was.at < GLIDE.duration) next = was;
    }
    markAt[slot] = next;
    if (next.from != null && !still()) mark.animate([{ transform: `translateY(${next.from - top}px)` }, { transform: "none" }], { ...GLIDE, delay: -(now - next.at) });
  }

  function render() {
    if (!ui.host) return;
    // Redrawing would replace a tile that's full screen (and leave full screen).
    if (document.fullscreenElement && ui.root?.contains(document.fullscreenElement)) { renderAfterFullscreen = true; return; }
    // ...and one mid-drag would drop the row being dragged.
    if (ui.dragging) { ui.renderAfterDrag = true; return; }
    if (ui.mode === "overlay") renderOverlayChrome();
    if (ui.mode === "overlay" && !ui.open) return;
    if (!core.data) {
      // Loading: the layout's own shape (rail, list, chat) instead of a word.
      const skel = (n) => Array.from({ length: n }, (_, i) => h("div.ls-skel-row", null, h("i.ls-skel-av"), h("i.ls-skel-line", { style: { width: [62, 48, 70, 54][i % 4] + "%" } })));
      ui.root.classList.add("no-members");
      ui.root.replaceChildren(...(core.boot
        ? [h("nav.ls-rail", { "aria-hidden": "true" }, h("i.ls-skel-av.ls-skel-icon"), h("div.ls-rail-sep"), h("i.ls-skel-av.ls-skel-icon")),
          h("aside.ls-side", { "aria-label": "Loading" }, h("div.ls-side-head", null, h("i.ls-skel-line.short")), h("div.ls-side-list", null, skel(8))),
          h("main.ls-main", null, h("div.ls-main-head"))]
        : [h("div.ls-empty.ls-grow", { text: "Signed out." })]));
      return;
    }
    const active = document.activeElement;
    const keepComposer = active && active.classList?.contains("ls-composer-input");
    const keepFind = !!findBox && active === findBox.input;
    const keepSearch = !!searchBox && active === searchBox.input;
    // A focused row (keyboard) is focused again after the redraw replaces it.
    const focusKey = ui.root.contains(active) ? active.dataset?.fk : null;
    ui.root.classList.toggle("drawer-open", ui.drawer);
    // Pages without a member list (friends, DMs, a server with no channel open) use the whole width.
    // The lists (servers, DMs or channels, friends, members) keep their place
    // through a redraw of the same page; another page starts the side lists at
    // the top, but the server rail stays put.
    const viewKey = [ui.view.kind, ui.view.server, ui.view.home, ui.view.voice, ui.view.chat ?chatKey(ui.view.chat) : ""].join("|");
    const sameView = viewKey === lastViewKey;
    // Another page (not the first paint) fades in softly; the channel list too when the server changes.
    if (!sameView && lastViewKey) viewChangedAt = performance.now();
    const sideKey = ui.view.kind + "|" + ui.view.server;
    if (sideKey !== lastSideKey && lastSideKey) sideChangedAt = performance.now();
    lastSideKey = sideKey;
    lastViewKey = viewKey;
    const putBack = keepScrolls(ui.root, (k) => sameView || k.startsWith("NAV.ls-rail"));
    const before = sameView ? snapshot() : null;
    const members = renderMembers();
    const scrimOn = panelsBefore(members, sameView);
    ui.root.classList.toggle("no-members", !members);
    ui.root.classList.toggle("searching", !!members?.classList.contains("ls-search-col"));
    const scrim = h("div.ls-scrim", { "aria-hidden": "true", onclick: closeDrawers });
    // (the same page again: the shown chat column is kept and only what changed around its list,
    // typing line and composer is swapped; see inPlace)
    const shownMain = sameView ? ui.root.querySelector(":scope > main.ls-main") : null;
    const rail = renderRail(), side = renderSide();
    keepMain = shownMain;
    let main;
    try { main = renderMain(); } finally { keepMain = null; }
    if (shownMain && [...main.childNodes].some((n) => n.kept)) {
      shownMain.inert = main.inert;
      placeKids(shownMain, [...main.childNodes].map((n) => n.kept || n));
      main = shownMain;
    }
    placeKids(ui.root, [rail, side, main, members || ghost?.el, scrim]);
    panelsAfter(members, scrim, scrimOn);
    // (another page's member list or profile fades in with the page; the column itself stays)
    if (members && !members.classList.contains("ls-m-in")) fadeIn(members, viewChangedAt);
    fadeIn(ui.root.querySelector(":scope > .ls-main"), viewChangedAt);
    for (const el of ui.root.querySelectorAll(":scope > .ls-side > :is(.ls-side-head, .ls-side-list)")) fadeIn(el, sideChangedAt);
    if (!still()) stagger(ui.root.querySelector(":scope > .ls-side > .ls-side-list"), sideChangedAt);
    putBack();
    // A rail tooltip stays on the redrawn icon (or goes with it).
    if (tipAnchor && !tipAnchor.isConnected) {
      const fk = tipAnchor.dataset?.fk;
      const again = fk && ui.root.querySelector(`.ls-rail [data-fk="${CSS.escape(fk)}"]`);
      if (again) tipAnchor = again; else hideTip();
    }
    restoreScroll();
    motion(before, sameView, sideKey);
    for (const [key, el] of videoEls) {
      if (!el.isConnected) { el.srcObject = null; videoEls.delete(key); } else if (el.paused) el.play?.().catch(() => {});
    }
    if (keepComposer && composer.input.isConnected) composer.input.focus({ preventScroll: true });
    else if (keepFind && findBox.isConnected) findBox.input.focus({ preventScroll: true });
    else if (keepSearch && searchBox.isConnected) searchBox.input.focus({ preventScroll: true });
    else if (focusKey) ui.root.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
    // On a phone the Friends tabs scroll sideways; the redraw starts them at the left,
    // so bring the open tab into view (clear of the faded right edge).
    const tab = ui.root.querySelector(".ls-main-head > .ls-tab.on");
    const tabs = tab?.parentElement;
    if (tabs && tabs.scrollWidth > tabs.clientWidth) {
      const over = tab.getBoundingClientRect().right - (tabs.getBoundingClientRect().right - 40);
      if (over > 0) tabs.scrollLeft += over;
    }
    if (ui.statusMenu) positionStatusMenu();
  }

  // Rail: home + servers.
  function renderRail() {
    const d = core.data;
    const rail = h("nav.ls-rail", { "aria-label": "Servers" });
    const dmUnread = Object.values(d.unread || {}).reduce((a, b) => a + b, 0) + d.parties.reduce((a, p) => a + p.unread, 0) + d.incoming.length;
    const home = h("div.ls-rail-item" + (ui.view.kind === "home" ? ".on" : ""), { "aria-label": "Direct messages", ...railTip("Direct messages"), ...rowKeys("home"), onclick: () => ui.openHome() },
      h("div.ls-home-icon", null, S.logo(26)), dmUnread ? pill(dmUnread) : null);
    rail.append(home, h("div.ls-rail-sep"));
    for (const s of railServers()) {
      const item = h("div.ls-rail-item" + (ui.view.server === s.id ? ".on" : "") + (s.unread ? ".unread" : ""), { "aria-label": s.name, ...railTip(s.name), ...rowKeys("s" + s.id), "data-drag": s.id, onclick: () => ui.openServer(s.id) },
        serverIcon(s, 44), s.mentions ? pill(s.mentions) : null);
      rail.append(item);
    }
    const invites = d.serverInvites?.length || 0;
    rail.append(h("div.ls-rail-item.ls-rail-add", { "aria-label": "Create a server or see invites", ...railTip("Create a server or see invites"), ...rowKeys("add"), onclick: () => S.manage.addServer() },
      h("div.ls-home-icon", null, ic("plus", 22)), invites ? pill(invites) : null));
    // Servers can be dragged into any order; it's saved for this account.
    sortable(rail, {
      accepts: () => "edge",
      drop: (src, over, where) => {
        const ids = railServers().map((s) => s.id).filter((id) => id !== +src.dataset.drag);
        ids.splice(ids.indexOf(+over.dataset.drag) + (where === "after" ? 1 : 0), 0, +src.dataset.drag);
        core.setPrefs({ serverOrder: ids.join(",") }).catch((e) => toast(e.message, true));
        render();
      },
    });
    return rail;
  }
  // The user's own order first; servers joined since then go at the end.
  function railServers() {
    const list = core.data.servers || [];
    const order = String(core.pref("serverOrder") || "").split(",").filter(Boolean).map(Number);
    if (!order.length) return list;
    const at = (s) => { const i = order.indexOf(s.id); return i < 0 ? order.length + list.indexOf(s) : i; };
    return [...list].sort((a, b) => at(a) - at(b));
  }

  function renderSide() {
    const side = h("aside.ls-side");
    if (ui.view.kind === "server") side.append(...serverSide());
    else side.append(...homeSide());
    side.append(voicePanel(), userPanel());
    return side;
  }

  // "Find or start a conversation" (Discord's): filters the list as you type, friends you haven't
  // messaged too; Enter opens the first. One box kept across redraws, so typing never loses focus.
  let findBox = null;
  function findField() {
    if (findBox) return findBox;
    const input = h("input.ls-find-input", { type: "text", placeholder: "Find or start a conversation", "aria-label": "Find or start a conversation", autocomplete: "off", spellcheck: false, maxLength: 32 });
    const clear = () => { input.value = ""; ui.find = ""; render(); };
    input.oninput = () => { ui.find = input.value.trim().toLowerCase(); render(); };
    input.onkeydown = (e) => {
      if (e.key === "Escape" && input.value) { e.preventDefault(); e.stopPropagation(); clear(); }
      if (e.key === "Enter") { e.preventDefault(); ui.root.querySelector(".ls-side-list .ls-dm")?.click(); }
    };
    findBox = h("label.ls-find", null, ic("search", 15), input);
    findBox.input = input;
    return findBox;
  }
  ui.find = "";

  function homeSide() {
    const d = core.data;
    const head = h("div.ls-side-head.ls-find-head", null, findField());
    const list = h("div.ls-side-list");
    const pending = d.incoming.length;
    list.append(h("div.ls-side-row" + (ui.view.kind === "home" && !ui.view.chat && ui.view.home !== "lfg" ? ".on" : ""), { ...rowKeys("friends"), onclick: () => ui.openHome() },
      h("span.ls-side-icon", null, ic("users", 20)), h("span.ls-grow", { text: "Friends" }), pending ? pill(pending, ".inline") : null));
    list.append(h("div.ls-side-row" + (ui.view.kind === "home" && !ui.view.chat && ui.view.home === "lfg" ? ".on" : ""), { ...rowKeys("lfg"), onclick: () => { S.extras?.refreshLfg(); ui.openHome("lfg"); } },
      h("span.ls-side-icon", null, ic("userPlus", 20)), h("span.ls-grow", { text: "Looking for group" })));
    if (d.serverInvites?.length) {
      list.append(h("div.ls-side-row", { ...rowKeys("invites"), onclick: () => S.manage.addServer() },
        h("span.ls-side-icon", null, ic("inbox", 20)), h("span.ls-grow", { text: "Server invites" }), pill(d.serverInvites.length, ".inline")));
    }
    list.append(h("div.ls-sect", null, h("span", { text: "Direct messages" }), btn("ls-sect-btn", ic("plus", 16), () => S.manage.newGroup(), "New group chat")));
    // Group chats and one-to-one chats together, the latest message first (like
    // Discord). Messages that arrived since the last sync count too.
    const rows = [];
    const friendsByName = new Map(d.friends.map((friend) => [friend.name, friend]));
    const at = (key, serverAt) => Math.max(serverAt || 0, recentAt.get(key) || 0);
    for (const p of d.parties) rows.push({ kind: "party", p, sort: at("p:" + p.id, p.lastAt) });
    const seen = new Set();
    for (const u of d.dms) { seen.add(u.name); rows.push({ kind: "dm", u, sort: at("u:" + u.name, u.lastAt) }); }
    for (const f of d.friends) if (d.unread[f.name] && !seen.has(f.name)) { seen.add(f.name); rows.push({ kind: "dm", u: f, sort: Infinity }); }
    // A chat opened before its first message is listed too, at the top.
    const open = ui.view.kind === "home" ? ui.view.chat?.dm : null;
    if (open && !seen.has(open)) { seen.add(open); rows.push({ kind: "dm", u: friendsByName.get(open) || { name: open, status: "offline" }, sort: Infinity }); }
    rows.sort((a, b) => b.sort - a.sort);
    // Every friend is listed (like Discord): ones never messaged come after the
    // conversations, by name.
    for (const f of [...d.friends].sort((a, b) => a.name.localeCompare(b.name))) if (!seen.has(f.name)) { seen.add(f.name); rows.push({ kind: "dm", u: f, sort: -1 }); }
    // Finding: the matches (a group matches by its name or anyone in it).
    const q = ui.find;
    const shown = !q ? rows : rows.filter((r) => (r.kind === "party" ? [r.p.name, ...r.p.members.map((m) => m.name)] : [r.u.name]).some((n) => n.toLowerCase().includes(q)));
    if (!rows.length && !q) list.append(h("div.ls-side-note", { text: "Your conversations show up here." }));
    if (q && !shown.length) list.append(h("div.ls-side-note", null, "Nobody matches ", h("b", { text: `“${findBox?.input.value.trim()}”` }), "."));
    for (const r of shown) {
      if (r.kind === "party") {
        const p = r.p;
        const on = ui.view.chat?.party === p.id;
        const online = p.members.filter((m) => m.status !== "offline").length;
        list.append(h("div.ls-side-row.ls-dm" + (on ? ".on" : "") + (p.unread ? ".unread" : ""), { ...rowKeys("p" + p.id), onclick: () => ui.openChat({ party: p.id }) },
          groupAvatar(p, 32), h("div.ls-grow.ls-ell", null, h("div.ls-ell", { text: p.name }), h("div.ls-sub.ls-ell", { text: `${p.members.length + 1} members · ${online} online` })),
          p.unread ? pill(p.unread, ".inline") : null));
      } else {
        const u = r.u;
        const on = ui.view.chat?.dm === u.name;
        const n = d.unread[u.name];
        list.append(hovered(h("div.ls-side-row.ls-dm" + (on ? ".on" : "") + (n ? ".unread" : ""), { ...rowKeys("u" + u.name), onclick: () => ui.openDm(u.name) },
          avatar(u, 32, u.status), h("div.ls-grow.ls-ell", null, h("div.ls-ell", null, S.shownEl(u.name), ...S.nametags(u.name, { max: 6 })),
            presenceLine(u, { quiet: true })),
          n ? pill(n, ".inline") : null), friendsByName.get(u.name) || u));
      }
    }
    return [head, list];
  }

  function orderedChannels(srv) {
    const cats = srv.channels.filter((c) => c.kind === "category").sort((a, b) => a.position - b.position || a.id - b.id);
    const kids = (parent) => srv.channels.filter((c) => c.kind !== "category" && (c.parent ?? null) === parent)
      .sort((a, b) => (a.kind === "voice") - (b.kind === "voice") || a.position - b.position || a.id - b.id);
    const out = [...kids(null)];
    for (const cat of cats) out.push(cat, ...kids(cat.id));
    return out;
  }
  ui.orderedChannels = orderedChannels;
  const collapsed = new Set();

  function serverSide() {
    const srv = currentServer();
    const sum = core.data.servers?.find((s) => s.id === ui.view.server);
    const name = srv?.server.name || sum?.name || "…";
    const head = h("div.ls-side-head.ls-click", { ...rowKeys("srvmenu"), "aria-haspopup": "menu", onclick: (e) => S.manage.serverMenu(srv, e.currentTarget) }, h("b.ls-grow.ls-ell", { text: name }), ic("chevronDown", 18));
    const list = h("div.ls-side-list");
    if (!srv) {
      // Loading: a category and a few channels' worth of placeholders.
      list.append(h("div.ls-skel-row.sect", { "aria-label": "Loading channels" }, h("i.ls-skel-line")),
        ...[58, 44, 66, 50].map((w) => h("div.ls-skel-row.chan", null, h("i.ls-skel-av"), h("i.ls-skel-line", { style: { width: w + "%" } }))));
      return [head, list];
    }
    const canSort = has(srv.perms, P.MANAGE_CHANNELS);
    const drag = (ch) => (canSort ? { "data-drag": ch.id, "data-kind": ch.kind } : {});
    let cat = null;
    for (const ch of orderedChannels(srv)) {
      if (ch.kind === "category") {
        cat = ch;
        const isCollapsed = collapsed.has(ch.id);
        list.append(h("div.ls-sect.ls-cat.ls-click" + (isCollapsed ? ".folded" : ""), { ...drag(ch), ...rowKeys("cat" + ch.id), "aria-expanded": String(!isCollapsed), title: canSort ? "Click to fold · drag to move" : undefined, onclick: () => { isCollapsed ? collapsed.delete(ch.id) : collapsed.add(ch.id); render(); } },
          // (folding or opening it turns the chevron into place, once)
          arriving(h("span.ls-chev", null, ic(isCollapsed ? "chevronRight" : "chevronDown", 12)),
            changedLately("cat:" + ch.id, isCollapsed, 220, !changes.has("cat:" + ch.id)), isCollapsed ? "ls-chev-fold" : "ls-chev-open"),
          h("span.ls-grow.ls-ell", { text: ch.name.toUpperCase() }),
          canSort ? btn("ls-sect-btn", ic("plus", 16), () => S.manage.createChannel(srv, ch.id), "Create channel") : null));
        continue;
      }
      if (cat && collapsed.has(cat.id) && ch.parent === cat.id && !(ch.unread || ch.mentions) && ui.view.chat?.channel !== ch.id) continue;
      const on = ui.view.chat?.channel === ch.id || ui.view.voice === ch.id;
      const row = h("div.ls-side-row.ls-chan" + (on ? ".on" : "") + (ch.unread ? ".unread" : ""), { ...drag(ch), ...rowKeys("ch" + ch.id), onclick: () => selectChannel(ch) },
        h("span.ls-side-icon", null, ic(ch.kind === "voice" ? "volume" : "hash", 18)), h("span.ls-grow.ls-ell", { text: ch.name }),
        ch.mentions ? pill(ch.mentions, ".inline") : null,
        has(ch.perms, P.MANAGE_CHANNELS) ? btn("ls-row-gear", ic("settings", 15), () => S.manage.editChannel(srv, ch), "Edit channel") : null);
      if (ch.kind === "voice") {
        row.ondblclick = () => joinVoiceChannel(srv, ch);
        list.append(row);
        const members = voice.room === "c" + ch.id ? voice.members : voiceRooms.get("c" + ch.id) || [];
        for (const m of members) list.append(voiceMemberRow(srv, m, voice.room === "c" + ch.id));
      } else list.append(row);
    }
    if (!srv.channels.some((c) => c.kind !== "category")) list.append(h("div.ls-side-note", { text: "No channels you can see yet." }));
    if (canSort) sortChannels(srv, list);
    return [head, list];
  }

  // Channels move among their own kind (text above voice, as they're always
  // listed) and into other categories; dropped on a category header, a channel
  // goes to the end of it. Categories move among categories, folded while
  // they're dragged so the whole list fits.
  function sortChannels(srv, list) {
    const byId = (el) => srv.channels.find((c) => c.id === +el.dataset.drag);
    sortable(list, {
      accepts: (src, over) => {
        if (src.dataset.kind === "category") return over.dataset.kind === "category" ? "edge" : false;
        if (over.dataset.kind === "category") return "into";
        return over.dataset.kind === src.dataset.kind ? "edge" : false;
      },
      onStart: (src) => list.classList.toggle("ls-fold-all", src.dataset.kind === "category"),
      onEnd: () => list.classList.remove("ls-fold-all"),
      drop: (src, over, where) => {
        const moved = byId(src), at = byId(over);
        if (!moved || !at) return;
        const cats = orderedChannels(srv).filter((c) => c.kind === "category");
        const groups = new Map([[null, []], ...cats.map((c) => [c.id, []])]);
        for (const c of orderedChannels(srv)) if (c.kind !== "category" && c !== moved) (groups.get(c.parent ?? null) || groups.get(null)).push(c);
        if (moved.kind === "category") {
          cats.splice(cats.indexOf(moved), 1);
          cats.splice(cats.indexOf(at) + (where === "after" ? 1 : 0), 0, moved);
        } else if (where === "into") {
          const g = groups.get(at.id);
          const lastOfKind = g.map((c) => c.kind).lastIndexOf(moved.kind);
          // Text goes after the category's text (before its voice); voice at the very end.
          g.splice(lastOfKind >= 0 ? lastOfKind + 1 : moved.kind === "voice" ? g.length : 0, 0, moved);
        } else {
          const g = groups.get(at.parent ?? null) || groups.get(null);
          g.splice(g.indexOf(at) + (where === "after" ? 1 : 0), 0, moved);
        }
        // The same numbering the server does: categories in one run, channels per parent.
        const order = [];
        cats.forEach((c, i) => { c.position = i; order.push({ id: c.id }); });
        for (const [parent, g] of groups) {
          g.forEach((c, i) => { c.position = i; c.parent = parent; order.push({ id: c.id, parent }); });
        }
        if (moved.kind !== "category" && at.kind === "category") collapsed.delete(at.id);
        render();
        core.api("channel_order", { id: srv.server.id, order }).catch((e) => { toast(e.message, true); refreshServer(srv.server.id); });
      },
    });
  }
  function voiceMemberRow(srv, m, mine) {
    const key = mine ? speakKey(m.conn) : null;
    const member = memberOf(srv, m.name) || { name: m.name };
    return h("div.ls-voice-member", { ...rowKeys("v" + m.name), onclick: (e) => S.manage.profile(m.name, e.currentTarget, srv) },
      avatar(member, 22, null, !!key && voice.speaking.has(key), key), h("span.ls-grow.ls-ell", { text: S.nameEl(displayName(srv, m.name)) }),
      m.screen ? h("span.ls-live.inline", { text: "LIVE", title: "Sharing their screen" }) : null,
      m.video ? h("span.ls-ic", { title: "Camera on" }, ic("video", 14)) : null,
      m.smute ? h("span.ls-ic.red", { title: "Server muted" }, ic("micOff", 14)) : m.deaf ? h("span.ls-ic.red", { title: "Deafened" }, ic("headphonesOff", 14)) : m.muted ? h("span.ls-ic", { title: "Muted" }, ic("micOff", 14)) : null);
  }
  function joinVoiceChannel(srv, ch, video) {
    if (!has(ch.perms, P.CONNECT)) { toast("You can't join this voice channel.", true); return; }
    voice.join({ channel: ch.id }, `${ch.name} / ${srv.server.name}`, srv.server.id, { video: !!video });
  }

  function userPanel() {
    const d = core.data;
    const panel = h("div.ls-user-panel");
    const status = core.shownStatus();
    const note = core.noteOf(d.me);
    const toggle = (e) => { e.stopPropagation(); ui.statusMenu = ui.statusMenu ? 0 : ++statusMenuSeq; render(); };
    const who = h("div.ls-user-who.ls-click", { ...rowKeys("me"), title: "Set your status", "aria-haspopup": "menu", "aria-expanded": String(!!ui.statusMenu), onclick: toggle },
      avatar(d.me, 34, status, voice.speaking.has("me"), "me"),
      h("div.ls-grow.ls-ell", null, h("div.ls-name.ls-ell", null, S.shownEl(d.me.name), ...S.nametags(d.me.name, { max: 6 })),
        note ? expires(h("div.ls-sub.ls-ell.ls-pline.note", { title: note }, h("span.ls-note-text", { text: note })), d.me.noteUntil)
          : h("div.ls-sub.ls-ell", { text: core.isIdle() ? "Away · auto" : STATUS_LABEL[core.myStatus()] })));
    panel.append(who,
      btn("ls-icon" + (voice.muted ? ".danger" : ""), ic(voice.muted ? "micOff" : "mic", 19), () => voice.toggleMute(), voice.muted ? "Unmute" : "Mute"),
      btn("ls-icon" + (voice.deaf ? ".danger" : ""), ic(voice.deaf ? "headphonesOff" : "headphones", 19), () => voice.toggleDeaf(), voice.deaf ? "Undeafen" : "Deafen"),
      btn("ls-icon", ic("settings", 19), () => (ui.mode === "page" && S.openSettings ? S.openSettings() : S.manage.prefs()), "Settings"));
    if (ui.statusMenu) {
      const menu = statusPicker(() => { ui.statusMenu = 0; render(); });
      // (it rises in once, when it opens: not again on every redraw while it's open)
      arriving(menu, changedLately("statusmenu", ui.statusMenu, 160), "ls-menu-in");
      panel.append(menu);
    }
    // Closed: a copy sinks away (inert) before it goes, rather than blinking out.
    const now = performance.now();
    if (statusWas && !ui.statusMenu && !still()) { statusOutAt = now; setTimeout(renderSoon, 140); }
    statusWas = ui.statusMenu;
    if (!ui.statusMenu && now - statusOutAt < 130) {
      const out = arriving(statusPicker(() => {}), Math.max(0, now - statusOutAt), "ls-menu-out");
      out.inert = true;
      out.setAttribute("aria-hidden", "true");
      panel.append(out);
    }
    return panel;
  }
  let statusMenuSeq = 0;
  let statusWas = 0;
  let statusOutAt = -1e9;
  /**
   * The status picker: the custom status on top (set, change or clear it), then the four
   * statuses with their shapes and what each does, the current one marked. close() runs
   * after a pick. Used under the user panel; S.ui.statusPicker for other pages' menus.
   */
  function statusPicker(close) {
    const d = core.data;
    const cur = core.myStatus();
    const note = core.noteOf(d.me);
    const menu = h("div.ls-menu.ls-status-menu", {
      role: "menu", "aria-label": "Status", onclick: (e) => e.stopPropagation(),
      onkeydown: (e) => {
        const items = [...menu.querySelectorAll("button")];
        const i = items.indexOf(document.activeElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      },
    });
    const noteRow = h("div.ls-sp-note" + (note ? ".set" : ""));
    const edit = () => { close(); ui.editNote(); };
    if (note) {
      noteRow.append(h("button.ls-sp-note-main", { type: "button", role: "menuitem", title: "Change your custom status", onclick: edit },
        h("span.ls-sp-note-ic", null, ic("smile", 16)),
        h("span.ls-grow.ls-sp-note-words", null, h("span.ls-sp-note-text.ls-ell", { text: note }), h("span.ls-sub.ls-sp-note-when", { text: clearsText(d.me.noteUntil) }))),
      btn("ls-x.ls-sp-note-x", ic("x", 15), () => { core.setNote("").catch((e) => toast(e.message, true)); }, "Clear custom status"));
    } else {
      noteRow.append(h("button.ls-sp-note-main", { type: "button", role: "menuitem", onclick: edit },
        h("span.ls-sp-note-ic", null, ic("smile", 16)), h("span.ls-grow", { text: "Set a custom status" })));
    }
    menu.append(noteRow, h("div.ls-sp-sep", { role: "separator" }));
    for (const s of ["online", "away", "dnd", "invisible"]) {
      const on = cur === s;
      menu.append(h("button.ls-menu-item.ls-sp-item" + (on ? ".on" : ""), { type: "button", role: "menuitemradio", "aria-checked": String(on), onclick: () => { close(); if (!on) core.setStatus(s); } },
        h("span.ls-sp-shape", null, statusShape(s, 12)), h("div.ls-grow", null, h("div.ls-sp-label", { text: STATUS_LABEL[s] }), h("div.ls-sub", { text: STATUS_HINT[s] })),
        on ? h("span.ls-menu-check", null, ic("check", 16)) : null));
    }
    // (auto-away: what the idle setting does, so Online turning Away isn't a surprise)
    if (core.pref("afk") > 0 && cur === "online") {
      menu.append(h("div.ls-sp-foot.ls-sub", { text: core.isIdle() ? "You show as Away until you're back." : `You show as Away after ${core.pref("afk")} min without input.` }));
    }
    return menu;
  }
  ui.statusPicker = statusPicker;
  // When a custom status clears, said short: "Clears in 25m", "Clears at 11:30 PM", "Clears Tue 9:00 AM".
  function clearsText(until) {
    if (!until) return "Doesn't clear";
    const left = until - core.now();
    if (left < 3_600_000) return `Clears in ${shortText(Math.max(60_000, left))}`;
    const at = new Date(until - core.skew);
    return new Date().toDateString() === at.toDateString() ? `Clears at ${clock(at)}` : `Clears ${at.toLocaleDateString([], { weekday: "short" })} ${clock(at)}`;
  }
  // The custom status editor: up to 60 characters of plain text, and when it clears.
  const NOTE_MAX = 60;
  const CLEAR_AFTER = [["30m", "30 min", 30 * 60_000], ["1h", "1 hour", 3_600_000], ["4h", "4 hours", 4 * 3_600_000], ["today", "Today", 0], ["never", "Don't clear", 0]];
  const untilFor = (k) => {
    if (k === "never") return null;
    // (midnight here, in the server's clock)
    if (k === "today") { const t = new Date(); t.setHours(24, 0, 0, 0); return t.getTime() + core.skew; }
    return core.now() + CLEAR_AFTER.find((c) => c[0] === k)[2];
  };
  ui.editNote = () => {
    const d = core.data;
    if (!d?.me) return;
    const had = core.noteOf(d.me);
    const input = h("input.ls-input.ls-note-input", { type: "text", value: had || "", maxLength: NOTE_MAX, placeholder: "What are you up to?", "aria-label": "Custom status", autocomplete: "off" });
    const count = h("span.ls-note-count");
    const previewText = h("span.ls-note-text");
    const paint = () => {
      const n = [...input.value].length;
      count.textContent = `${n}/${NOTE_MAX}`;
      count.classList.toggle("full", n >= NOTE_MAX);
      previewText.textContent = input.value.trim() || "Your custom status";
      previewText.classList.toggle("empty", !input.value.trim());
    };
    input.addEventListener("input", paint);
    paint();
    // (one that's set keeps its own clearing time unless another is picked)
    let pick = had && d.me.noteUntil ? "keep" : had ? "never" : "today";
    const seg = h("div.ls-seg.ls-note-clear", { role: "radiogroup", "aria-label": "Clear after" });
    const paintSeg = () => {
      const opts = [...(had && d.me.noteUntil ? [["keep", clearsText(d.me.noteUntil).replace(/^Clears /, "").replace(/^in /, "In ").replace(/^at /, "At ")]] : []), ...CLEAR_AFTER];
      seg.replaceChildren(...opts.map(([k, label]) => h("button.ls-seg-btn" + (pick === k ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(pick === k), onclick: () => { pick = k; paintSeg(); } }, label)));
    };
    paintSeg();
    const err = h("div.ls-form-err");
    const preview = h("div.ls-note-preview", { "aria-hidden": "true" }, avatar(d.me, 36, core.shownStatus()),
      h("div.ls-grow.ls-ell", null, h("div.ls-name.ls-ell", { text: d.me.name }), h("div.ls-sub.ls-ell.ls-pline.note", null, previewText)));
    let busy = false;
    const save = async (close, text) => {
      if (busy) return;
      busy = true;
      err.textContent = "";
      try {
        await core.setNote(text, !text ? null : pick === "keep" ? d.me.noteUntil : untilFor(pick));
        close();
      } catch (e) { err.textContent = e.message; }
      busy = false;
    };
    const body = h("div.ls-form.ls-note-form", null, preview,
      h("label.ls-field", null, h("span.ls-field-label.ls-note-label", null, h("span", { text: "Custom status" }), count), input),
      h("div.ls-field", null, h("span.ls-field-label", { text: "Clear after" }), seg), err);
    S.manage.modal("Set a custom status", body, {
      actions: (close) => {
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(close, input.value.trim()); } });
        return [had ? btn("ls-btn.grey.ls-note-clear-btn", "Clear status", () => save(close, "")) : null, h("span.ls-grow"),
          btn("ls-btn.grey", "Cancel", close), btn("ls-btn", "Save", () => save(close, input.value.trim()))].filter(Boolean);
      },
    });
  };
  function positionStatusMenu() { /* positioned by CSS above the panel */ }

  // ---- main area ----
  function renderMain() {
    const main = h("main.ls-main");
    // Phones: the menu button opens the lists as a drawer; the chat dims behind it (.ls-scrim, a tap there closes it).
    if (ui.drawer && PHONE.matches) main.inert = true;
    const menuBtn = btn("ls-icon.ls-drawer-btn", ic("menu", 20), () => { ui.drawer = !ui.drawer; ui.memberDrawer = false; render(); }, "Menu", { "aria-expanded": String(!!ui.drawer) });
    if (ui.view.kind === "server" && ui.view.voice) main.append(...voiceChannelView(menuBtn));
    else if (ui.view.chat) main.append(...chatView(menuBtn));
    // A server still loading: a channel's shape (header, messages, composer), so nothing jumps when it arrives.
    else if (ui.view.kind === "server" && !currentServer()) {
      main.append(h("div.ls-main-head", { "aria-label": "Loading" }, menuBtn, h("span.ls-side-icon", null, ic("hash", 20)), h("i.ls-skel-line.ls-head-skel")),
        h("div.ls-msgs", null, msgSkeleton()), h("div.ls-composer", null, h("div.ls-composer-box.ls-composer-skel")));
    } else if (ui.view.kind === "server") main.append(h("div.ls-main-head", null, menuBtn, h("b", { text: currentServer()?.server.name || "" })), emptyState("hash", "Pick a channel", "Choose a text channel to read and chat, or a voice channel to hang out."));
    else if (ui.view.home === "lfg" && S.extras) main.append(...S.extras.lfgView(menuBtn));
    else main.append(...friendsView(menuBtn));
    if (ui.error) main.append(h("div.ls-err", { role: "alert" }, h("span.ls-err-ic", null, ic("alert", 15)), h("span.ls-grow", { text: ui.error }), btn("ls-x", ic("x", 16), () => { ui.error = ""; render(); }, "Dismiss")));
    return main;
  }

  function friendsView(menuBtn) {
    const d = core.data;
    const head = h("div.ls-main-head", null, menuBtn, h("span.ls-side-icon", null, ic("users", 20)), h("b", { text: "Friends" }), h("span.ls-head-sep"));
    // (requests waiting show as a red count on the Pending tab, as on the Friends row)
    const tabs = [["online", "Online"], ["all", "All"], ["pending", d.incoming.length ? ["Pending", pill(d.incoming.length)] : "Pending"], ["blocked", "Blocked"]];
    for (const [id, label] of tabs) head.append(btn("ls-tab" + (ui.friendsTab === id ? ".on" : ""), label, () => { ui.friendsTab = id; render(); }, null, { "aria-current": ui.friendsTab === id ? "page" : null }));
    head.append(btn("ls-tab.add" + (ui.friendsTab === "add" ? ".on" : ""), "Add Friend", () => { ui.friendsTab = "add"; render(); }));
    const body = h("div.ls-main-body.ls-friends");
    const list = h("div.ls-friend-list.ls-grow");
    body.append(list);

    // Minecraft (or another game) tab: people in my world, with Kick.
    if (core.game && ui.friendsTab === "online") {
      const inMine = [...d.friends, ...d.parties.flatMap((p) => p.members)]
        .filter((f, i, all) => f.playingWith === meName() && all.findIndex((x) => x.name === f.name) === i);
      if (inMine.length) {
        list.append(h("div.ls-sect", { text: `In your world — ${inMine.length}` }));
        for (const f of inMine) {
          list.append(friendRow(f, [btn("ls-btn.small.grey", "Kick", async () => {
            if (await S.manage.confirm(`Kick ${f.name}`, `Kick ${f.name} from your world?`, { ok: "Kick", danger: true })) core.api("kick", { name: f.name }).then(() => toast(`${f.name} was kicked.`)).catch((e) => toast(e.message, true));
          })]));
        }
      }
    }

    if (ui.friendsTab === "add") {
      const input = h("input.ls-input", { placeholder: "Enter a username", autocomplete: "off", spellcheck: false });
      const go = btn("ls-btn", "Send Friend Request", async () => {
        const name = input.value.trim();
        if (!name) return;
        go.disabled = true;
        try {
          const out = await core.run("request", { name });
          toast(out.friends.some((f) => f.name.toLowerCase() === name.toLowerCase()) ? `You and ${name} are now friends.` : `Friend request sent to ${name}.`);
          input.value = "";
        } catch (e) { toast(e.message, true); }
        go.disabled = false;
      });
      input.onkeydown = (e) => { if (e.key === "Enter") go.click(); };
      list.append(h("div.ls-add-friend", null, h("h3", { text: "Add Friend" }), h("p.ls-sub", { text: "Add a friend with their username. Usernames are case-insensitive." }),
        h("div.ls-add-row", null, input, go)));
      setTimeout(() => input.focus(), 0);
    } else if (ui.friendsTab === "pending") {
      if (!d.incoming.length && !d.outgoing.length) list.append(emptyState("inbox", "No pending requests", "Friend requests you send or get show up here."));
      if (d.incoming.length) list.append(h("div.ls-sect", { text: `Incoming — ${d.incoming.length}` }));
      for (const r of d.incoming) {
        list.append(h("div.ls-friend-row", null, avatar(r, 36), h("div.ls-grow", null, h("div.ls-name", null, S.shownEl(r.name), ...S.nametags(r.name, { max: 6 })), h("div.ls-sub", { text: "Incoming friend request · " + core.ago(r.created) })),
          btn("ls-round.ok", ic("check", 18), () => core.run("respond", { name: r.name, accept: true }).catch((e) => toast(e.message, true)), "Accept"),
          btn("ls-round", ic("x", 18), () => core.run("respond", { name: r.name, accept: false }).catch((e) => toast(e.message, true)), "Ignore"),
          btn("ls-round.warn", ic("ban", 18), async () => {
            if (await S.manage.confirm(`Block ${r.name}`, `Block ${r.name}? They won't be able to find or message you.`, { ok: "Block", danger: true })) core.run("block", { name: r.name }).catch((e) => toast(e.message, true));
          }, "Block")));
      }
      if (d.outgoing.length) list.append(h("div.ls-sect", { text: `Sent — ${d.outgoing.length}` }));
      for (const r of d.outgoing) {
        list.append(h("div.ls-friend-row", null, avatar(r, 36), h("div.ls-grow", null, h("div.ls-name", null, S.shownEl(r.name), ...S.nametags(r.name, { max: 6 })), h("div.ls-sub", { text: "Outgoing friend request · " + core.ago(r.created) })),
          btn("ls-round", ic("x", 18), () => core.run("cancel", { name: r.name }), "Cancel")));
      }
    } else if (ui.friendsTab === "blocked") {
      if (!d.blocked.length) list.append(emptyState("ban", "Nobody's blocked", "People you block can't message you or find you."));
      else list.append(h("div.ls-sect", { text: `Blocked — ${d.blocked.length}` }));
      for (const n of d.blocked) list.append(h("div.ls-friend-row", null, avatar({ name: n }, 36), h("div.ls-grow.ls-name", { text: n }), btn("ls-btn.small.grey", "Unblock", () => core.run("unblock", { name: n }))));
    } else {
      const order = { online: 0, dnd: 1, away: 2, offline: 3 };
      let rows = [...d.friends].sort((a, b) => order[a.status] - order[b.status] || (b.worldCode ? 1 : 0) - (a.worldCode ? 1 : 0) || a.name.localeCompare(b.name));
      if (ui.friendsTab === "online") rows = rows.filter((f) => f.status !== "offline");
      list.append(h("div.ls-sect", { text: `${ui.friendsTab === "online" ? "Online" : "All friends"} — ${rows.length}` }));
      if (!rows.length) {
        list.append(ui.friendsTab === "online" && d.friends.length
          ? emptyState("users", "Nobody's online right now", "Your friends show up here as soon as they open the launcher.", ["See all friends", () => { ui.friendsTab = "all"; render(); }])
          : emptyState("userPlus", "No friends yet", "Add someone with their username to chat, call and see what they play.", ["Add Friend", () => { ui.friendsTab = "add"; render(); }]));
      }
      for (const f of rows) list.append(friendRow(f));
    }

    // Wide screens: who's playing what, each with the game's banner art, what they're doing
    // in it and for how long (counting up in place).
    const nowPlaying = d.friends.filter(playing);
    const activity = h("aside.ls-activity", null, h("h3", { text: "Active Now" }));
    if (!nowPlaying.length) {
      const quiet = emptyState("gamepad", "It's quiet for now…", "When a friend starts a game, like Minecraft or Terraria, it shows up here.");
      quiet.classList.add("ls-activity-empty");
      activity.append(quiet);
    }
    const cards = new Set();
    for (const f of nowPlaying) {
      // The game's banner art (the launcher's own files) behind its name.
      const art = core.boot?.games?.find((g) => g.id === f.game)?.art;
      const banner = h("div.ls-activity-banner", null, h("span.ls-activity-game", null, h("span.ls-live-dot"), core.gameName(f.game)));
      if (GAME_ART.has(art)) banner.style.backgroundImage = `url("/launcher/art/${art}-hero.webp"), linear-gradient(135deg, #22405e, #142333)`;
      const note = core.noteOf(f);
      const sub = note ? expires(h("div.ls-sub.ls-ell.ls-pline.note", { title: note }, h("span.ls-note-text", { text: note })), f.noteUntil)
        : f.status !== "online" ? h("div.ls-sub.ls-ell", { text: STATUS_LABEL[f.status] }) : null;
      const join = f.worldCode && f.playingWith !== meName() && f.game === "minecraft" ? btn("ls-btn.green.small.wide", "Join world", () => ui.joinWorld(f.name, f.worldCode, f.game)) : null;
      const card = h("div.ls-activity-card.ls-click", { onclick: () => ui.openDm(f.name), "data-akey": f.name }, banner,
        h("div.ls-row.ls-activity-who", null, avatar(f, 36, f.status), h("div.ls-grow.ls-ell", null, h("div.ls-name.ls-ell", null, S.shownEl(f.name), ...S.nametags(f.name, { max: 6 })), sub)),
        richPresence(f, { kicker: false, title: false, size: 34 }), join);
      // (a card rises in once, when that friend starts the game: never again on a redraw)
      const key = "act:" + f.name;
      cards.add(key);
      activity.append(arriving(card, changedLately(key, f.game + "|" + f.since, 300), "ls-act-in"));
    }
    // (gone cards are noted as gone, so the same game starting again rises in again)
    for (const k of [...changes.keys()]) if (k.startsWith("act:") && !cards.has(k)) changes.delete(k);
    body.append(activity);
    return [head, body];
  }

  const hovered = (row, f) => (S.extras ? S.extras.hover(row, f) : row);
  function friendRow(f, extra) {
    const row = h("div.ls-friend-row.ls-click", { onclick: () => ui.openDm(f.name), "data-key": (extra ? "w:" : "f:") + f.name },
      avatar(f, 36, f.status), h("div.ls-grow.ls-ell", null, h("div.ls-name", null, S.shownEl(f.name), ...S.nametags(f.name, { max: 6 })), presenceLine(f)));
    // Playing: the game's icon and how long, counting up, at the row's end (the line says what and where).
    if (playing(f) && !extra) {
      row.append(h("div.ls-fr-game", { title: `Playing ${core.gameName(f.game)}` }, gameIcon(f.game, 22), f.since ? since(f.since) : null));
    }
    if (extra) row.append(...extra);
    else {
      if (f.worldCode && f.playingWith !== meName()) row.append(btn("ls-btn.green.small", "Join", () => ui.joinWorld(f.name, f.worldCode, f.game || "minecraft"), "Join their world"));
      // (phones drop the Message button: tapping the row does the same)
      row.append(btn("ls-round.ls-round-msg", ic("chat", 18), () => ui.openDm(f.name), "Message"),
        btn("ls-round", ic("phone", 17), () => voice.join({ with: f.name }, f.name), "Voice call"),
        btn("ls-round", ic("more", 18), (e) => S.manage.profile(f.name, e.currentTarget, null), "More"));
    }
    const unread = core.data.unread[f.name];
    if (unread) row.append(pill(unread, ".inline"));
    return hovered(row, f);
  }

  // ---- chat view ----
  const composer = { key: null, input: null, el: null };
  let msgsEl = null;
  let typingEl = null;
  let replyBar = null;

  const inboxBtn = () => btn("ls-icon", ic("inbox", 19), (e) => openInbox(e.currentTarget), "Inbox: your mentions");
  function chatHeader(c, menuBtn) {
    const head = h("div.ls-main-head", null, menuBtn);
    const d = core.data;
    if (c.channel != null) {
      const ch = channelOf(c.channel);
      head.append(h("span.ls-side-icon", null, ic("hash", 20)), h("b.ls-ell.ls-head-name", { text: ch?.name || "" }));
      if (ch?.topic) head.append(h("span.ls-head-sep"), h("span.ls-sub.ls-ell.ls-grow", { text: ch.topic, title: ch.topic }));
      else head.append(h("span.ls-grow"));
      if (inviteCode()) head.append(btn("ls-btn.small", "Invite to game", () => send(inviteBody(inviteCode())), "Invite everyone in this channel to your game"));
      head.append(btn("ls-icon", ic("pin", 19), (e) => S.manage.pins(c.channel, e.currentTarget), "Pinned messages"),
        membersBtn("users", "Member list"), searchField(), inboxBtn());
    } else if (c.party != null) {
      const p = d.parties.find((x) => x.id === c.party);
      if (!p) return head;
      head.append(groupAvatar(p, 28), h("b.ls-ell.ls-head-name", { text: p.name }), h("span.ls-sub.ls-head-sub", { text: `${p.members.length + 1} members` }), h("span.ls-grow"));
      if (inviteCode()) head.append(btn("ls-btn.small", "Invite to game", () => send(inviteBody(inviteCode())), "Invite everyone here to your game"));
      head.append(btn("ls-icon", ic("phone", 19), () => voice.join({ party: p.id }, p.name), "Start a voice call"),
        btn("ls-icon", ic("edit", 18), () => S.manage.renameGroup(p), "Rename group"),
        membersBtn("users", "Members"), searchField(), inboxBtn());
    } else {
      const f = d.friends.find((x) => x.name === c.dm) || d.dms.find((x) => x.name === c.dm) || { name: c.dm, status: "offline" };
      head.append(avatar(f, 28, f.status), h("div.ls-head-tagged", null, h("b.ls-click.ls-ell.ls-head-name", { text: S.shownEl(f.name), onclick: (e) => S.manage.profile(f.name, e.currentTarget, null) }),
        ...S.nametags(f.name, { max: 6 })),
        h("span.ls-grow.ls-ell.ls-head-pres", null, presenceLine(f)));
      if (f.worldCode && f.playingWith !== meName()) head.append(btn("ls-btn.green.small", "Join world", () => ui.joinWorld(f.name, f.worldCode, f.game || "minecraft")));
      else if (inviteCode()) head.append(btn("ls-btn.small", "Invite to game", () => send(inviteBody(inviteCode())), "Invite them to your game"));
      else if (core.game?.join && f.status === "online" && f.game === core.game.id) head.append(btn("ls-btn.small.grey", "Ask to join", () => send("::ask::")));
      head.append(btn("ls-icon", ic("phone", 19), () => voice.join({ with: f.name }, f.name), "Start a voice call"),
        membersBtn("user", "Profile"), searchField(), inboxBtn());
    }
    return head;
  }

  function chatView(menuBtn) {
    const c = ui.view.chat;
    const key = chatKey(c);
    const st = chats.get(key);
    const head = chatHeader(c, menuBtn);
    // The message list is kept between renders, and render() puts its scroll back.
    if (!msgsEl || msgsEl.dataset.key !== key) {
      stickToBottom = true;
      gapFromBottom = 0;
      const list = msgsEl = h("div.ls-msgs", {
        onscroll: () => {
          if (list !== msgsEl || !msgsVisible()) return;
          rememberScroll();
          const cur = chats.get(key);
          if (list.scrollTop < 80 && cur?.more && !cur.loading) loadChat(true);
        },
        // The list is kept and put back on every redraw, and putting an element back plays its
        // animation again: once a row has arrived, its arrival is taken off.
        // Touch screens have no hover: a tap on a message shows its tools (react, reply...), another hides them.
        onclick: (e) => {
          if (!TOUCH.matches) return;
          const row = e.target.closest(".ls-msg");
          if (!row || e.target.closest("button, a, input, textarea, img, video, .ls-click, .ls-chip, .ls-tools, .ls-reply-ref")) return;
          const was = row.classList.contains("ls-tapped");
          for (const r of list.querySelectorAll(".ls-msg.ls-tapped")) r.classList.remove("ls-tapped");
          if (!was) row.classList.add("ls-tapped");
        },
        // Right-click a message: Discord's message menu (links, pictures and the edit box keep the browser's own).
        oncontextmenu: (e) => {
          if (e.target.closest("a, img, video, input, textarea, .ls-chip") || getSelection()?.toString()) return;
          const row = e.target.closest(".ls-msg[data-id]");
          const cur = chats.get(key);
          const m = row && cur?.msgs.find((x) => x.id === Number(row.dataset.id));
          if (!m || editing === m.id) return;
          e.preventDefault();
          messageMenu(m, currentServer(), cur, { x: e.clientX, y: e.clientY });
        },
        onanimationend: (e) => {
          const t = e.target;
          if (t.classList.contains("ls-msg-in")) t.classList.remove("ls-msg-in", "ls-msg-sent");
          t.classList.remove("ls-chip-pop");
          t.closest(".ls-msg-settle")?.classList.remove("ls-msg-settle");        },
      });
      msgsEl.dataset.key = key;
      paintMessages(st);
    }
    // (kept across redraws like the list: a line that has faded in doesn't fade in again when it's put back)
    typingEl ||= h("div.ls-typing", { "aria-live": "polite", onanimationend: (e) => { if (e.target.parentElement === typingEl) e.target.classList.add("ls-anim-done"); } });
    paintTyping();
    const stage = chatCall(c);
    return [head, stage, inPlace(msgsEl), inPlace(typingEl), inPlace(composerFor(c, st))].filter(Boolean);
  }
  // The chat's own parts (the message list, the typing line, the composer) stay where they are on a
  // redraw of the same page instead of being taken out and put back: putting a long list back made
  // the browser work out every message's styles and layout again, the slowest part of a redraw.
  // While the shown column is kept (render(), keepMain), they're stood in for by a marker.
  let keepMain = null;
  function inPlace(el) {
    if (!el || !keepMain || el.parentElement !== keepMain) return el;
    const mark = document.createComment("kept");
    mark.kept = el;
    return mark;
  }
  // parent's children become kids, leaving the ones it already has (in order) where they are.
  function placeKids(parent, kids) {
    kids = kids.filter((k) => k instanceof Node);
    const want = new Set(kids);
    for (const n of [...parent.childNodes]) if (!want.has(n)) n.remove();
    let cur = parent.firstChild;
    for (const k of kids) {
      if (k === cur) { cur = cur.nextSibling; continue; }
      parent.insertBefore(k, cur);
    }
  }

  // Where the message list is scrolled to, kept while it's on screen. The
  // browser resets a list to the top when render() re-attaches it or the
  // overlay was hidden, so render() puts it back from these.
  let stickToBottom = true;
  let gapFromBottom = 0;
  const msgsVisible = () => !!msgsEl?.isConnected && msgsEl.clientHeight > 0;
  function rememberScroll() {
    if (!msgsVisible()) return;
    gapFromBottom = Math.max(0, msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight);
    stickToBottom = gapFromBottom < 60;
    if (composer.jump) {
      const hide = gapFromBottom < 700;
      if (composer.jump.hidden && !hide) composer.jump.classList.remove("ls-anim-done");
      composer.jump.hidden = hide;
    }
  }
  function restoreScroll() {
    if (!msgsVisible()) return;
    msgsEl.scrollTop = stickToBottom ? msgsEl.scrollHeight : msgsEl.scrollHeight - msgsEl.clientHeight - gapFromBottom;
  }

  function paintChat(why) {
    if (!msgsEl || msgsEl.dataset.key !== chatKey(ui.view.chat)) { render(); return; }
    const st = chats.get(msgsEl.dataset.key);
    rememberScroll();
    const oldHeight = msgsEl.scrollHeight;
    const oldTop = msgsEl.scrollTop;
    paintMessages(st);
    if (why === "older") msgsEl.scrollTop = msgsEl.scrollHeight - oldHeight + oldTop;
    else if (stickToBottom) msgsEl.scrollTop = msgsEl.scrollHeight;
    rememberScroll();
    updateComposerPerms(st);
  }

  function chatTitle(c) {
    if (c.channel != null) return "#" + (channelOf(c.channel)?.name || "");
    if (c.party != null) return core.data.parties.find((p) => p.id === c.party)?.name || "group";
    return c.dm;
  }

  // Loading: message-shaped placeholders (name and time, then a line or two).
  const msgSkeleton = () => h("div.ls-skel-list", { "aria-label": "Loading messages" },
    [0, 1, 2, 3, 4].map(() => h("div.ls-skel-msg", null, h("i.ls-skel-av"), h("div.ls-grow", null, h("i.ls-skel-line.short"), h("i.ls-skel-line")))));

  // Rows are kept between paints and rebuilt only when their message (or
  // what it's drawn with) changed: pictures don't reload, an open edit box
  // keeps its text, and only rows that are really new animate in.
  function paintMessages(st) {
    const c = ui.view.chat;
    const list = msgsEl;
    if (!st?.loaded) {
      list._rows = null;
      list.replaceChildren(st?.failed ? h("div.ls-empty-state.ls-fail", { role: "alert" }, h("div.ls-empty-art", null, ic("wifiOff", 28)),
        h("b", { text: "Couldn't load these messages" }), h("div.ls-sub", { text: st.failed }),
        btn("ls-btn.small.grey", [ic("refresh", 14), "Try again"], () => { st.failed = ""; paintMessages(st); loadChat(); })) : msgSkeleton());
      return;
    }
    const srv = c.channel != null ? currentServer() : null;
    const me = core.data.me;
    // Anything every row is drawn with: when it changes, every row is rebuilt.
    const epoch = JSON.stringify([srv && [srv.roles.map((r) => [r.id, r.color, r.name, r.position]), srv.members.map((m) => [m.name, m.nick, m.roles])],
      core.data.blocked, core.pref("muted"), me.name, me.avatar || "", emo.ready, st.perms, emo.quick(3)]);
    const live = list._rows && list._epoch === epoch;
    const old = live ? list._rows : new Map();
    const rows = new Map();
    const out = [];
    const keep = (key, sig, make, isNew) => {
      let hit = old.get(key);
      if (!hit || hit.sig !== sig) {
        const was = hit;
        hit = { sig, el: make() };
        if (live && isNew) hit.el.classList.add(isNew === "settle" ? "ls-msg-settle" : "ls-msg-in");
        // (your own message rises into place from the composer)
        if (live && isNew === "sent") hit.el.classList.add("ls-msg-sent");
        // A reaction that's new or changed on a redrawn row pops (the rest of the row just stays).
        if (live && was) {
          const had = new Set([...was.el.querySelectorAll(".ls-chip[data-react]")].map((c) => c.dataset.react));
          for (const c of hit.el.querySelectorAll(".ls-chip[data-react]")) if (!had.has(c.dataset.react)) c.classList.add("ls-chip-pop");
        }
      }
      rows.set(key, hit);
      out.push(hit.el);
    };
    if (st.more) keep("more", "", () => h("div.ls-more", null, h("span.ls-spin"), "Loading older messages…"));
    else {
      const ch = c.channel != null ? channelOf(c.channel) : null;
      const startText = ch ? ch.topic || "This is the start of the channel." : c.party != null ? "This is the start of your group chat." : `This is the start of your conversation with ${c.dm}.`;
      keep("start", JSON.stringify([chatTitle(c), startText]), () => {
        const badge = c.channel != null ? h("div.ls-chat-badge", null, ic("hash", 38))
          : c.party != null ? groupAvatar(core.data.parties.find((p) => p.id === c.party) || { name: chatTitle(c) }, 76)
          : avatar(core.data.friends.find((f) => f.name === c.dm) || { name: c.dm }, 76);
        return h("div.ls-chat-start", null, badge, h("h2", { text: ch ? `Welcome to #${ch.name}!` : chatTitle(c) }), h("p.ls-sub", { text: startText }));
      });
    }
    const blockedNames = new Set(core.data.blocked);
    const shownMax = list._max || 0;
    let prev = null;
    let lastDay = "";
    const items = [...st.msgs, ...(st.pending || []).filter((p) => !p.hidden)];
    const newFrom = newMark?.key === chatKey(c) && newMark.ready ? newMark.from : 0;
    for (const m of items) {
      const day = new Date(m.created).toDateString();
      if (day !== lastDay) { lastDay = day; prev = null; keep("day:" + day, dayLabel(m.created), () => h("div.ls-day", null, h("span", { text: dayLabel(m.created) }))); }
      if (newFrom && m.id === newFrom && !m.local) {
        keep("new", "", () => h("div.ls-new", { role: "separator", "aria-label": "New messages" }, h("span", { text: "New" })));
        prev = null; // the first new message shows who sent it
      }
      if (blockedNames.has(m.from)) {
        keep("b" + m.id, "", () => h("div.ls-blocked-msg", { text: "Message from someone you blocked." }));
        prev = null;
        continue;
      }
      if (srv && !m.mine && S.extras?.isHidden(m.from)) {
        keep("h" + m.id, "", () => h("div.ls-hidden-msg", null, "Message from someone you hid. ", btn("ls-link", "Show their messages", () => S.extras.toggleHidden(m.from))));
        prev = null;
        continue;
      }
      const cont = !!prev && prev.from === m.from && m.created - prev.created < 5 * 60_000 && !m.reply && editing !== m.id;
      const key = m.local || "m" + m.id;
      const sig = JSON.stringify([m.body, m.edited, m.pinned, m.reactions, m.reply, m.state, m.error, m.avatar, m.from, cont, editing === m.id,
        m.body.startsWith("::room::") && S.extras ? S.extras.roomState(m.body, srv) : 0]);
      const isNew = m.local ? !old.has(key) && "sent" : m.id > shownMax && !old.has(key) && (settled.delete(m.id) ? "settle" : true);
      keep(key, sig, () => messageRow(m, cont, srv, st), isNew);
      prev = m;
    }
    if (c.dm && S.extras) {
      for (const inv of (core.data.serverInvites || []).filter((i) => i.by === c.dm)) keep("sinv" + inv.id, String(inv.created), () => h("div.ls-msg", null, S.extras.directInviteCard(inv)), true);
    }
    const last = st.msgs[st.msgs.length - 1];
    // Seen (DMs only: the site knows how far they've read your messages, seenUpTo): their tiny
    // face on the newest of your messages they've read. Once they've written since, it's plain.
    let seenKey = null;
    if (c.dm && st.seenUpTo) {
      for (let i = st.msgs.length - 1; i >= 0; i--) {
        const m = st.msgs[i];
        if (!m.mine) break;
        if (m.id <= st.seenUpTo) { seenKey = "m" + m.id; break; }
      }
    }
    const seenFrom = list._seen?.isConnected ? seenSpot(list, list._seen) : null;
    list._rows = rows;
    list._epoch = epoch;
    list._max = Math.max(shownMax, last?.id || 0);
    // Put the rows in order, moving only what changed.
    const want = new Set(out);
    let cur = list.firstChild;
    for (const el of out) {
      while (cur && !want.has(cur)) { const next = cur.nextSibling; cur.remove(); cur = next; }
      if (cur === el) cur = cur.nextSibling;
      else list.insertBefore(el, cur);
    }
    while (cur) { const next = cur.nextSibling; cur.remove(); cur = next; }
    paintSeen(list, seenKey, seenKey ? rows.get(seenKey)?.el : null, seenFrom, live, c.dm);
    requestAnimationFrame(() => { if (stickToBottom && msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight; });
  }
  // The Seen face sits in its message's own right-hand padding (absolute), so it never
  // moves the chat. It fades in when they first read, glides to a newer message as they
  // read on, and fades away once they write back. (WAAPI, so putting the list back on a
  // redraw doesn't play any of it again.)
  const seenSpot = (list, el) => { const r = el.getBoundingClientRect(), lr = list.getBoundingClientRect(); return [r.left - lr.left, r.top - lr.top + list.scrollTop]; };
  function paintSeen(list, key, row, from, live, name) {
    let mark = list._seen;
    const motion = live && !still() && !!document.body.animate;
    if (!row) {
      list._seen = list._seenKey = null;
      if (!mark?.isConnected) return;
      if (!motion) { mark.remove(); return; }
      const a = mark.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(0.6)" }], { duration: 160, easing: "cubic-bezier(0.5, 0, 0.75, 0)", fill: "forwards" });
      a.onfinish = () => mark.remove();
      setTimeout(() => mark.remove(), 300);
      return;
    }
    const fresh = !mark;
    if (fresh) {
      const who = core.data.friends.find((f) => f.name === name) || core.data.dms?.find((f) => f.name === name) || { name };
      mark = list._seen = h("div.ls-seen-mark", { role: "img", title: `Seen by ${name}`, "aria-label": `Seen by ${name}` }, avatar(who, 16));
    }
    const moved = !fresh && list._seenKey !== key;
    list._seenKey = key;
    if (mark.parentElement !== row) row.append(mark);
    if (!motion) return;
    if (fresh) mark.animate([{ opacity: 0, transform: "scale(0.5)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.18)" });
    else if (moved && from) {
      const to = seenSpot(list, mark);
      const dx = from[0] - to[0], dy = from[1] - to[1];
      if (Math.abs(dy) < list.clientHeight) mark.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], GLIDE);
    }
  }

  function mentionsMe(m, srv) {
    if (m.mine) return false;
    if (findMentions(m.body, [meName()]).length) return true;
    if (srv && /(^|\s)@(everyone|here)\b/.test(m.body)) return true;
    if (srv) {
      const mine = memberOf(srv, meName())?.roles || [];
      for (const x of m.body.matchAll(/<@&(\d+)>/g)) if (mine.includes(Number(x[1]))) return true;
    }
    return false;
  }

  function messageRow(m, cont, srv, st) {
    const member = srv ? memberOf(srv, m.from) : null;
    const who = m.mine ? core.data.me : { name: m.from, avatar: m.avatar };
    const row = h("div.ls-msg" + (cont ? ".cont" : "") + (mentionsMe(m, srv) ? ".mention" : "") + (m.pinned ? ".pinned" : "")
      + (m.local ? (m.state === "failed" ? ".failed" : ".pending") : ""));
    if (!m.local) row.dataset.id = m.id;
    const full = new Date(m.created).toLocaleString([], { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
    if (m.reply) {
      row.append(h("div.ls-reply-ref", { onclick: () => { if (!m.reply.deleted) jumpToMessage(m.reply.id); } }, h("span.ls-reply-curve"),
        h("b", null, m.reply.from ? ["@", S.nameEl(displayName(srv, m.reply.from))] : ""), " ",
        h("span.ls-ell", { text: m.reply.deleted ? "Original message was deleted" : previewText(m.reply.body) })));
    }
    const left = cont ? h("div.ls-msg-gutter", null, h("time.ls-msg-time", { text: clock(m.created), title: full }))
      : h("div.ls-msg-av.ls-click", { onclick: (e) => S.manage.profile(m.from, e.currentTarget, srv) }, avatar(who, 40));
    const content = h("div.ls-msg-body.ls-grow");
    if (!cont) {
      const color = topColor(srv, member);
      const day = dayLabel(m.created);
      content.append(h("div.ls-msg-head", null,
        h("b.ls-click", { text: S.nameEl(displayName(srv, m.from)), style: color ? { color } : null, onclick: (e) => S.manage.profile(m.from, e.currentTarget, srv) }),
        ...S.nametags(m.from, { max: 6 }),
        h("time.ls-sub.ls-msg-stamp", { text: `${day === "Today" || day === "Yesterday" ? day + " at" : new Date(m.created).toLocaleDateString()} ${clock(m.created)}`, title: full }),
        m.pinned ? h("span.ls-sub.ls-pinned-ic", { title: "Pinned" }, ic("pin", 13)) : null));
    }
    content.append(messageBody(m, srv, st));
    if (m.state === "failed") {
      content.append(h("div.ls-msg-fail", { role: "alert" }, ic("alert", 14), h("span.ls-grow", { text: m.error ? `Not sent: ${m.error}` : "Not sent." }),
        btn("ls-fail-btn", [ic("refresh", 13), "Retry"], () => retrySend(m), "Send it again"), btn("ls-fail-btn.del", [ic("trash", 13), "Delete"], () => discardSend(m), "Throw it away")));
    }
    row.append(h("div.ls-msg-line", null, left, content));
    if (!m.local) lazyTools(row, () => messageTools(m, srv, st), m.id);
    return row;
  }
  // A message's hover toolbar (reactions, reply, edit, pin, delete, more) is about 15 elements; on
  // every message of a long chat that was most of the chat, rebuilt on every redraw, which a
  // Chromebook felt on each keystroke and scroll. It's built the first time the pointer, a tap or
  // the keyboard reaches its message, and straight away for the one last reached (so a redraw
  // under a resting pointer keeps it).
  let toolsAt = null;
  function lazyTools(row, make, id) {
    const add = () => {
      if (row.cxTools) return;
      row.cxTools = true;
      toolsAt = id;
      row.append(make());
    };
    if (id === toolsAt) { add(); return; }
    row.addEventListener("pointerenter", add, { once: true });
    row.addEventListener("focusin", add, { once: true });
  }
  const previewText = (body) => body.startsWith("::img::") ? "Picture" : body.startsWith("::imgs::") ? (body.includes("\n") ? body.slice(body.indexOf("\n") + 1) : "Pictures") : body.startsWith("::room::") ? "Game room" : body.startsWith("::gif::") ? "GIF" : body.startsWith("::invite::") ? "Game invite" : body.startsWith("::ask::") ? "Asked to join" : body;
  function jumpTo(id) {
    const el = msgsEl?.querySelector(`[data-id="${id}"]`);
    if (!el) return;
    // (far away: straight there, like Discord; close by: a short glide)
    const box = msgsEl.getBoundingClientRect(), r = el.getBoundingClientRect();
    const far = Math.abs(r.top - box.top - box.height / 2) > box.height * 2;
    el.scrollIntoView({ block: "center", behavior: still() || far ? "auto" : "smooth" });
    // (a soft accent wash that swells and fades on the row: a layer's opacity, see .ls-msg.flash)
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 1600);
  }

  function messageTools(m, srv, st) {
    const tools = h("div.ls-tools");
    if (canReact(st)) {
      for (const e of emo.quick(3)) tools.append(btn("ls-tool-emoji", emo.img(e), () => { emo.remember(e); react(m.id, e); }, emo.nameOf(e) ? `React with :${emo.nameOf(e)}:` : "React"));
      tools.append(h("span.ls-tool-sep"));
      tools.append(btn("", ic("smilePlus", 18), (e) => emo.picker(e.currentTarget, (u) => react(m.id, u), { games: true }), "Add reaction"));
    }
    if (canReply(st)) tools.append(btn("", ic("reply", 18), () => startReply(m), "Reply"));
    if (m.mine && !m.body.startsWith("::")) tools.append(btn("", ic("edit", 17), () => { editing = m.id; paintChat(); }, "Edit"));
    if (canPin(st)) tools.append(btn("", ic(m.pinned ? "pinOff" : "pin", 17), () => togglePin(m), m.pinned ? "Unpin" : "Pin"));
    // (Shift held over a message: Discord's quick delete, no question)
    if (canDelete(m, st)) tools.append(btn("ls-tool-danger", ic("trash", 17), (e) => deleteMessage(m, srv, st, e.shiftKey), "Delete (Shift-click skips the question)"));
    tools.append(btn("", ic("more", 18), (e) => messageMenu(m, currentServer(), chats.get(chatKey(ui.view.chat)) || st, e.currentTarget), "More"));
    return tools;
  }
  // The message as the delete dialog shows it.
  function messagePreview(m, srv, st) {
    const box = h("div.ls-msg.ls-msg-preview");
    box.append(h("div.ls-msg-line", null, h("div.ls-msg-av", null, avatar(m.mine ? core.data.me : { name: m.from, avatar: m.avatar }, 40)),
      h("div.ls-msg-body.ls-grow", null, h("div.ls-msg-head", null, h("b", { text: S.nameEl(displayName(srv, m.from)) }), ...S.nametags(m.from, { max: 6 }), h("span.ls-sub", { text: clock(m.created) })),
        messageBody({ ...m, reactions: [] }, srv, { ...st, perms: 0 }))));
    return box;
  }
  const canReact = (st) => ui.view.chat?.channel == null || has(st?.perms ?? 0, P.ADD_REACTIONS);

  // A floating tooltip (who reacted; a server's name beside the rail with side = "right").
  let tipEl = null;
  let tipAnchor = null;
  // how: "hover" (closes when the mouse leaves), "focus", or "hold" (long-press / right-click: stays till it goes away)
  function showTip(anchor, content, side, how = "hover") {
    hideTip();
    tipByHover = how === "hover"; tipHeld = how === "hold";
    tipEl = h("div.ls-tip.ls-theme" + (side ? ".side" : ""), { role: "tooltip" }, content);
    tipAnchor = anchor;
    document.body.append(tipEl);
    watchTip();
    const r = anchor.getBoundingClientRect();
    const w = tipEl.offsetWidth;
    if (side) {
      tipEl.style.left = r.right + 14 + "px";
      tipEl.style.top = Math.max(8, r.top + r.height / 2 - tipEl.offsetHeight / 2) + "px";
      return;
    }
    tipEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
    const top = r.top - tipEl.offsetHeight - 8;
    tipEl.style.top = (top < 8 ? r.bottom + 8 : top) + "px";
  }
  function hideTip() { tipEl?.remove(); tipEl = tipAnchor = null; clearInterval(tipWatch); tipWatch = 0; }
  // pointerleave never fires when the icon goes away under a still mouse (social closed, view
  // changed, the tab lost focus), so while a tip is up it checks its icon is still there and hovered.
  let tipWatch = 0, tipByHover = false, tipHeld = false;
  const tipGone = () => {
    const a = tipAnchor;
    return !a || !a.isConnected || !a.getClientRects().length
      || (tipByHover ? !a.matches(":hover") : !a.matches(":hover") && document.activeElement !== a && !tipHeld)
      || (a.checkVisibility && !a.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  };
  const watchTip = () => { clearInterval(tipWatch); tipWatch = setInterval(() => { if (tipGone()) hideTip(); }, 150); };
  addEventListener("blur", () => hideTip());
  document.addEventListener("visibilitychange", () => { if (document.hidden) hideTip(); });
  document.addEventListener("keydown", () => { if (tipEl) queueMicrotask(() => { if (tipGone()) hideTip(); }); }, true);
  // Rail icons name themselves on hover, to the right like Discord's (mouse only: a tap just opens it).
  const railTip = (label) => ({
    onpointerenter: (e) => { if (e.pointerType === "mouse" && !ui.dragging) showTip(e.currentTarget, h("b", { text: label }), "right"); },
    onpointerleave: hideTip,
    onpointerdown: hideTip,
  });
  function reactTip(r) {
    const me = meName();
    const names = r.names.map((n) => (n === me ? "you" : n));
    const shown = names.slice(0, 12);
    const more = r.n - shown.length;
    let who = shown.length === 1 ? shown[0]
      : more > 0 ? shown.join(", ")
        : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
    if (more > 0) who += ` and ${more} more`;
    who = who.replace(/^you/, "You");
    const name = emo.nameOf(r.emoji);
    return h("div.ls-tip-react", null, emo.img(r.emoji, "ls-emoji-big"),
      h("div", null, h("b", { text: who }), h("span", { text: ` reacted${name ? ` with :${name}:` : ""}` })));
  }
  // A reaction shows at once; the server's answer (or its refusal) settles it.
  function react(id, emoji) {
    const me = meName();
    const undo = patchLocal(id, (m) => {
      const r = m.reactions.find((x) => x.emoji === emoji);
      if (r?.mine) {
        Object.assign(r, { n: r.n - 1, mine: false, names: r.names.filter((n) => n !== me) });
        if (r.n <= 0) m.reactions = m.reactions.filter((x) => x !== r);
      } else if (r) Object.assign(r, { n: r.n + 1, mine: true, names: [...r.names, me] });
      else m.reactions.push({ emoji, n: 1, mine: true, names: [me] });
      return m;
    });
    return core.api("react", { id, emoji }).then(() => loadChat()).catch((e) => { undo(); toast(e.message, true); });
  }

  // Discord's markdown: **bold**, *italic* / _italic_, ***both***, __underline__, ~~strike~~,
  // ||spoilers||, `code`, ```code blocks```, [masked](https://links), links and mentions, and
  // whole lines: > quotes (>>> quotes the rest), # / ## / ### headers, -# small text, - and 1. lists.
  // Everything is built as DOM text.
  function richText(text, srv) {
    const box = h("div.ls-msg-text");
    const parts = text.split(/(```[\s\S]*?```)/);
    for (const part of parts) {
      if (/^```[\s\S]*```$/.test(part)) { box.append(h("pre.ls-code", { text: part.slice(3, -3).replace(/^\w*\n/, "").replace(/\n$/, "") })); continue; }
      blocks(part, box, srv, false);
    }
    return box;
  }
  function blocks(text, into, srv, quoted) {
    const lines = text.split("\n");
    let buf = [];
    const flush = () => { if (buf.length) { inline(buf.join("\n"), into, srv); buf = []; } };
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      let m;
      if (!quoted && /^>>> /.test(ln)) {
        flush();
        blocks([ln.slice(4), ...lines.slice(i + 1)].join("\n"), into.appendChild(h("blockquote.ls-md-quote")), srv, true);
        return;
      }
      if (!quoted && /^> /.test(ln)) {
        flush();
        const got = [];
        while (i < lines.length && /^> /.test(lines[i])) got.push(lines[i++].slice(2));
        i--;
        blocks(got.join("\n"), into.appendChild(h("blockquote.ls-md-quote")), srv, true);
        continue;
      }
      if ((m = /^(#{1,3}) (.*\S.*)$/.exec(ln))) { flush(); inline(m[2], into.appendChild(h("div.ls-md-h" + m[1].length)), srv); continue; }
      if ((m = /^-# (.*\S.*)$/.exec(ln))) { flush(); inline(m[1], into.appendChild(h("div.ls-md-sub")), srv); continue; }
      if (/^\s*[-*] \S/.test(ln)) {
        flush();
        const ul = into.appendChild(h("ul.ls-md-list"));
        while (i < lines.length && /^\s*[-*] \S/.test(lines[i])) {
          const li = ul.appendChild(h("li" + (/^\s{2,}/.test(lines[i]) ? ".sub" : "")));
          inline(lines[i++].replace(/^\s*[-*] /, ""), li, srv);
        }
        i--;
        continue;
      }
      if ((m = /^(\d{1,4})\. \S/.exec(ln))) {
        flush();
        const ol = into.appendChild(h("ol.ls-md-list", { start: Number(m[1]) }));
        while (i < lines.length && /^\d{1,4}\. \S/.test(lines[i])) inline(lines[i++].replace(/^\d{1,4}\. /, ""), ol.appendChild(h("li")), srv);
        i--;
        continue;
      }
      buf.push(ln);
    }
    flush();
  }
  const INLINE_RE = /(\[[^\]\n]{1,200}\]\(https?:\/\/[^\s)<>"]+\))|(https?:\/\/[^\s<>"]+)|(`[^`\n]+`)|(\|\|[^|\n]+?\|\|)|(\*\*\*[^*\n]+\*\*\*)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(~~[^~\n]+~~)|(\*[^*\n]+\*)|((?<![A-Za-z0-9_])_[^_\n]+_(?![A-Za-z0-9_]))|(<@&\d+>)|(@(?:everyone|here)\b)/g;
  function inline(text, into, srv) {
    let at = 0;
    for (const m of text.matchAll(INLINE_RE)) {
      if (m.index > at) withMentions(text.slice(at, m.index), into, srv);
      const t = m[0];
      if (m[1]) {
        const [, label, url] = /^\[([^\]]+)\]\((.+)\)$/.exec(t);
        inline(label, into.appendChild(h("a", { href: url, target: "_blank", rel: "noopener noreferrer", title: url })), srv);
      } else if (m[2]) into.append(h("a", { href: t, target: "_blank", rel: "noopener noreferrer", text: t }));
      else if (m[3]) into.append(h("code", { text: t.slice(1, -1) }));
      else if (m[4]) {
        // (a spoiler: hidden until it's clicked, like Discord's)
        const sp = h("span.ls-spoiler", { role: "button", tabIndex: 0, title: "Spoiler", "aria-label": "Spoiler, click to show",
          onclick: (e) => { if (sp.classList.contains("shown")) return; e.preventDefault(); e.stopPropagation(); sp.classList.add("shown"); for (const a of ["role", "title", "aria-label", "tabindex"]) sp.removeAttribute(a); },
          onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") sp.click(); } });
        inline(t.slice(2, -2), into.appendChild(sp), srv);
      } else if (m[5]) inline(t.slice(3, -3), into.appendChild(h("strong")).appendChild(h("em")), srv);
      else if (m[6]) inline(t.slice(2, -2), into.appendChild(h("strong")), srv);
      else if (m[7]) inline(t.slice(2, -2), into.appendChild(h("u")), srv);
      else if (m[8]) inline(t.slice(2, -2), into.appendChild(h("s")), srv);
      else if (m[9] || m[10]) inline(t.slice(1, -1), into.appendChild(h("em")), srv);
      else if (m[11]) {
        const role = srv?.roles.find((r) => r.id === Number(t.slice(3, -1)));
        into.append(h("span.ls-mention", { text: "@" + (role?.name || "deleted-role"), style: role?.color ? { color: role.color } : null }));
      } else if (m[12]) into.append(h("span.ls-mention", { text: t }));
      at = m.index + t.length;
    }
    if (at < text.length) withMentions(text.slice(at), into, srv);
  }
  // Plain text with its @username mentions (shown by nickname / display name; click for the profile).
  function withMentions(text, into, srv) {
    let at = 0;
    for (const x of findMentions(text, knownNames(srv), true)) {
      if (x.at > at) emo.render(text.slice(at, x.at), into);
      into.append(h("span.ls-mention.ls-click", { title: x.name, onclick: (e) => S.manage.profile(x.name, e.currentTarget, srv) }, "@", S.nameEl(displayName(srv, x.name))));
      at = x.at + x.len;
    }
    if (at < text.length) emo.render(text.slice(at), into);
  }

  // ---- jumping to a message that may not be loaded yet (search, inbox, replies) ----
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  // Waits for the chat `key` to open and load, then pages back through older messages
  // (60 at a time, as far as 40 pages) until the message is there, and flashes it.
  async function jumpToMessage(id, key = chatKey(ui.view.chat)) {
    for (let tries = 0; tries < 120; tries++) {
      if (chatKey(ui.view.chat) !== key) { await nap(100); continue; }
      const st = chats.get(key);
      if (!st?.loaded || st.loading) { await nap(100); continue; }
      if (st.msgs.some((m) => m.id === id)) {
        stickToBottom = false;
        await nap(30);
        jumpTo(id);
        // (a redraw right after paging back can put the old place back: check, and go again)
        await nap(450);
        const el = msgsEl?.querySelector(`[data-id="${id}"]`);
        const box = msgsEl?.getBoundingClientRect();
        const r = el?.getBoundingClientRect();
        if (el && box && (r.bottom < box.top || r.top > box.bottom)) { stickToBottom = false; el.scrollIntoView({ block: "center" }); }
        return true;
      }
      if (!st.more) break;
      await loadChat(true);
    }
    toast("That message couldn't be found. It may have been deleted.", true);
    return false;
  }

  // ---- search (the box at the top right of a chat, results in the right-hand column) ----
  // Filters like Discord's: from:, mentions:, has:, in: (a server's channel), pinned:, before:, during:, after:.
  const SEARCH_FILTERS = [
    { key: "from", ex: "user", what: "Messages someone sent" },
    { key: "mentions", ex: "user", what: "Messages that @mention someone" },
    { key: "has", ex: "link, embed, image, gif or video", what: "" },
    { key: "in", ex: "channel", what: "", server: true },
    { key: "pinned", ex: "true", what: "Only pinned messages", server: true },
    { key: "before", ex: "date", what: "" },
    { key: "during", ex: "date", what: "" },
    { key: "after", ex: "date", what: "" },
  ];
  const HAS_KINDS = ["link", "embed", "image", "gif", "video"];
  ui.search = null; // {key, text, q, page, sort, loading, out, error}
  const searchScope = () => {
    const c = ui.view.chat;
    if (!c) return null;
    if (c.channel != null) return { key: "s:" + ui.view.server, body: { server: ui.view.server }, server: true, name: currentServer()?.server?.name || "this server" };
    if (c.party != null) return { key: "p:" + c.party, body: { party: c.party }, name: chatTitle(c) };
    return { key: "u:" + c.dm, body: { with: c.dm }, name: c.dm };
  };
  // A typed date: 2026-11-27, 11/27/2026, today, yesterday. The page's own midnight, in ms.
  function dayOf(v) {
    const t = String(v).toLowerCase();
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    if (t === "today") return d.getTime();
    if (t === "yesterday") { d.setDate(d.getDate() - 1); return d.getTime(); }
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(t);
    if (m) return new Date(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1] - 1, +m[2]).getTime();
    return null;
  }
  function parseSearch(text) {
    const q = { words: [], has: [] };
    for (const m of String(text).matchAll(/([a-z]+):(?:"([^"]*)"|(\S*))|"([^"]+)"|(\S+)/gi)) {
      if (m[1]) {
        const k = m[1].toLowerCase();
        const v = (m[2] ?? m[3] ?? "").trim();
        if (!v) continue;
        if (k === "from" || k === "mentions") q[k] = v.replace(/^@/, "");
        else if (k === "has") q.has.push(...v.toLowerCase().split(",").filter((x) => HAS_KINDS.includes(x)));
        else if (k === "in") q.in = v.replace(/^#/, "").toLowerCase();
        else if (k === "pinned") q.pinned = /^(true|yes|1)$/i.test(v);
        else if (k === "before" || k === "after" || k === "during" || k === "on") { const at = dayOf(v); if (at != null) q[k === "on" ? "during" : k] = at; }
        else q.words.push(m[0]);
      } else q.words.push(m[4] ?? m[5]);
    }
    return q;
  }
  async function runSearch(text, page = 0, sort = ui.search?.sort || "new") {
    const scope = searchScope();
    if (!scope) return;
    const q = parseSearch(text);
    const body = { ...scope.body, q: q.words.join(" "), page, sort };
    for (const k of ["from", "mentions", "before", "after", "during"]) if (q[k] != null) body[k] = q[k];
    if (q.has.length) body.has = q.has;
    if (q.pinned) body.pinned = true;
    if (q.in && scope.server) {
      const ch = currentServer()?.channels.find((x) => x.kind === "text" && x.name.toLowerCase() === q.in);
      if (!ch) { ui.search = { key: scope.key, text, q, page, sort, out: { total: 0, results: [], pages: 0 } }; openSearchPanel(); return; }
      body.channel = ch.id;
    }
    const mine = ui.search = { key: scope.key, text, q, page, sort, loading: true, out: ui.search?.key === scope.key ? ui.search.out : null };
    openSearchPanel();
    try {
      const out = await core.api("search", body);
      if (ui.search !== mine) return;
      mine.out = out;
      mine.error = "";
    } catch (e) {
      if (ui.search !== mine) return;
      mine.error = e.message;
    }
    mine.loading = false;
    render();
    ui.root?.querySelector(".ls-search-list")?.scrollTo(0, 0);
  }
  function openSearchPanel() {
    if (NARROW.matches) { ui.memberDrawer = true; ui.drawer = false; }
    render();
  }
  function closeSearch() {
    ui.search = null;
    if (searchBox) searchBox.input.value = "";
    if (NARROW.matches) ui.memberDrawer = false;
    render();
  }
  // The search box is kept across redraws (like the find box), so typing never loses its place.
  let searchBox = null;
  function searchField() {
    const scope = searchScope();
    if (!searchBox) {
      const input = h("input.ls-search-input", { type: "search", placeholder: "Search", spellcheck: false, autocomplete: "off", "aria-label": "Search messages" });
      const clear = btn("ls-search-x", ic("x", 14), () => { closeSearch(); input.focus(); }, "Clear search");
      searchBox = h("label.ls-search", null, input, h("span.ls-search-ic", null, ic("search", 15)), clear);
      searchBox.input = input;
      const sug = { el: null, items: [], index: -1 };
      searchBox.sug = sug;
      const hideSug = () => { sug.el?.remove(); sug.el = null; sug.items = []; sug.index = -1; };
      const paint = () => {
        const sc = searchScope();
        if (!sc || sug.quiet || document.activeElement !== input) return hideSug();
        const upto = input.value.slice(0, input.selectionStart);
        const tok = /(?:^|\s)([a-z]+):("?)([^"\s]*)$/i.exec(upto);
        let title = "";
        let items = [];
        if (tok) {
          const k = tok[1].toLowerCase();
          const q = tok[3].toLowerCase();
          const from = upto.length - tok[0].trimStart().length;
          const put = (value) => ({ from, insert: `${k}:${/\s/.test(value) ? `"${value}"` : value} ` });
          if (k === "from" || k === "mentions") {
            title = k === "from" ? "From user" : "Mentions user";
            const srv = sc.server ? currentServer() : null;
            const people = srv ? srv.members.map((m) => ({ name: m.name, shown: m.nick || S.shown(m.name), av: m }))
              : [...new Set([meName(), ...(core.data.parties.find((p) => "p:" + p.id === sc.key)?.members || []).map((m) => m.name), ...(sc.body.with ? [sc.body.with] : [])])].map((n) => ({ name: n, shown: S.shown(n), av: n === meName() ? core.data.me : { name: n } }));
            items = people.filter((p) => !q || p.name.toLowerCase().includes(q) || String(p.shown).toLowerCase().includes(q)).slice(0, 8)
              .map((p) => ({ ...put(p.name), icon: avatar(p.av, 20), label: p.shown, sub: p.shown !== p.name ? p.name : "" }));
          } else if (k === "has") {
            title = "Message contains";
            items = HAS_KINDS.filter((x) => x.startsWith(q)).map((x) => ({ ...put(x), icon: ic(x === "link" || x === "embed" ? "globe" : x === "video" ? "video" : "image", 16), label: x }));
          } else if (k === "in" && sc.server) {
            title = "In channel";
            items = (currentServer()?.channels || []).filter((ch) => ch.kind === "text" && ch.name.toLowerCase().includes(q)).slice(0, 8).map((ch) => ({ ...put(ch.name), icon: ic("hash", 16), label: ch.name }));
          } else if (k === "pinned" && sc.server) {
            title = "Pinned";
            items = ["true", "false"].filter((x) => x.startsWith(q)).map((x) => ({ ...put(x), icon: ic("pin", 16), label: x }));
          } else if (["before", "after", "during", "on"].includes(k)) {
            title = "Date";
            const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            const today = new Date();
            const yesterday = new Date(Date.now() - 86_400_000);
            items = [["today", iso(today)], ["yesterday", iso(yesterday)]].filter(([w]) => w.startsWith(q)).map(([w, d]) => ({ ...put(w), icon: ic("clock", 16), label: w, sub: d }));
            if (!items.length && q) items = [{ none: true, label: "Type a date like 2026-11-27" }];
          }
        } else if (!/\S$/.test(upto)) {
          title = "Search options";
          items = SEARCH_FILTERS.filter((f) => !f.server || sc.server).map((f) => ({ from: upto.length, insert: f.key + ":", filter: f }));
        }
        if (!items.length) return hideSug();
        sug.items = items;
        if (sug.index >= items.length) sug.index = items.length - 1;
        sug.el?.remove();
        const box = sug.el = h("div.ls-search-pop.ls-theme", { role: "listbox", onmousedown: (e) => e.preventDefault() }, h("div.ls-ac-title", { text: title }));
        items.forEach((it, i) => {
          if (it.none) { box.append(h("div.ls-sub.ls-search-none", { text: it.label })); return; }
          box.append(h("div.ls-search-opt" + (i === sug.index ? ".on" : ""), { role: "option", onmousedown: (e) => { e.preventDefault(); pick(i); } },
            it.filter ? [h("b", { text: it.filter.key + ":" }), h("span.ls-sub", { text: " " + it.filter.ex })] : [it.icon || null, h("span.ls-ell", { text: it.label }), it.sub ? h("span.ls-sub.ls-ell", { text: it.sub }) : null]));
        });
        document.body.append(box);
        const r = input.getBoundingClientRect();
        const w = Math.max(260, r.width);
        Object.assign(box.style, { left: Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + "px", top: r.bottom + 6 + "px", width: w + "px" });
      };
      const pick = (i) => {
        const it = sug.items[i];
        if (!it || it.none) return;
        const end = input.selectionStart;
        input.value = input.value.slice(0, it.from) + it.insert + input.value.slice(end);
        input.selectionStart = input.selectionEnd = it.from + it.insert.length;
        sug.index = -1;
        paint();
      };
      input.addEventListener("input", () => { sug.index = -1; sug.quiet = false; searchBox.classList.toggle("has-text", !!input.value); paint(); });
      input.addEventListener("focus", paint);
      input.addEventListener("click", () => { sug.quiet = false; paint(); });
      input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) hideSug(); }, 0));
      input.addEventListener("keydown", (e) => {
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && sug.items.length) {
          e.preventDefault();
          const n = sug.items.length;
          sug.index = e.key === "ArrowDown" ? (sug.index + 1) % n : (sug.index - 1 + n) % n;
          paint();
          return;
        }
        if (e.key === "Tab" && sug.items.length) { e.preventDefault(); pick(Math.max(0, sug.index)); return; }
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          if (sug.index >= 0) { pick(sug.index); return; }
          // (the options stay away until the box is typed in or clicked again)
          sug.quiet = true;
          hideSug();
          if (input.value.trim()) runSearch(input.value.trim());
          return;
        }
        if (e.key === "Escape") {
          e.stopPropagation();
          if (sug.el) hideSug();
          else if (input.value) closeSearch();
          else input.blur();
        }
      });
    }
    // (another chat: the box shows that chat's search, or nothing)
    const want = ui.search && scope && ui.search.key === scope.key ? ui.search.text : (searchBox.key === scope?.key ? searchBox.input.value : "");
    if (searchBox.key !== scope?.key || (ui.search && ui.search.key === scope?.key)) searchBox.input.value = want;
    searchBox.key = scope?.key;
    searchBox.input.placeholder = scope?.server ? `Search ${scope.name}` : "Search";
    searchBox.classList.toggle("has-text", !!searchBox.input.value);
    return searchBox;
  }
  // Words found in a result, marked.
  function markWords(root, words) {
    const list = words.map((w) => w.replace(/^"|"$/g, "")).filter((w) => w.length > 0).map((w) => w.toLowerCase());
    if (!list.length) return root;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    for (const node of nodes) {
      const text = node.nodeValue;
      const low = text.toLowerCase();
      const hits = [];
      for (const w of list) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) hits.push([i, i + w.length]);
      if (!hits.length) continue;
      hits.sort((a, b) => a[0] - b[0]);
      const frag = document.createDocumentFragment();
      let at = 0;
      for (const [a, b] of hits) {
        if (a < at) continue;
        if (a > at) frag.append(text.slice(at, a));
        frag.append(h("mark.ls-hit-mark", { text: text.slice(a, b) }));
        at = b;
      }
      if (at < text.length) frag.append(text.slice(at));
      node.replaceWith(frag);
    }
    return root;
  }
  // A found message, as the search column and the inbox show it.
  function foundBody(body, srv) {
    if (body.startsWith("::imgs::")) return h("div", { text: previewText(body) });
    if (body.startsWith("::img::")) return h("img.ls-img.small", { src: "/api/img/" + body.slice(7).replace(/[^0-9a-f]/g, ""), alt: "picture", loading: "lazy" });
    if (body.startsWith("::gif::")) { const g = S.gifs?.parse(body); return g ? h("img.ls-img.small", { src: g.url, alt: "GIF", loading: "lazy" }) : h("div.ls-sub", { text: "GIF" }); }
    if (/^::(invite|ask)::/.test(body)) return h("div.ls-sub", { text: previewText(body) });
    return richText(body, srv);
  }
  function foundRow(r, srv, onJump, words) {
    const blockedName = core.data.blocked?.includes(r.from);
    const row = h("div.ls-hit", { role: "button", tabIndex: 0, onclick: onJump, "aria-label": `Message from ${r.from}` },
      h("div.ls-msg-av", null, avatar(r.from === meName() ? core.data.me : { name: r.from, avatar: r.avatar }, 36)),
      h("div.ls-grow.ls-hit-main", null,
        h("div.ls-msg-head", null, h("b", { text: S.nameEl(displayName(srv, r.from)), style: topColor(srv, memberOf(srv, r.from)) ? { color: topColor(srv, memberOf(srv, r.from)) } : null }),
          h("time.ls-sub.ls-msg-stamp", { text: `${new Date(r.created).toLocaleDateString()} ${clock(r.created)}`, title: new Date(r.created).toLocaleString() }),
          r.pinned ? h("span.ls-sub.ls-pinned-ic", { title: "Pinned" }, ic("pin", 13)) : null),
        blockedName ? h("div.ls-sub", { text: "Message from someone you blocked." }) : markWords(foundBody(r.body, srv), words || [])),
      h("span.ls-hit-jump", { text: "Jump" }));
    return row;
  }
  function searchPanel() {
    const s = ui.search;
    const srv = s.key.startsWith("s:") ? currentServer() : null;
    const out = s.out;
    const col = h("aside.ls-members.ls-search-col", { "aria-label": "Search results" });
    const sortBtn = (k, label) => btn("ls-seg-btn" + (s.sort === k ? ".on" : ""), label, () => { if (s.sort !== k) runSearch(s.text, 0, k); });
    col.append(h("div.ls-search-head", null,
      h("b.ls-grow", { text: s.loading && !out ? "Searching…" : `${(out?.total || 0).toLocaleString()} result${out?.total === 1 ? "" : "s"}` }),
      h("div.ls-seg.small", null, sortBtn("new", "Newest"), sortBtn("old", "Oldest")),
      btn("ls-x", ic("x", 18), closeSearch, "Close search")));
    const list = h("div.ls-search-list" + (s.loading ? ".loading" : ""));
    col.append(list);
    if (s.error) list.append(h("div.ls-empty-state.ls-fail", { role: "alert" }, h("div.ls-empty-art", null, ic("wifiOff", 26)), h("b", { text: "Search didn't work" }), h("div.ls-sub", { text: s.error }),
      btn("ls-btn.small.grey", [ic("refresh", 14), "Try again"], () => runSearch(s.text, s.page, s.sort))));
    else if (!out) list.append(h("div.ls-search-wait", null, h("span.ls-spin"), "Searching…"));
    else if (!out.results.length) list.append(emptyState("search", "No results", "Try fewer words, or other filters like from: or has:."));
    else {
      let lastCh = null;
      for (const r of out.results) {
        if (srv && r.channel !== lastCh) {
          lastCh = r.channel;
          list.append(h("div.ls-hit-ch", null, ic("hash", 14), h("span.ls-ell", { text: r.channelName || "channel" })));
        }
        list.append(foundRow(r, srv, () => openFound(r), s.q.words));
      }
      if (out.pages > 1) {
        list.append(h("div.ls-search-pages", null,
          btn("ls-btn.small.grey", [ic("chevronLeft", 14), "Back"], () => runSearch(s.text, s.page - 1, s.sort), "Previous page", { disabled: s.page <= 0 }),
          h("span.ls-sub", { text: `Page ${s.page + 1} of ${out.pages}` }),
          btn("ls-btn.small.grey", ["Next", ic("chevronRight", 14)], () => runSearch(s.text, s.page + 1, s.sort), "Next page", { disabled: s.page + 1 >= out.pages })));
      }
    }
    return col;
  }
  async function openFound(r) {
    if (NARROW.matches) ui.memberDrawer = false;
    if (r.channel != null) {
      if (ui.view.chat?.channel !== r.channel) {
        const ch = currentServer()?.channels.find((x) => x.id === r.channel);
        if (ch) selectChannel(ch);
        else await ui.openServer(ui.view.server, r.channel);
      } else render();
      jumpToMessage(r.id, "c:" + r.channel);
      return;
    }
    render();
    jumpToMessage(r.id);
  }
  const searchHere = () => !!ui.search && ui.search.key === searchScope()?.key && (!NARROW.matches || ui.memberDrawer);

  // ---- inbox: recent @mentions of you ----
  async function openInbox(anchor) {
    const box = h("div.ls-pins.ls-inbox", null, h("div.ls-pins-head", null, ic("inbox", 16), h("b.ls-grow", { text: "Mentions" })), h("div.ls-pins-note.ls-sub", { text: "Loading…" }));
    const pop = S.manage.popover(anchor, box, { below: "end" });
    const fill = async (before) => {
      try {
        const out = await core.api("inbox", before ? { before } : {});
        box.querySelector(".ls-pins-note")?.remove();
        box.querySelector(".ls-inbox-more")?.remove();
        if (!out.mentions.length && !before) {
          box.append(h("div.ls-pins-empty", null, h("div.ls-empty-art", null, ic("inbox", 26)), h("b", { text: "Nothing here yet" }),
            h("div.ls-sub", { text: "When someone @mentions you in a server, it shows up here." })));
        }
        let last = "";
        for (const r of out.mentions) {
          const where = r.serverName + " · #" + r.channelName;
          if (where !== last) {
            last = where;
            box.append(h("div.ls-inbox-where", null, ic("hash", 13), h("b.ls-ell", { text: r.channelName }), h("span.ls-sub.ls-ell", { text: r.serverName })));
          }
          const srv = servers.get(r.server) || null;
          const row = foundRow(r, srv, () => { pop.remove(); ui.openServer(r.server, r.channel); jumpToMessage(r.id, "c:" + r.channel); }, []);
          if (r.unread) row.classList.add("unread");
          box.append(row);
        }
        if (out.more) box.append(btn("ls-btn.small.grey.ls-inbox-more", "Load more", () => fill(out.next)));
      } catch (e) {
        const note = box.querySelector(".ls-pins-note");
        if (note) note.textContent = e.message;
        else toast(e.message, true);
      }
    };
    fill(0);
  }

  // ---- the message menu (right-click a message, or its "…" button) ----
  async function deleteMessage(m, srv, st, skipAsk) {
    if (!skipAsk && !(await S.manage.confirm("Delete message", "Are you sure you want to delete this message?", { ok: "Delete", danger: true, preview: messagePreview(m, srv, st) }))) return;
    const undo = patchLocal(m.id, () => null);
    core.api("delete", { id: m.id }).then(() => loadChat()).catch((err) => { undo(); toast(err.message, true); });
  }
  const canPin = (st) => ui.view.chat?.channel != null && has(st?.perms ?? 0, P.MANAGE_MESSAGES);
  const canDelete = (m, st) => m.mine || canPin(st);
  const canReply = (st) => ui.view.chat?.channel == null || has(st?.perms ?? 0, P.SEND_MESSAGES);
  function togglePin(m) {
    core.api("pin", { id: m.id, pinned: !m.pinned }).then(() => { toast(m.pinned ? "Unpinned." : "Pinned to this channel."); loadChat(); }).catch((e) => toast(e.message, true));
  }
  function startReply(m) { replyTo = { id: m.id, from: m.from, body: m.body }; paintReply(); composer.input?.focus(); }
  function messageMenu(m, srv, st, where) {
    const anchor = where instanceof Element ? where : { getBoundingClientRect: () => ({ left: where.x, right: where.x, top: where.y, bottom: where.y }) };
    const rowEl = () => msgsEl?.querySelector(`.ls-msg[data-id="${m.id}"]`);
    const box = h("div.ls-menu.static.ls-msg-menu", { role: "menu", "aria-label": "Message" });
    let pop = null;
    const item = (icon, label, run, cls = "") => box.append(h("button.ls-menu-item" + cls, { type: "button", role: "menuitem", onclick: () => { pop?.remove(); run(); } }, h("span.ls-grow", { text: label }), ic(icon, 16)));
    const sep = () => box.append(h("div.ls-menu-sep"));
    const text = !m.body.startsWith("::");
    if (canReact(st)) {
      box.append(h("div.ls-menu-reacts", null, ...emo.quick(4).map((e) => h("button.ls-menu-react", { type: "button", title: emo.nameOf(e) ? `:${emo.nameOf(e)}:` : e, onclick: () => { pop?.remove(); emo.remember(e); react(m.id, e); } }, emo.img(e)))));
      item("smilePlus", "Add Reaction", () => emo.picker(rowEl()?.querySelector(".ls-tools") || rowEl() || anchor, (u) => react(m.id, u), { games: true }));
    }
    if (m.mine && text) item("edit", "Edit Message", () => { editing = m.id; paintChat(); });
    if (canReply(st)) item("reply", "Reply", () => startReply(m));
    if (box.childElementCount) sep();
    if (canPin(st)) item(m.pinned ? "pinOff" : "pin", m.pinned ? "Unpin Message" : "Pin Message", () => togglePin(m));
    if (text) item("copy", "Copy Text", () => navigator.clipboard?.writeText(m.body).then(() => toast("Copied."), () => toast("Couldn't copy.", true)));
    item("copy", "Copy Message ID", () => navigator.clipboard?.writeText(String(m.id)).then(() => toast("Copied."), () => toast("Couldn't copy.", true)));
    if (m.mine && (m.body.startsWith("::img::") || m.body.startsWith("::imgs::"))) {
      const ids = m.body.startsWith("::img::") ? [m.body.slice(7).replace(/[^0-9a-f]/g, "")] : S.extras.parseImgs(m.body).ids;
      item("userPlus", ids.length > 1 ? "Share Pictures to Profile" : "Share to Profile", () => ids.forEach((id) => S.extras.shareShot(id)));
    }
    if (!m.mine && S.extras) {
      sep();
      item("alert", "Report Message", () => S.extras.report({ name: m.from, msg: m.id }), ".danger");
      item("ban", `Block ${m.from}`, async () => { if (await S.manage.confirm(`Block ${m.from}`, `Block ${m.from}? They can't message you, and their messages are hidden from you everywhere.`, { ok: "Block", danger: true })) core.run("block", { name: m.from }).catch((e) => toast(e.message, true)); }, ".danger");
      if (ui.view.chat?.channel != null) item("x", S.extras.isHidden(m.from) ? "Show Their Server Messages" : "Hide Their Messages in Servers", () => S.extras.toggleHidden(m.from));
    }
    if (canDelete(m, st)) { sep(); item("trash", "Delete Message", () => deleteMessage(m, srv, st), ".danger"); }
    pop = S.manage.popover(anchor, box);
    rowEl()?.classList.add("menu-open");
    const off = setInterval(() => { if (!pop.isConnected || pop.classList.contains("out")) { clearInterval(off); rowEl()?.classList.remove("menu-open"); } }, 120);
    setTimeout(() => box.querySelector("button")?.focus({ preventScroll: true }), 0);
    box.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = [...box.querySelectorAll("button")];
      const i = all.indexOf(document.activeElement);
      all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    });
  }

  // ---- quick switcher (Ctrl+K): any friend, DM, group, server or channel ----
  function quickSwitcher() {
    if (document.querySelector(".ls-switcher") || !core.data) return;
    const input = h("input.ls-input.ls-switch-input", { type: "text", placeholder: "Where would you like to go?", spellcheck: false, autocomplete: "off", "aria-label": "Go to" });
    const list = h("div.ls-switch-list", { role: "listbox" });
    const body = h("div.ls-switcher", null, input, list,
      h("div.ls-switch-tip.ls-sub", null, "Start with ", h("b", { text: "@" }), " for people, ", h("b", { text: "#" }), " for channels or ", h("b", { text: "*" }), " for servers. ", h("kbd", { text: "↑" }), h("kbd", { text: "↓" }), " pick, ", h("kbd", { text: "Enter" }), " go."));
    const { close, card } = S.manage.modal("Jump to a conversation", body, {});
    card.classList.add("ls-switch-modal");
    // (focused now, so keys typed right after Ctrl+K land here, not in the message box)
    input.focus();
    const d = core.data;
    const all = [];
    const people = new Map();
    for (const f of [...(d.friends || []), ...(d.dms || [])]) if (!people.has(f.name)) people.set(f.name, f);
    for (const f of people.values()) all.push({ kind: "@", label: S.shown(f.name), sub: S.shown(f.name) !== f.name ? f.name : "", icon: () => avatar(f, 24, f.status), unread: d.unread?.[f.name] || 0, go: () => ui.openDm(f.name) });
    for (const p of d.parties || []) all.push({ kind: "@", label: p.name, sub: `${(p.members?.length || 0) + 1} members`, icon: () => groupAvatar(p, 24), unread: p.unread || 0, go: () => ui.openChat({ party: p.id }) });
    for (const s of d.servers || []) all.push({ kind: "*", label: s.name, sub: "Server", icon: () => serverIcon(s, 24), unread: s.mentions || (s.unread ? 0.5 : 0), go: () => ui.openServer(s.id) });
    for (const [sid, srv] of servers) {
      if (!d.servers?.some((s) => s.id === sid)) continue;
      for (const ch of srv.channels || []) {
        if (ch.kind === "category") continue;
        all.push({ kind: "#", label: ch.name, sub: srv.server?.name || "", icon: () => h("span.ls-side-icon", null, ic(ch.kind === "voice" ? "volume" : "hash", 18)), unread: ch.mentions || (ch.unread ? 0.5 : 0), go: () => ui.openServer(sid, ch.id) });
      }
    }
    let shown = [];
    let index = 0;
    const paint = () => {
      let q = input.value.trim().toLowerCase();
      let kind = null;
      if (/^[@#*]/.test(q)) { kind = q[0]; q = q.slice(1).trim(); }
      const score = (it) => {
        const l = it.label.toLowerCase(), s2 = String(it.sub || "").toLowerCase();
        if (!q) return 0;
        if (l.startsWith(q)) return 3;
        if (l.split(/[\s_-]+/).some((w) => w.startsWith(q))) return 2;
        if (l.includes(q) || s2.includes(q)) return 1;
        return -1;
      };
      shown = all.filter((it) => (!kind || it.kind === kind) && score(it) >= 0)
        .sort((a, b) => score(b) - score(a) || (q ? 0 : b.unread - a.unread) || a.label.localeCompare(b.label)).slice(0, 12);
      if (index >= shown.length) index = Math.max(0, shown.length - 1);
      list.replaceChildren(...(shown.length ? shown.map((it, i) => h("div.ls-switch-item" + (i === index ? ".on" : ""), { role: "option", "aria-selected": String(i === index), onmousedown: (e) => { e.preventDefault(); index = i; go(); }, onmousemove: () => { if (index !== i) { index = i; paint(); } } },
        it.icon(), h("span.ls-ell.ls-switch-label", { text: it.label }), it.sub ? h("span.ls-sub.ls-ell", { text: it.sub }) : null, h("span.ls-grow"),
        it.unread >= 1 ? pill(it.unread) : it.unread ? h("span.ls-switch-dot") : null, h("span.ls-switch-kind", { text: it.kind === "*" ? "SERVER" : it.kind === "#" ? "CHANNEL" : "" })))
        : [h("div.ls-sub.ls-switch-none", { text: "Nothing matches. Servers you haven't opened yet show only their name; open one to find its channels." })]));
      list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
    };
    const go = () => { const it = shown[index]; if (!it) return; close(); it.go(); };
    input.addEventListener("input", () => { index = 0; paint(); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); if (shown.length) { index = (index + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length; paint(); } }
      else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); go(); }
    });
    paint();
  }
  ui.quickSwitcher = quickSwitcher;
  addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "k" || !core.data || !visibleNow()) return;
    if (ui.mode === "page" && !ui.host?.isConnected) return;
    e.preventDefault();
    e.stopPropagation();
    if (document.querySelector(".ls-switcher")) return;
    quickSwitcher();
  }, true);

  // ---- Link embeds (server/embeds.js): pictures, videos and page previews under a message ----
  const EMBED_IMG = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
  const EMBED_VID = /\.(mp4|webm|mov|m4v)$/i;
  const fileKind = (url) => { try { const p = new URL(url).pathname; return EMBED_IMG.test(p) ? "image" : EMBED_VID.test(p) ? "video" : null; } catch { return null; } };
  const embedAsk = new Map(); // url -> its lookup (once per page)
  const embedDone = new Map(); // url -> the answer, so a redraw shows it at once
  const embedOf = (url) => {
    if (!embedAsk.has(url)) {
      const kind = fileKind(url);
      embedAsk.set(url, (kind ? Promise.resolve({ type: kind, url }) : core.api("embed", { url }).catch(() => ({ type: "none" }))).then((e) => { embedDone.set(url, e); return e; }));
    }
    return embedAsk.get(url);
  };
  const linksIn = (text) => [...new Set(String(text).replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]+`/g, " ").match(/https?:\/\/[^\s<>"]+/g) || [])].slice(0, 5);
  const stick = () => { if (stickToBottom && msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight; };
  function embedEl(e, url) {
    if (e.type === "image") {
      const src = e.url || url;
      return h("img.ls-img.ls-embed-img", { src, alt: "", decoding: "async", referrerPolicy: "no-referrer", onclick: () => S.manage.lightbox(src), onload: stick, onerror: (ev) => ev.target.remove() });
    }
    if (e.type === "video") return h("video.ls-embed-video", { src: e.url || url, controls: true, preload: "metadata", playsInline: true, onloadedmetadata: stick, onerror: (ev) => ev.target.remove() });
    if (e.type !== "page") return null;
    const pic = e.image ? h("img.ls-embed-pic" + (e.big ? ".big" : ""), { src: e.image, alt: "", decoding: "async", referrerPolicy: "no-referrer", onclick: () => S.manage.lightbox(e.image), onload: stick, onerror: (ev) => ev.target.remove() }) : null;
    return h("div.ls-embed" + (e.big ? ".big" : ""), { style: e.color ? { borderLeftColor: e.color } : null },
      h("div.ls-embed-main", null,
        e.site ? h("div.ls-embed-site", { text: e.site }) : null,
        e.title ? h("a.ls-embed-title", { href: e.url || url, target: "_blank", rel: "noopener noreferrer", text: e.title }) : null,
        e.desc ? h("div.ls-embed-desc", { text: e.desc }) : null,
        e.big ? pic : null),
      e.big ? null : pic);
  }
  function embedsFor(text, into) {
    for (const url of linksIn(text)) {
      const invite = S.extras?.inviteIn(url);
      if (invite) { into.append(S.extras.inviteCard(invite, stick)); continue; }
      const slot = h("div.ls-embed-slot");
      into.append(slot);
      const draw = (e) => { const el = embedEl(e, url); if (el) { slot.replaceChildren(el); stick(); } else slot.remove(); };
      if (embedDone.has(url)) draw(embedDone.get(url));
      else embedOf(url).then(draw);
    }
  }

  function messageBody(m, srv, st) {
    const box = h("div");
    if (m.body.startsWith("::img::")) {
      // A picture this tab sent shows from its own copy: no download, no flash when it's confirmed.
      const id = m.body.slice(7).replace(/[^0-9a-f]/g, "");
      const src = (id ? localPics.get(id) : m.picture) || "/api/img/" + id;
      box.append(h("img.ls-img", { src, alt: "picture", decoding: "async", onclick: () => { if (id) S.manage.lightbox("/api/img/" + id); }, onload: () => { if (stickToBottom && msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight; } }));
    } else if (m.body.startsWith("::imgs::")) {
      const stick2 = () => { if (stickToBottom && msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight; };
      const sent = S.extras?.parseImgs(m.body) || { ids: [], text: "" };
      const caption = m.pictures ? m.caption : sent.text;
      if (caption) box.append(richText(caption, srv));
      if (m.edited) box.append(h("span.ls-edited", { text: "(edited)" }));
      const sources = m.pictures ? m.pictures.map((src) => ({ src, full: null }))
        : sent.ids.map((id) => ({ src: localPics.get(id) || "/api/img/" + id, full: "/api/img/" + id }));
      if (S.extras) box.append(S.extras.grid(sources, stick2));
    } else if (m.body.startsWith("::room::")) {
      if (S.extras) box.append(S.extras.roomCard(m.body, srv));
    } else if (m.body.startsWith("::gif::")) {
      // Loaded straight from KLIPY or GIPHY (their rule), at its own shape so nothing jumps as it loads.
      const g = S.gifs?.parse(m.body);
      if (g) {
        const scale = Math.min(1, 320 / g.w, 260 / g.h);
        box.append(h("img.ls-img.ls-gif", { src: g.url, alt: "GIF", width: Math.round(g.w * scale), height: Math.round(g.h * scale), decoding: "async", onclick: () => S.manage.lightbox(g.url), onload: () => { if (stickToBottom && msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight; } }));
      } else box.append(h("div.ls-msg-text.ls-sub", { text: "GIF" }));
    } else if (m.body.startsWith("::invite::")) {
      const [code, game = "minecraft"] = m.body.slice(10).split("::");
      box.append(h("div.ls-invite", null, h("div.ls-invite-art", null, ic("gamepad", 24)),
        h("div.ls-grow", null, h("b", { text: m.mine ? "You sent an invite" : `${m.from} invited you to play` }), h("div.ls-sub", { text: game === "minecraft" ? "Minecraft" : gameName(game) })),
        m.mine ? null : btn("ls-btn.green", "Join", () => ui.joinWorld(m.from, code, game))));
    } else if (m.body.startsWith("::ask::")) {
      const code = inviteCode();
      box.append(h("div.ls-invite", null, h("div.ls-invite-art", null, ic("hand", 22)),
        h("div.ls-grow", null, h("b", { text: m.mine ? "You asked to join" : `${m.from} wants to join your world` })),
        !m.mine && code ? btn("ls-btn", "Invite", () => send(inviteBody(code))) : null));
    } else if (editing === m.id) {
      const input = h("textarea.ls-input.ls-edit", { value: m.body, rows: Math.min(8, m.body.split("\n").length + 1) });
      // The new text shows at once; an empty one deletes the message, as the server does.
      const save = async () => {
        const text = (await emo.expand(input.value)).trim();
        editing = null;
        if (text === m.body) { paintChat(); return; }
        const undo = patchLocal(m.id, (x) => (text ? Object.assign(x, { body: text, edited: true }) : null));
        try { await core.api("edit", { id: m.id, body: text }); await loadChat(); } catch (err) { undo(); toast(err.message, true); }
      };
      input.onkeydown = (e) => {
        if (e.key === "Escape") { e.stopPropagation(); editing = null; paintChat(); }
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); }
      };
      box.append(input, h("div.ls-sub.ls-edit-hint", null, "Escape to ", btn("ls-link", "cancel", () => { editing = null; paintChat(); }), " · Enter to ", btn("ls-link", "save", save)));
      setTimeout(() => { input.focus(); input.selectionStart = input.value.length; }, 0);
    } else {
      // A message that is only a picture or video link shows just the embed (like Discord).
      const bare = /^https?:\/\/\S+$/.test(m.body.trim()) && (fileKind(m.body.trim()) || S.extras?.inviteIn(m.body.trim()));
      if (!bare) {
        const t = richText(m.body, srv);
        if (emo.onlyEmoji(m.body)) t.classList.add("jumbo");
        if (m.edited) t.append(" ", h("span.ls-edited", { text: "(edited)" }));
        box.append(t);
      }
      embedsFor(m.body, box);
    }
    if (m.reactions.length) {
      const rs = h("div.ls-reacts");
      for (const r of m.reactions) {
        const chip = btn("ls-chip" + (r.mine ? ".mine" : ""), [emo.img(r.emoji), h("span.ls-chip-n", { text: String(r.n) })], () => { hideTip(); react(m.id, r.emoji); });
        chip.setAttribute("aria-label", `${r.n} reaction${r.n > 1 ? "s" : ""}, ${r.emoji}`);
        chip.dataset.react = r.emoji + "|" + r.n + "|" + (r.mine ? 1 : 0);
        chip.onmouseenter = () => showTip(chip, reactTip(r));
        chip.onfocus = () => showTip(chip, reactTip(r), undefined, "focus");
        chip.onmouseleave = chip.onblur = hideTip;
        chip.oncontextmenu = (e) => { e.preventDefault(); showTip(chip, reactTip(r), undefined, "hold"); };
        rs.append(chip);
      }
      if (canReact(st)) rs.append(btn("ls-chip.add", ic("smilePlus", 16), (e) => emo.picker(e.currentTarget, (u) => react(m.id, u), { games: true }), "Add reaction"));
      box.append(rs);
    }
    return box;
  }

  // "Ann and Bo are typing…" with bouncing dots; redrawn only when the names change (so the dots don't restart).
  function paintTyping() {
    if (!typingEl || !ui.view.chat) return;
    const now = Date.now();
    const names = [...(typing.get(chatKey(ui.view.chat)) || new Map())].filter(([, until]) => until > now).map(([n]) => n);
    const sig = chatKey(ui.view.chat) + "|" + names.join(",");
    if (typingEl.dataset.sig === sig) return;
    const sameChat = (typingEl.dataset.sig || "").startsWith(chatKey(ui.view.chat) + "|");
    const wasOn = sameChat && typingEl.classList.contains("on");
    typingEl.dataset.sig = sig;
    typingEl.classList.toggle("on", names.length > 0);
    // (when everyone stops, the line fades out before it's emptied; the row keeps its height.
    // Another chat's line just goes.)
    if (!names.length) {
      if (!sameChat) typingEl.replaceChildren();
      else setTimeout(() => { if (typingEl.dataset.sig === sig) typingEl.replaceChildren(); }, 180);
      return;
    }
    const srv = ui.view.chat.channel != null ? currentServer() : null;
    const shown = names.slice(0, 3);
    const who = [];
    shown.forEach((n, i) => {
      if (i) who.push(i === shown.length - 1 && names.length <= 3 ? " and " : ", ");
      who.push(h("b", { text: S.nameEl(displayName(srv, n)) }));
    });
    // (someone joining or leaving the line: the dots keep bouncing, only the words fade over)
    // (taking an element out and back would restart it, so the dots stay where they are)
    const words = h("span.ls-ell", null, ...who, names.length > 3 ? " and others are typing…" : names.length > 1 ? " are typing…" : " is typing…");
    const old = wasOn && typingEl.childElementCount === 2 && typingEl.lastElementChild;
    if (old) old.replaceWith(words);
    else typingEl.replaceChildren(h("span.ls-typing-dots", { "aria-hidden": "true" }, h("i"), h("i"), h("i")), words);
  }

  // The composer's pieces are kept and put back on every redraw, which would play their
  // arrival again (the send button popping, the reply bar rising): once played, it's switched
  // off until the piece is shown anew (see grow, paintReply and rememberScroll).
  function settles(el) {
    el.addEventListener("animationend", (e) => { if (e.target === el) el.classList.add("ls-anim-done"); });
    return el;
  }
  // ---- composer (kept across renders so typing never loses focus) ----
  const SIZES_ITSELF = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");
  function composerFor(c, st) {
    const key = chatKey(c);
    if (composer.key !== key || !composer.el) {
      if (composer.key && composer.input) drafts.set(composer.key, composer.input.value);
      composer.key = key;
      const input = h("textarea.ls-composer-input", { rows: 1, maxLength: 2000 });
      input.value = drafts.get(key) || "";
      // Height follows the text; the send button and the "characters left" count follow whether there is any.
      const grow = () => {
        // (where the browser sizes it itself, CSS field-sizing, nothing is measured here)
        if (!SIZES_ITSELF) {
          input.style.height = "auto";
          input.style.height = Math.min(200, input.scrollHeight) + "px";
        }
        // (only touched when they change: each touch makes the browser look at the styles again)
        const had = composer.box?.classList.contains("has-text");
        const has = !!input.value.trim() || !!trays.get(key)?.items.length;
        if (has !== had) composer.box?.classList.toggle("has-text", has);
        // (the send button pops in when there's first something to send; see settles())
        if (!had && has && input.value.trim()) composer.send?.classList.remove("ls-anim-done");
        const left = 2000 - input.value.length;
        if (composer.count) {
          const hide = left > 200;
          if (composer.count.hidden !== hide) composer.count.hidden = hide;
          if (!hide) { composer.count.textContent = String(left); composer.count.classList.toggle("low", left <= 50); }
        }
      };
      const submit = () => {
        const body = input.value.trim();
        const tray = trays.get(key);
        if (!body && !tray?.items.length) return;
        closeAc();
        input.value = "";
        drafts.delete(key);
        if (tray?.items.length) {
          trays.delete(key);
          paintTray();
          send("::imgs::", { pictures: tray.items, caption: body, share: tray.share ? core.game?.id || "launcher" : null });
        } else if (!command(body)) send(body);
        grow();
        input.focus({ preventScroll: true });
      };
      input.oninput = () => { grow(); drafts.set(key, input.value); if (input.value) sendTyping(); autocomplete(input); };
      input.onkeydown = (e) => {
        if (ac.open && ["ArrowUp", "ArrowDown", "Enter", "Tab", "Escape"].includes(e.key)) { acKey(e, input); return; }
        if (e.key === "Escape" && trays.get(key)?.items.length) { e.stopPropagation(); trays.delete(key); paintTray(); return; }
        if (e.key === "Escape" && replyTo) { replyTo = null; paintReply(); return; }
        if (e.key === "ArrowUp" && !input.value) {
          const last = [...(chats.get(key)?.msgs || [])].reverse().find((m) => m.mine && !m.body.startsWith("::"));
          if (last) { e.preventDefault(); editing = last.id; paintChat(); }
          return;
        }
        if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
        e.preventDefault();
        submit();
      };
      input.addEventListener("paste", (e) => {
        const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
        if (!files.length || composer.attach?.hidden) return;
        e.preventDefault();
        addFiles(files);
      });
      composer.input = input;
      composer.attach = btn("ls-icon.ls-attach", ic("plus", 18), attachPicture, "Send a picture");
      composer.shot = core.game?.screenshot ? btn("ls-icon", ic("camera", 19), async () => {
        const shot = await core.game.screenshot();
        if (typeof shot === "string") toast(shot, true);
        else if (shot) sendPicture(shot.source, shot.width, shot.height);
      }, "Send a screenshot of the game") : null;
      composer.emoji = btn("ls-icon.ls-emoji-btn", ic("smile", 19), (e) => emo.picker(e.currentTarget, (u) => insertAtCursor(input, u)), "Emoji");
      composer.gif = btn("ls-icon.ls-gif-btn", h("span", { text: "GIF" }), (e) => S.gifs.picker(e.currentTarget, (g) => send(S.gifs.bodyOf(g), { gif: g })), "GIFs");
      composer.count = h("span.ls-count", { hidden: true, title: "Characters left" });
      composer.send = settles(btn("ls-send", ic("send", 17), submit, "Send (Enter)"));
      composer.box = h("div.ls-composer-box", null, composer.attach, input, composer.count, composer.shot, composer.gif, composer.emoji, composer.send);
      replyBar = settles(h("div.ls-reply-bar"));
      // Scrolled up in a long chat: one click back to the newest message.
      composer.jump = settles(btn("ls-jump", [h("span", { text: "Jump to latest" }), ic("arrowDown", 14)], () => {
        stickToBottom = true;
        msgsEl?.scrollTo({ top: msgsEl.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }, "Jump to the newest message", { hidden: true }));
      composer.tray = h("div.ls-tray", { hidden: true, "aria-label": "Attachments" });
      composer.el = h("div.ls-composer", null, composer.jump, replyBar, composer.tray, composer.box);
      composer.el.addEventListener("dragover", (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); });
      composer.el.addEventListener("drop", (e) => {
        const files = [...(e.dataTransfer?.files || [])];
        if (!files.length) return;
        e.preventDefault();
        if (!composer.attach?.hidden) addFiles(files);
      });
      setTimeout(grow, 0);
    }
    composer.input.placeholder = `Message ${chatTitle(c)}`;
    paintReply();
    paintTray();
    updateComposerPerms(st);
    if (ui.mode === "page" || ui.open) setTimeout(() => { if (!editing && document.activeElement?.tagName !== "TEXTAREA" && document.activeElement?.tagName !== "INPUT") composer.input.focus({ preventScroll: true }); }, 0);
    return composer.el;
  }
  function insertAtCursor(input, text) {
    const a = input.selectionStart ?? input.value.length;
    const b = input.selectionEnd ?? a;
    input.value = input.value.slice(0, a) + text + input.value.slice(b);
    input.focus();
    input.selectionStart = input.selectionEnd = a + text.length;
    drafts.set(composer.key, input.value);
  }
  function updateComposerPerms(st) {
    // GIFs need a search key (Admin > Site) and, in channels, Attach Files like pictures.
    if (composer.gif) composer.gif.hidden = !S.gifs?.available();
    if (!composer.input || ui.view.chat?.channel == null) {
      if (composer.input) { composer.input.disabled = false; composer.attach.hidden = false; composer.box.classList.remove("locked"); }
      return;
    }
    const perms = st?.perms ?? channelOf(ui.view.chat.channel)?.perms ?? 0;
    const canSend = has(perms, P.SEND_MESSAGES);
    composer.input.disabled = !canSend;
    composer.box.classList.toggle("locked", !canSend);
    if (!canSend) composer.input.placeholder = "You don't have permission to send messages in this channel.";
    composer.attach.hidden = !has(perms, P.ATTACH_FILES);
    if (composer.shot) composer.shot.hidden = !has(perms, P.ATTACH_FILES);
    if (!has(perms, P.ATTACH_FILES)) composer.gif.hidden = true;
  }
  function paintReply() {
    if (!replyBar) return;
    replyBar.replaceChildren();
    if (replyBar.hidden && replyTo) replyBar.classList.remove("ls-anim-done");
    replyBar.hidden = !replyTo;
    composer.box?.classList.toggle("replying", !!replyTo);
    if (replyTo) {
      const srv = ui.view.chat?.channel != null ? currentServer() : null;
      replyBar.append(ic("reply", 15), h("span.ls-grow.ls-ell", null, "Replying to ", h("b", { text: S.nameEl(displayName(srv, replyTo.from)) }),
        h("span.ls-reply-snip", { text: " " + previewText(String(replyTo.body || "")).slice(0, 80) })), btn("ls-x", ic("x", 16), () => { replyTo = null; paintReply(); }, "Cancel reply (Esc)"));
    }
  }

  // @mention autocomplete.
  const ac = { open: false, items: [], index: 0, start: 0, el: null };
  function mentionCandidates() {
    const c = ui.view.chat;
    if (c.channel != null) {
      const srv = currentServer();
      const out = (srv?.members || []).map((m) => ({ label: m.nick ? `${m.nick} (${m.name})` : m.name, insert: "@" + m.name + " ", key: (m.nick || "") + " " + m.name, av: m }));
      for (const r of srv?.roles || []) if (!r.everyone && (r.mentionable || has(srv.perms, P.MENTION_EVERYONE))) out.push({ label: "@" + r.name, insert: `<@&${r.id}> `, key: r.name, role: r });
      if (has(channelOf(c.channel)?.perms || 0, P.MENTION_EVERYONE)) out.push({ label: "@everyone", insert: "@everyone ", key: "everyone" });
      return out;
    }
    const names = c.party != null ? (core.data.parties.find((p) => p.id === c.party)?.members || []).map((m) => m.name) : [c.dm];
    return names.map((n) => ({ label: n, insert: "@" + n + " ", key: n, av: { name: n } }));
  }
  function autocomplete(input) {
    const upto = input.value.slice(0, input.selectionStart);
    // "/" at the start: the commands you can use here.
    const cm = upto.match(/^\/([a-z]*)$/i);
    if (cm) {
      ac.items = COMMANDS.filter((x) => x.name.startsWith(cm[1].toLowerCase()) && x.can(ui.view.chat))
        .map((x) => ({ label: `/${x.name} ${x.args}`, insert: `/${x.name} `, key: x.name, hint: x.hint, cmd: true }));
      if (!ac.items.length) return closeAc();
      ac.start = 0;
      ac.index = 0;
      ac.open = true;
      paintAc(input);
      return;
    }
    const em =upto.match(/(?:^|[\s([{])(:([a-z0-9_+-]{2,32}))$/i);
    if (em) {
      if (!emo.ready) { emo.load().then(() => { if (document.activeElement === input) autocomplete(input); }).catch(() => {}); return closeAc(); }
      ac.items = emo.search(em[2], 8).map((e) => ({ label: `:${e.sc[0]}:`, insert: e.u, emoji: e.u, hint: e.name }));
      if (!ac.items.length) return closeAc();
      ac.start = upto.length - em[1].length;
      ac.index = 0;
      ac.open = true;
      paintAc(input);
      return;
    }
    // (after "@": anything up to 48 characters, since usernames can have spaces now)
    const m = upto.match(/(^|\s)@([^@\n]{0,48})$/);
    if (!m || /^\s/.test(m[2])) return closeAc();
    const q = m[2].toLowerCase();
    ac.items = mentionCandidates().filter((x) => x.key.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || x.key.toLowerCase().includes(q)).slice(0, 8);
    if (!ac.items.length) return closeAc();
    ac.start = upto.length - m[2].length - 1;
    ac.index = 0;
    ac.open = true;
    paintAc(input);
  }
  function paintAc(input) {
    ac.el?.remove();
    ac.el = h("div.ls-ac");
    ac.items.forEach((it, i) => ac.el.append(h("div.ls-ac-item" + (i === ac.index ? ".on" : ""), { onmousedown: (e) => { e.preventDefault(); ac.index = i; pickAc(input); } },
      it.emoji ? emo.img(it.emoji) : it.av ? avatar(it.av, 20) : h("span.ls-side-icon", null, it.cmd ? "/" : "@"), h("span", { text: it.label, style: it.role?.color ? { color: it.role.color } : null }),
      it.hint ? h("span.ls-sub.ls-ac-hint", { text: it.hint }) : null)));
    ac.el.prepend(h("div.ls-ac-title", { text: ac.items[0]?.emoji ? "Emoji" : ac.items[0]?.cmd ? "Commands" : "Members" }));
    composer.el.append(ac.el);
  }
  function closeAc() { ac.open = false; ac.el?.remove(); ac.el = null; }
  function pickAc(input) {
    const it = ac.items[ac.index];
    const end = input.selectionStart;
    input.value = input.value.slice(0, ac.start) + it.insert + input.value.slice(end);
    input.selectionStart = input.selectionEnd = ac.start + it.insert.length;
    drafts.set(composer.key, input.value);
    closeAc();
  }
  function acKey(e, input) {
    e.preventDefault();
    if (e.key === "ArrowDown") ac.index = (ac.index + 1) % ac.items.length;
    else if (e.key === "ArrowUp") ac.index = (ac.index + ac.items.length - 1) % ac.items.length;
    else if (e.key === "Escape") return closeAc();
    else return pickAc(input);
    paintAc(input);
  }

  // ---- calls: the stage, the voice panel and the ringing card ----
  const speakKey = (conn) => (conn === core.conn ? "me" : conn);
  const videoEls = new Map(); // tile key -> <video>, kept between renders so playback doesn't restart
  let renderAfterFullscreen = false;
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && renderAfterFullscreen) { renderAfterFullscreen = false; render(); } });
  core.on("voice-speaking", () => {
    for (const el of document.querySelectorAll("[data-vspeak]")) el.classList.toggle("speaking", voice.speaking.has(el.dataset.vspeak));
  });
  function callTime() {
    if (!voice.since) return "";
    const s = Math.floor((Date.now() - voice.since) / 1000);
    const mm = Math.floor(s / 60) % 60;
    return (s >= 3600 ? Math.floor(s / 3600) + ":" + String(mm).padStart(2, "0") : mm) + ":" + String(s % 60).padStart(2, "0");
  }
  setInterval(() => {
    if (!voice.room || document.hidden) return;
    const time = callTime();
    for (const el of document.querySelectorAll("[data-vtimer]")) if (el.textContent !== time) el.textContent = time;
  }, 1000);

  function videoEl(key, stream, mirror) {
    let el = videoEls.get(key);
    if (!el) {
      el = h("video.ls-tile-video", { autoplay: true, playsInline: true, muted: true });
      videoEls.set(key, el);
    }
    if (el.srcObject !== stream) el.srcObject = stream;
    el.classList.toggle("mirror", !!mirror);
    return el;
  }
  function fullscreen(el) {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  }
  const personOf = (name, srv) => (srv && memberOf(srv, name)) || core.data.friends.find((f) => f.name === name)
    || (name === meName() ? core.data.me : null) || core.data.dms?.find((f) => f.name === name) || { name };
  const peerQuality = (p) => (!p ? 0 : p.state !== "connected" ? (voice.voiceOnly(p.conn) ? 2 : 0) : p.rtt == null || p.rtt < 150 ? 3 : p.rtt < 300 ? 2 : 1);
  const peerRoute = (p) => (!p ? "" : p.state !== "connected" && voice.voiceOnly(p.conn) ? "Voice through the site"
    : `${p.relayed ? "Through the relay" : "Direct connection"}${p.rtt != null ? ` · ${p.rtt} ms` : ""}`);
  const bars = (q, title) => h("span.ls-bars.q" + q, { title }, h("i"), h("i"), h("i"));

  /** Whether this tab's call (or the one it's joining) belongs to this DM or group. */
  function callIsHere(c) {
    const t = voice.target;
    if (!t || c.channel != null || (!voice.room && !voice.joining && !voice.reconnecting)) return false;
    return c.party != null ? t.party === c.party : t.with === c.dm;
  }
  function callStatus() {
    if (voice.reconnecting) return { cls: "warn", text: "Reconnecting…" };
    if (voice.joining || !voice.room) return { cls: "warn", text: "Connecting…" };
    if (voice.calling()) return { cls: "ring", text: `Calling ${voice.target.with}…` };
    // (someone reached only through the site still counts: you can hear each other)
    const down = [...voice.peers.values()].filter((p) => p.state !== "connected" && !voice.voiceOnly(p.conn));
    if (down.some((p) => p.state === "failed")) return { cls: "bad", text: "Partly connected" };
    if (down.length) return { cls: "warn", text: "Connecting…" };
    return { cls: "ok", text: voice.target?.channel != null ? "Voice Connected" : "In Call" };
  }
  function openCall() {
    const t = voice.target;
    if (!t) return;
    if (t.channel != null && voice.server != null) ui.openServer(voice.server, t.channel);
    else if (t.party != null) ui.openChat({ party: t.party });
    else if (t.with) ui.openDm(t.with);
  }

  /** Tiles for a call: each person, plus one per shared screen. */
  function stageTiles(members, inCall) {
    const list = [...members];
    if (inCall && !list.some((m) => m.conn === core.conn)) list.push({ conn: core.conn, name: meName(), since: Infinity, joining: true });
    const tiles = [];
    for (const m of list) {
      const self = m.conn === core.conn;
      tiles.push({ key: m.conn + ":cam", m, self, kind: "person", stream: inCall ? voice.video(m.conn, "cam") : null });
      const screen = inCall ? voice.video(m.conn, "screen") : null;
      if (screen || (inCall && voice.videoPending(m.conn, "screen")) || (!inCall && m.screen)) tiles.push({ key: m.conn + ":screen", m, self, kind: "screen", stream: screen });
    }
    return tiles;
  }
  const spotted = new Set(); // screens that were put in the spotlight when they started
  function stageTile(t, o, small) {
    const { m, self, kind, stream } = t;
    const p = self ? null : voice.peers.get(m.conn);
    const name = o.srv ? displayName(o.srv, m.name) : m.name;
    const tile = h("div.ls-tile" + (kind === "screen" ? ".screen" : "") + (stream ? ".has-video" : ""), {
      "data-tk": t.key,
      title: stream ? "Click to focus · double-click for full screen" : undefined,
      onclick: () => { ui.spot = ui.spot === t.key ? null : t.key; render(); },
      ondblclick: (e) => { if (stream) fullscreen(e.currentTarget); },
    });
    tile.style.setProperty("--hue", hue(m.name));
    if (kind === "person" && o.inCall) {
      tile.dataset.vspeak = speakKey(m.conn);
      if (voice.speaking.has(speakKey(m.conn))) tile.classList.add("speaking");
    }
    if (stream) tile.append(videoEl(t.key, stream, self && kind === "person"));
    else {
      const wait = kind === "screen" ? (o.inCall ? "Starting the stream…" : "Sharing their screen") : o.inCall && voice.videoFrozen(m.conn, "cam") ? "Reconnecting video…" : o.inCall && voice.videoPending(m.conn, "cam") ? "Starting video…" : "";
      tile.append(h("div.ls-tile-center", null,
        kind === "screen" ? h("div.ls-tile-screen-ic", null, ic("screenShare", small ? 22 : 34)) : avatar(personOf(m.name, o.srv), small ? 40 : o.full || ui.stageBig ? 96 : 72),
        wait ? h("div.ls-tile-wait", { text: wait }) : null));
    }
    if (kind === "screen") tile.append(h("span.ls-live", { text: "LIVE" }));
    const deaf = m.deaf || (self && voice.deaf);
    const muted = kind === "person" && (m.smute || deaf || m.muted || (self && voice.muted));
    tile.append(h("div.ls-tile-name", null,
      kind === "screen" ? ic("screenShare", 14) : muted ? h("span.ls-tile-mic", { title: deaf ? "Deafened" : "Muted" }, ic(deaf ? "headphonesOff" : "micOff", 14)) : null,
      h("span.ls-ell", { text: kind === "screen" ? (self ? "Your screen" : `${name}'s screen`) : self ? `${name} (you)` : name })));
    // Connection state, top right: bars when it's up, a chip while it isn't.
    const corner = h("div.ls-tile-corner");
    if (p && kind === "person") {
      if (p.state === "connected") corner.append(bars(peerQuality(p), peerRoute(p)));
      else if (voice.voiceOnly(m.conn)) {
        corner.append(h("span.ls-tile-chip", { text: "Voice only", title: `No direct connection to ${name} yet, so voice goes through the site. Video and screen sharing need the direct connection.` }));
        if (p.state === "failed") corner.append(btn("ls-tile-chip.act", [ic("refresh", 13), "Retry"], () => voice.retryPeer(m.conn), "Try to connect directly again"));
      } else if (p.state === "failed") {
        corner.append(h("span.ls-tile-chip.bad", { text: "Can't connect" }),
          btn("ls-tile-chip.act", [ic("refresh", 13), "Retry"], () => voice.retryPeer(m.conn), "Try to connect again"));
      } else corner.append(h("span.ls-tile-chip", { text: p.state === "relay" ? "Trying the relay…" : p.state === "reconnecting" ? "Reconnecting…" : "Connecting…" }));
    } else if (o.inCall && voice.room && !self && kind === "person" && !p) corner.append(h("span.ls-tile-chip", { text: "Connecting…" }));
    if (m.joining) corner.append(h("span.ls-tile-chip", { text: voice.reconnecting ? "Reconnecting…" : "Joining…" }));
    tile.append(corner);
    const tools = h("div.ls-tile-tools");
    if (stream) tools.append(btn("ls-tile-tool", ic("maximize", 15), (e) => fullscreen(e.currentTarget.closest(".ls-tile")), "Full screen"));
    if (o.inCall && voice.room && !self && kind === "person") tools.append(btn("ls-tile-tool", ic("more", 16), (e) => tileMenu(e.currentTarget, m, o), "More"));
    if (tools.childNodes.length) tile.append(tools);
    // (someone joining: their tile scales in, once; see changedLately)
    return arriving(tile, changedLately("tile:" + t.key, 1, 300), "ls-tile-in");
  }
  /** Someone in a DM who isn't in the call (yet). */
  function ghostTile(name, o) {
    const calling = voice.calling();
    const tile = h("div.ls-tile.ghost" + (calling ? ".calling" : ""), { "data-tk": "ghost:" + name },
      h("div.ls-tile-center", null, h("div.ls-ringer", null, avatar(personOf(name), o.full || ui.stageBig ? 96 : 72)),
        h("div.ls-tile-wait", { text: calling ? "Ringing…" : "Not in the call" }),
        !calling && voice.room ? btn("ls-btn.small.green", [ic("phone", 14), "Ring"], () => voice.ring(), `Ring ${name}`) : null),
      h("div.ls-tile-name", null, h("span.ls-ell", { text: S.shownEl(name) }), ...S.nametags(name, { max: 6 })));
    tile.style.setProperty("--hue", hue(name));
    return arriving(tile, changedLately("tile:ghost:" + name, 1, 300), "ls-tile-in");
  }
  function tileMenu(anchor, m, o) {
    const box = h("div.ls-menu.static.ls-tile-menu");
    const item = (icon, label, run, cls = "") => h("button.ls-menu-item" + cls, { type: "button", onclick: () => { pop.remove(); run(); } }, ic(icon, 16), h("span.ls-grow", { text: label }));
    box.append(h("div.ls-sect", { text: `Volume · ${m.name}` }),
      h("input.ls-range.wide", { type: "range", min: 0, max: 1, step: 0.05, value: voice.volume(m.name), oninput: (e) => voice.setVolume(m.name, Number(e.target.value)) }),
      item("refresh", "Reconnect", () => voice.retryPeer(m.conn)),
      item("user", "Profile", () => S.manage.profile(m.name, anchor, o.srv || null)));
    if (o.kind === "channel" && has(o.ch.perms, P.MUTE_MEMBERS)) {
      box.append(item("micOff", m.smute ? "Server unmute" : "Server mute",
        () => core.api("voice_mute", { channel: o.ch.id, name: m.name, muted: !m.smute }).catch((e) => toast(e.message, true)), ".danger"));
    }
    const pop = S.manage.popover(anchor, box);
  }
  async function deviceMenu(anchor) {
    const list = await voice.listDevices();
    const box = h("div.ls-menu.static.ls-dev-menu");
    const pick = (kind, devKind, label) => {
      const opts = list.filter((d) => d.kind === devKind && d.deviceId);
      return h("label.ls-dev-row", null, h("span.ls-sect", { text: label }),
        h("select.ls-input", { onchange: (e) => voice.setDevice(kind, e.target.value) },
          h("option", { value: "", text: "Default" }),
          ...opts.map((d, i) => h("option", { value: d.deviceId, text: d.label || `${label} ${i + 1}`, selected: d.deviceId === voice.device(kind) }))));
    };
    box.append(pick("mic", "audioinput", "Microphone"));
    if (voice.canVideo()) box.append(pick("cam", "videoinput", "Camera"));
    box.append(h("p.ls-sub.ls-dev-note", { text: "Calls are peer-to-peer: nothing is recorded or stored." }));
    S.manage.popover(anchor, box);
  }
  function callNotes() {
    const out = [];
    const note = (icon, text, kind, action) => out.push(h("div.ls-stage-note." + kind, null, ic(icon, 15), h("span.ls-grow", { text }), action || null));
    if (voice.needsClick) note("volume", "Click anywhere to turn on call sound.", "info");
    if (voice.micError) note("micOff", voice.micError, "warn", btn("ls-link", "Try again", () => voice.retryMic()));
    if (voice.camError) note("videoOff", voice.camError, "warn", btn("ls-x", ic("x", 14), () => { voice.camError = ""; render(); }, "Dismiss"));
    const failed = [...voice.peers.values()].filter((p) => p.state === "failed");
    const lost = failed.filter((p) => !voice.voiceOnly(p.conn)).map((p) => p.name);
    const voiceOnly = failed.filter((p) => voice.voiceOnly(p.conn)).map((p) => p.name);
    const list = (names) => names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
    if (lost.length) {
      note("wifiOff", `Can't reach ${list(lost)}. A network between you blocks direct calls (common on school or work Wi-Fi)${voice.siteOff ? ", and voice through the site is paused until tomorrow." : ". The call keeps trying; Retry tries now."}`, "bad");
    }
    if (voiceOnly.length) {
      note("wifiOff", `A network between you and ${list(voiceOnly)} blocks direct connections (common on school or work Wi-Fi), so voice goes through the site. Video and screen sharing can't reach ${voiceOnly.length > 1 ? "them" : "that person"} until it connects; the call keeps trying.`, "info");
    }
    const self = voice.members.find((m) => m.conn === core.conn);
    if (self?.smute) note("micOff", "A moderator server-muted you.", "warn");
    else if (self && self.speak === false) note("micOff", "You can listen here but not talk.", "info");
    if (core.pref("ptt") && voice.room) note("mic", voice.pttDown ? "Talking…" : `Push to talk: hold ${core.keyLabel(core.pref("pttKey"))}`, "info");
    return out.length ? h("div.ls-stage-notes", null, out) : null;
  }
  const dockBtn = (icon, label, run, state, disabled) => btn("ls-dock-btn" + (state ? "." + state : ""), ic(icon, 21), run, label, { disabled: !!disabled });
  function callDock() {
    const can = voice.canSend() && !!voice.room;
    return h("div.ls-dock", null,
      dockBtn(voice.muted ? "micOff" : "mic", voice.muted ? "Unmute" : "Mute", () => voice.toggleMute(), voice.muted ? "off" : ""),
      dockBtn(voice.deaf ? "headphonesOff" : "headphones", voice.deaf ? "Undeafen" : "Deafen", () => voice.toggleDeaf(), voice.deaf ? "off" : ""),
      voice.canVideo() ? dockBtn("video", voice.cam ? "Turn off camera" : "Turn on camera", () => voice.toggleCam(), voice.cam ? "on" : "", !can) : null,
      voice.canShare() ? dockBtn("screenShare", voice.screen ? "Stop sharing" : "Share your screen", () => voice.toggleScreen(), voice.screen ? "on" : "", !can) : null,
      dockBtn("settings", "Microphone and camera", (e) => deviceMenu(e.currentTarget)),
      h("span.ls-dock-sep"),
      btn("ls-dock-leave", [ic("phoneOff", 24), h("span", { text: voice.room ? "Leave" : "Cancel" })], () => voice.leave(), "Leave the call"));
  }
  function joinBar(o) {
    const bar = h("div.ls-dock.join");
    if (o.kind === "channel" && !has(o.ch.perms, P.CONNECT)) { bar.append(h("div.ls-sub", { text: "You can't join this voice channel." })); return bar; }
    const join = (video) => (o.kind === "channel" ? joinVoiceChannel(o.srv, o.ch, video) : voice.join(o.target, o.label, null, { video, ring: !o.members.length }));
    bar.append(btn("ls-btn.green.ls-join", [ic("phone", 18), voice.joining ? "Joining…" : o.kind === "channel" ? "Join Voice" : "Join Call"], () => join(false), null, { disabled: voice.joining }));
    if (voice.canVideo()) bar.append(btn("ls-btn.grey.ls-join-alt", [ic("video", 18), "With camera"], () => join(true), "Join with your camera on", { disabled: voice.joining }));
    if (o.kind === "channel") bar.append(h("div.ls-sub.ls-join-note", { text: "Up to 8 people can join. Nothing is recorded." }));
    return bar;
  }
  // A call grid's size: only as wide as its rows of 16:9 tiles need, each tile
  // as big as fits in its cell. Measured with a ResizeObserver rather than CSS
  // container units, which squeezed the tiles into slivers on some Chromebooks.
  const GRID_GAP = 10;
  const gridFit = new WeakMap();
  const fitWatched = new Set();
  const fitObserver = typeof ResizeObserver === "function" ? new ResizeObserver((entries) => { for (const e of entries) fitGrid(e.target); }) : null;
  function watchFit(body) {
    for (const el of fitWatched) if (!el.isConnected) { fitObserver?.unobserve(el); fitWatched.delete(el); }
    fitWatched.add(body);
    fitObserver?.observe(body);
  }
  function fitGrid(body) {
    const grid = body.firstElementChild;
    const fit = grid && gridFit.get(grid);
    if (!fit || !body.isConnected) return;
    const cs = getComputedStyle(body);
    const w = body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ht = body.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (w <= 0 || ht <= 0) return;
    // A narrow, tall stage (a phone's voice view) stacks two or three people full width, like a phone call app.
    const stack = fit.n > 1 && fit.n <= 3 && w <= 480 && ht >= 340;
    const cols = stack ? 1 : fit.cols;
    const rows = stack ? fit.n : fit.rows;
    const cellH = (ht - (rows - 1) * GRID_GAP) / rows;
    const gridW = Math.min(fit.max, w, cols * cellH * 16 / 9 + (cols - 1) * GRID_GAP);
    const cellW = (gridW - (cols - 1) * GRID_GAP) / cols;
    grid.classList.toggle("stacked", stack);
    grid.style.setProperty("--grid-w", `${gridW}px`);
    // On a narrow stage a tile may be squarer (at least 150px tall) so the avatar and name still fit.
    grid.style.setProperty("--tile-w", `${Math.min(cellW, cellH * 16 / 9)}px`);
    grid.style.setProperty("--tile-h", `${Math.min(cellH, Math.max(cellW * 9 / 16, 150))}px`);
  }
  /**
   * The call area: o = {kind: "dm"|"party"|"channel", members, inCall, target,
   * label, c (chat), ch + srv (voice channel), full (fills the view)}.
   */
  function callStage(o) {
    const tiles = stageTiles(o.members, o.inCall);
    const screens = new Set(tiles.filter((t) => t.kind === "screen" && t.stream && !t.self).map((t) => t.key));
    for (const key of spotted) if (!screens.has(key)) spotted.delete(key);
    for (const key of screens) if (!spotted.has(key)) { spotted.add(key); if (!ui.spot) ui.spot = key; } // a new screen share takes the spotlight
    const spot = tiles.find((t) => t.key === ui.spot);
    const video = tiles.some((t) => t.stream);
    const stage = h("section.ls-stage" + (o.full ? ".full" : ui.stageBig ? ".big" : "") + (video ? ".has-video" : ""), { "aria-label": "Call" });
    const top = h("div.ls-stage-top");
    if (o.inCall) {
      const st = callStatus();
      top.append(h("span.ls-stage-chip." + st.cls, null, h("span.ls-stage-dot"), st.text), h("span.ls-stage-time", { "data-vtimer": "1", text: callTime() }));
    } else {
      top.append(h("span.ls-stage-chip.idle", null, h("span.ls-stage-dot"), o.members.length ? `${o.members.length} in ${o.kind === "channel" ? "voice" : "the call"}` : "Nobody's here yet"));
    }
    top.append(h("span.ls-grow"));
    if (!o.full) top.append(btn("ls-stage-btn", ic(ui.stageBig ? "shrink" : "grow", 16), () => { ui.stageBig = !ui.stageBig; render(); }, ui.stageBig ? "Make the call smaller" : "Make the call bigger"));
    stage.append(top);
    if (o.inCall) { const notes = callNotes(); if (notes) stage.append(notes); }
    const ghosts = o.kind === "dm" && o.inCall && !o.members.some((m) => m.name === o.c.dm) ? [ghostTile(o.c.dm, o)] : [];
    const body = h("div.ls-stage-body");
    if (spot) {
      const rest = tiles.filter((t) => t !== spot);
      body.append(h("div.ls-stage-spot", null, stageTile(spot, o, false),
        rest.length || ghosts.length ? h("div.ls-stage-film", null, ...rest.map((t) => stageTile(t, o, true)), ...ghosts) : null));
    } else {
      const n = tiles.length + ghosts.length;
      const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4;
      // Each tile sits in a cell and keeps a video-like shape inside it (see .ls-tile-cell).
      const cell = (tile) => h("div.ls-tile-cell", null, tile);
      const grid = h("div.ls-stage-grid", null, ...tiles.map((t) => cell(stageTile(t, o, false))), ...ghosts.map(cell));
      // Half-width columns so a short last row can sit in the middle (as CSS variables,
      // so a phone's tall stage can stack a few people instead: see fitGrid).
      grid.style.setProperty("--tracks", cols * 2);
      const rem = n % cols;
      if (rem) grid.children[n - rem].style.setProperty("--start", cols - rem + 1);
      gridFit.set(grid, { n, cols, rows: Math.max(1, Math.ceil(n / cols)), max: !o.full && !ui.stageBig ? cols * (video ? 520 : 400) : Infinity });
      watchFit(body);
      if (!n) {
        grid.append(h("div.ls-stage-empty", null, h("div.ls-stage-empty-ic", null, ic(o.kind === "channel" ? "volume" : "phone", 30)),
          h("b", { text: o.kind === "channel" ? "No one's in this voice channel yet." : "No one's in the call." }),
          o.kind === "channel" && has(o.ch.perms, P.CONNECT) ? h("span", { text: "Join, and friends who open the server see you here." }) : null));
      }
      body.append(grid);
    }
    stage.append(body, o.inCall ? callDock() : joinBar(o));
    return stage;
  }
  /** The call stage above a DM or group chat, when it has a call. */
  function chatCall(c) {
    if (c.channel != null) return null;
    const here = callIsHere(c);
    const members = here && voice.room ? voice.members : voiceRooms.get(chatKey(c)) || [];
    if (!members.length && !here) return null;
    const label = c.dm || core.data.parties.find((p) => p.id === c.party)?.name || "Call";
    return callStage({ kind: c.party != null ? "party" : "dm", c, members, inCall: here, target: target(c), label });
  }

  function voicePanel() {
    if (!voice.room && !voice.joining && !voice.reconnecting && !voice.error) return h("div");
    const box = h("div.ls-voice-panel");
    if (voice.error && !voice.room && !voice.joining && !voice.reconnecting) {
      box.append(h("div.ls-voice-err", null, ic("wifiOff", 16), h("span.ls-grow", { text: voice.error }), btn("ls-x", ic("x", 16), () => { voice.error = ""; render(); }, "Dismiss")));
      return box;
    }
    const st = callStatus();
    box.classList.add(st.cls);
    const only = voice.peers.size === 1 ? [...voice.peers.values()][0] : null;
    box.append(h("div.ls-voice-top", null,
      h("div.ls-voice-state", null, bars(st.cls === "ok" ? voice.quality() : 0, only ? peerRoute(only) : "Connection"), h("span", { text: st.text })),
      h("span.ls-voice-time", { "data-vtimer": "1", text: callTime() })),
      h("button.ls-voice-where.ls-ell", { type: "button", title: "Go to the call", onclick: openCall, text: voice.label }));
    const can = voice.canSend() && !!voice.room;
    box.append(h("div.ls-voice-acts", null,
      voice.canVideo() ? btn("ls-vbtn" + (voice.cam ? ".on" : ""), ic("video", 18), () => voice.toggleCam(), voice.cam ? "Turn off camera" : "Turn on camera", { disabled: !can }) : null,
      voice.canShare() ? btn("ls-vbtn" + (voice.screen ? ".on" : ""), ic("screenShare", 18), () => voice.toggleScreen(), voice.screen ? "Stop sharing" : "Share your screen", { disabled: !can }) : null,
      btn("ls-vbtn.leave", ic("phoneOff", 21), () => voice.leave(), voice.room ? "Disconnect" : "Cancel")));
    const failed = [...voice.peers.values()].filter((p) => p.state === "failed");
    const lost = failed.filter((p) => !voice.voiceOnly(p.conn)).map((p) => p.name);
    const voiceOnly = failed.filter((p) => voice.voiceOnly(p.conn)).map((p) => p.name);
    if (voice.micError) box.append(h("div.ls-voice-note", null, "Microphone unavailable. ", btn("ls-link", "Try again", () => voice.retryMic())));
    if (lost.length) box.append(h("div.ls-voice-note", { text: `Can't reach ${lost.join(", ")}.` }));
    if (voiceOnly.length) box.append(h("div.ls-voice-note", { text: `Voice only with ${voiceOnly.join(", ")}: video can't get through.` }));
    const self = voice.members.find((m) => m.conn === core.conn);
    if (self?.smute) box.append(h("div.ls-voice-note", { text: "A moderator server-muted you." }));
    if (core.pref("ptt") && voice.room) box.append(h("div.ls-voice-note.info", { text: voice.pttDown ? "Talking…" : `Push to talk: hold ${core.keyLabel(core.pref("pttKey"))}` }));
    return box;
  }

  // Someone is calling: a card on top of everything, in games too.
  let ringHost = null;
  let ringShown = null;
  function paintRing() {
    const c = voice.incoming;
    if (c === ringShown) return;
    ringShown = c;
    if (!c || !core.data) {
      // (answered, declined or missed: the card lifts away rather than vanishing)
      const host = ringHost, card = host?.firstElementChild;
      ringHost = null; ringShown = null;
      if (card && !matchMedia("(prefers-reduced-motion: reduce)").matches) { card.classList.add("out"); setTimeout(() => host.remove(), 160); } else host?.remove();
      return;
    }
    if (!ringHost) {
      ringHost = h("div.ls-ring-host.ls-theme");
      for (const type of ["keydown", "keyup", "mousedown", "mouseup", "pointerdown", "wheel", "contextmenu"]) ringHost.addEventListener(type, (e) => e.stopPropagation());
      document.body.append(ringHost);
    }
    const group = c.party != null ? voice.callName(c) : null;
    const act = (cls, icon, label, run) => h("div.ls-ring-act", null, btn("ls-ring-btn." + cls, ic(icon, icon === "phoneOff" ? 30 : 24), run, label), h("span", { text: label }));
    ringHost.replaceChildren(h("div.ls-ring", { role: "alertdialog", "aria-label": `${c.from} is calling` },
      h("div.ls-ring-av", null, h("span.ls-ring-wave"), h("span.ls-ring-wave.b"), avatar(personOf(c.from), 88)),
      h("div.ls-ring-kicker", { text: group ? "Incoming group call" : "Incoming call" }),
      h("div.ls-ring-name", { text: group || c.from }),
      h("div.ls-sub", { text: group ? `${c.from} started a call` : core.myStatus() === "dnd" ? "Silent: you're on Do Not Disturb" : "wants to talk" }),
      document.pointerLockElement ? h("div.ls-sub.ls-ring-hint", { text: "Press Esc to use your mouse" }) : null,
      h("div.ls-ring-acts", null,
        act("decline", "phoneOff", "Decline", () => voice.decline()),
        voice.canVideo() ? act("video", "video", "Video", () => voice.accept(true)) : null,
        act("accept", "phone", "Answer", () => voice.accept(false)))));
  }

  // ---- voice channel view ----
  function voiceChannelView(menuBtn) {
    const srv = currentServer();
    const ch = channelOf(ui.view.voice);
    const head = h("div.ls-main-head", null, menuBtn, h("span.ls-side-icon", null, ic("volume", 20)), h("b", { text: ch?.name || "" }), h("span.ls-grow"),
      membersBtn("users", "Member list"));
    if (!ch) return [head, h("div.ls-main-body")];
    const inCall = voice.room === "c" + ch.id || (!!voice.target && voice.target.channel === ch.id && (voice.joining || voice.reconnecting));
    const members = voice.room === "c" + ch.id ? voice.members : voiceRooms.get("c" + ch.id) || [];
    return [head, callStage({ kind: "channel", ch, srv, members, inCall, full: true, target: { channel: ch.id }, label: ch.name })];
  }

  // ---- member list / profile column ----
  // (as a drawer, narrower than 900px, it has a title and a close button on top; a column doesn't show them)
  const drawerHead = (label) => h("div.ls-drawer-head", null, h("b.ls-grow", { text: label }), btn("ls-x", ic("x", 20), () => { ui.memberDrawer = false; render(); }, "Close"));
  function renderMembers() {
    if (searchHere()) return searchPanel();
    if (!membersOpen()) return null;
    const c = ui.view.chat;
    if (ui.view.kind === "server" && (c?.channel != null || ui.view.voice || !currentServer())) {
      const srv = currentServer();
      // Loading: the column is there already (with member-shaped placeholders), so the chat doesn't narrow when it fills.
      if (!srv) {
        return h("aside.ls-members", { "aria-label": "Loading members" }, drawerHead("Members"), h("div.ls-skel-row.sect", null, h("i.ls-skel-line")),
          ...[52, 38, 60, 44, 56, 34].map((w) => h("div.ls-skel-row", null, h("i.ls-skel-av"), h("i.ls-skel-line", { style: { width: w + "%" } }))));
      }
      const col = h("aside.ls-members", { "aria-label": "Members" }, drawerHead("Members"));
      const groups = new Map();
      const hoisted = srv.roles.filter((r) => r.hoist && !r.everyone).sort((a, b) => b.position - a.position);
      const online = [];
      const offline = [];
      for (const m of srv.members) {
        if (m.status === "offline") { offline.push(m); continue; }
        const role = hoisted.find((r) => m.roles.includes(r.id));
        if (role) { if (!groups.has(role.id)) groups.set(role.id, []); groups.get(role.id).push(m); } else online.push(m);
      }
      const byName = (a, b) => (a.nick || a.name).localeCompare(b.nick || b.name);
      const section = (label, list, color) => {
        if (!list.length) return;
        col.append(h("div.ls-sect", { text: `${label} — ${list.length}`, style: color ? { color } : null }));
        for (const m of list.sort(byName)) {
          const color2 = topColor(srv, m);
          const row = h("div.ls-member" + (m.status === "offline" ? ".off" : ""), { ...rowKeys("m" + m.name), onclick: (e) => S.manage.profile(m.name, e.currentTarget, srv) },
            avatar(m, 32, m.status), h("div.ls-grow.ls-ell", null,
              h("div.ls-ell", null, h("span", { text: S.nameEl(m.nick || S.shown(m.name)), style: color2 ? { color: color2 } : null }), m.owner ? h("span.ls-crown", { title: "Server owner" }, ic("crown", 13)) : null, ...S.nametags(m.name, { max: 6 })),
              presenceLine(m, { quiet: true })));
          col.append(m.name === meName() ? row : hovered(row, m));
        }
      };
      for (const r of hoisted) section(r.name, groups.get(r.id) || [], null);
      section("Online", online);
      section("Offline", offline);
      return col;
    }
    if (c?.party != null) {
      const p = core.data.parties.find((x) => x.id === c.party);
      if (!p) return null;
      const col = h("aside.ls-members", { "aria-label": "Members" }, drawerHead("Members"));
      col.append(h("div.ls-sect", { text: `Members — ${p.members.length + 1}` }));
      const all = [{ ...core.data.me, status: core.shownStatus(), owner: p.mine }, ...p.members];
      for (const m of all) {
        col.append(h("div.ls-member" + (m.status === "offline" ? ".off" : ""), { ...rowKeys("m" + m.name), onclick: (e) => S.manage.profile(m.name, e.currentTarget, null) },
          avatar(m, 32, m.status), h("div.ls-grow.ls-ell", null, h("div.ls-ell", null, S.shownEl(m.name), m.owner ? h("span.ls-crown", { title: "Group owner" }, ic("crown", 13)) : null, ...S.nametags(m.name, { max: 6 })),
            presenceLine(m, { quiet: true })),
          m.worldCode && m.playingWith !== meName() && m.name !== meName() ? btn("ls-btn.green.small", "Join", () => ui.joinWorld(m.name, m.worldCode, m.game || "minecraft")) : null));
      }
      const addable = core.data.friends.filter((f) => !p.members.some((m) => m.name === f.name));
      // The group's own actions, under a rule below the people.
      col.append(h("div.ls-members-foot", null,
        addable.length ? btn("ls-btn.small.grey.wide", [ic("userPlus", 15), "Add friends"], () => S.manage.addToGroup(p, addable)) : null,
        btn("ls-btn.small.red.wide.ls-leave", [ic("logout", 15), "Leave group"], async () => {
          if (await S.manage.confirm(`Leave ${p.name}`, "You won't get its messages any more unless someone adds you back.", { ok: "Leave group", danger: true })) core.run("party_leave", { id: p.id }).then(() => ui.openHome()).catch((e) => toast(e.message, true));
        })));
      return col;
    }
    if (c?.dm) {
      const col = h("aside.ls-members.ls-profile-col", { "aria-label": "Profile" }, drawerHead("Profile"));
      col.append(S.manage.profileCard(c.dm, null, true));
      return col;
    }
    return null;
  }

  // ---- mounting ----
  ui.mount = (el, opts = {}) => {
    ui.mode = opts.mode || "page";
    if (ui.mode === "overlay") {
      ui.host = h("div.ls-overlay.ls-theme", { role: "dialog", "aria-label": "Social" });
      ui.root = h("div.ls-social", { onkeydown: keyClick });
      // The window's own title bar: what it is, the key that closes it, and a close button.
      ui.barKey = h("kbd");
      const bar = h("div.ls-overlay-bar", null, h("span.ls-overlay-mark", null, S.logo(18)), h("b", { text: "Social" }), h("span.ls-grow"),
        h("span.ls-overlay-hint", null, ui.barKey, " to close"), btn("ls-x", ic("x", 18), () => ui.show(false), "Close (Esc)"));
      ui.host.append(h("div.ls-overlay-win", null, bar, ui.root));
      ui.fab = btn("ls-fab.ls-theme", "", () => ui.show(!ui.open), "Social");
      ui.open = false;
      document.body.append(ui.fab, ui.host);
      // Keep typing and clicks inside the overlay away from the game.
      for (const type of ["keydown", "keyup", "keypress", "mousedown", "mouseup", "wheel", "contextmenu", "pointerdown"]) {
        ui.host.addEventListener(type, (e) => e.stopPropagation());
        ui.fab.addEventListener(type, (e) => e.stopPropagation());
      }
      ui.host.addEventListener("keydown", (e) => { if (e.key === "Escape" && !editing && !ac.open && !document.querySelector(".ls-modal")) ui.show(false); });
      ui.host.addEventListener("mousedown", (e) => { if (e.target === ui.host) ui.show(false); });
      installHotkey();
      document.addEventListener("pointerlockchange", renderOverlayChrome);
    } else {
      ui.host = el;
      ui.root = h("div.ls-social", { onkeydown: keyClick });
      el.replaceChildren(ui.root);
    }
    drawerGestures(ui.root);
    render();
  };
  ui.show = (open) => {
    ui.open = open;
    if (open) {
      core.syncSoon(0);
      if (ui.view.chat) loadChat();
      if (ui.view.server) refreshServerSoon(ui.view.server, 0);
      core.game?.onShow?.();
    } else core.game?.onHide?.();
    core.emit("overlay", open);
    render();
  };
  function renderOverlayChrome() {
    const locked = !!document.pointerLockElement;
    const unread = core.unreadTotal();
    ui.host.hidden = !ui.open || locked;
    ui.fab.hidden = locked || !core.boot;
    ui.barKey.textContent = core.keyLabel(core.pref("hotkey"));
    ui.fab.replaceChildren(core.data?.me ? avatar(core.data.me, 28, core.shownStatus()) : ic("chat", 20),
      h("span", { text: "Social" }), h("kbd", { text: core.keyLabel(core.pref("hotkey")) }), ...(unread ? [pill(unread, ".inline")] : []));
    if (voice.room) ui.fab.classList.add("in-voice"); else ui.fab.classList.remove("in-voice");
  }

  // Hotkey for the overlay (default P, set in settings).
  let swallowUp = null;
  let lastTypingAt = 0;
  // Keys that strongly indicate typing text rather than WASD/action game controls.
  const TYPING_KEY = /^(Key[BCGHIJKLMNOTUVXYZ]|Digit\d|Backspace|Minus|Equal|BracketLeft|BracketRight|Semicolon|Quote|Comma|Period|Slash)$/;
  const editable = (t) => t instanceof Element && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  function noteKey(e) {
    if (!e || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code !== core.pref("hotkey") && TYPING_KEY.test(e.code || "")) lastTypingAt = Date.now();
    else if (e.code === "Enter" || e.code === "Escape") lastTypingAt = 0;
  }
  ui.noteKey = noteKey;
  function installHotkey() {
    addEventListener("keydown", (e) => {
      if (S.binding) return;
      noteKey(e);
      const hk = core.pref("hotkey");
      const isLetter = /^Key[A-Z]$/.test(hk || "");
      if (e.code !== hk || e.repeat || e.ctrlKey || e.altKey || e.metaKey || (isLetter && e.shiftKey) || editable(e.target) || !core.boot) return;
      if (!ui.open && (core.game?.hotkeyBlocked?.() || (isLetter && Date.now() - lastTypingAt < 1200))) return;
      e.preventDefault();
      e.stopPropagation();
      swallowUp = e.code;
      if (document.pointerLockElement) document.exitPointerLock();
      ui.show(!ui.open);
    }, true);
    addEventListener("keyup", (e) => {
      if (e.code !== swallowUp) return;
      swallowUp = null;
      e.preventDefault();
      e.stopPropagation();
    }, true);
  }

  // Title badge for unread things.
  // (only the "(n) " in front is this one's: the page's own title, which the launcher changes per
  // page and for a finished install, stays as it is)
  const badgeTitle = () => {
    const n = core.unreadTotal();
    const base = document.title.replace(/^\(\d+\) /, "");
    const want = n ? `(${n}) ${base}` : base;
    if (document.title !== want) document.title = want;
  };
  core.on("state", badgeTitle);
  S.badgeTitle = badgeTitle;
  document.addEventListener("click", () => {
    if (ui.statusMenu) { ui.statusMenu = false; render(); }
  });

  ui.helpers = { h, btn, keepScrolls, rowKeys, keyClick, avatar, groupAvatar, GAME_ART, serverIcon, statusText, activityText, playTime, P, has, STATUS_LABEL, richText, orderedChannels, displayName, topColor, memberOf, currentServer, refreshServer,
    presenceLine, richPresence, gameIcon, since, statusShape, playing, whereText, changedLately, arriving, jumpToMessage, quickSwitcher };
})();
