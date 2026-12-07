// What the three casino pages share: sign-in, the chip wallet, the lobby and leaderboards, the socket to a
// table (server-side rooms: rt/tables.js), toasts, and the card and chip pieces.
// A game page calls Casino.boot({ game, title, ... mount }) and draws what the table sends it.
(() => {
  "use strict";
  const S = globalThis.LauncherSocial;
  if (!S?.core) return;
  const { core, ui } = S;
  const C = (globalThis.Casino = {});

  // ---- small helpers ----
  C.h = (tag, props, ...kids) => {
    const [name, ...cls] = tag.split(".");
    const e = document.createElement(name || "div");
    if (cls.length) e.className = cls.join(" ");
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === "text") e.textContent = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "style") e.style.cssText = v;
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  };
  const h = C.h;
  C.fmt = (n) => (typeof n === "bigint" || typeof n === "string" && /^-?\d+$/.test(n) ? BigInt(n) : Math.round(n)).toLocaleString("en-US");
  C.short = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : C.fmt(n));
  const RANKS = "23456789TJQKA", SUITS = "cdhs";
  C.cardName = (c) => RANKS[c >> 2] + SUITS[c & 3];

  // ---- toasts ----
  let toasts;
  C.toast = (text, kind = "", more = "") => {
    toasts ||= document.body.appendChild(h("div.cs-toasts"));
    const t = h("div.cs-toast" + (kind ? "." + kind : ""), null, kind === "ach" ? [h("b", { text: text }), more] : text);
    toasts.append(t);
    setTimeout(() => { t.style.transition = "opacity .4s"; t.style.opacity = "0"; setTimeout(() => t.remove(), 450); }, kind === "ach" ? 6000 : 3800);
  };

  // ---- cards ----
  C.card = (c, opts = {}) => {
    const e = h("div.pc", null, h("div.in", null, h("div.f", null, h("img", { alt: "", draggable: "false" })), h("div.b")));
    if (opts.deal) { e.classList.add("deal"); if (opts.delay) e.style.setProperty("--d", opts.delay + "s"); setTimeout(() => e.classList.remove("deal"), 700 + (opts.delay || 0) * 1000); }
    C.setCard(e, c);
    return e;
  };
  C.setCard = (e, c) => {
    const img = e.querySelector("img");
    if (c == null) { e.classList.add("down"); return; }
    const src = `/casino/cards/${C.cardName(c)}.svg`;
    if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    // (a hole card turned over: set the face first, then flip)
    requestAnimationFrame(() => e.classList.remove("down"));
  };
  /** Makes `box` show exactly these cards, dealing new ones in and flipping hidden ones that are now known. */
  C.syncCards = (box, cards) => {
    const have = [...box.children];
    cards.forEach((c, i) => {
      if (have[i]) {
        const down = have[i].classList.contains("down");
        if ((c == null) !== down) C.setCard(have[i], c);
        else if (c != null && have[i].dataset.c !== String(c)) C.setCard(have[i], c);
      } else box.append(C.card(c, { deal: true, delay: (i - have.length) * 0.14 + Math.max(0, i - have.length) * 0 }));
      if (box.children[i]) box.children[i].dataset.c = c == null ? "" : String(c);
    });
    for (let i = box.children.length - 1; i >= cards.length; i--) box.children[i].remove();
    box.dataset.n = String(cards.length);
  };

  // ---- chips ----
  const DENOMS = [50000, 10000, 5000, 1000, 500, 100, 50, 10];
  C.denoms = DENOMS;
  C.chip = (v, opts = {}) => h((opts.button ? "button" : "div") + ".cs-chip.k" + v + (opts.sm ? ".sm" : ""), opts.button ? { type: "button", title: C.fmt(v), onclick: opts.onclick } : null, h("span", { text: v >= 1000 ? v / 1000 + "K" : v }));
  // Keep very large bets inside the chip marker. The full amount stays available on hover.
  C.amountLabel = (amount, style) => {
    const full = C.fmt(amount);
    const digits = String(amount);
    const text = digits.length > 10 ? digits[0] + "." + digits.slice(1, 4) + "e+" + (digits.length - 1) : full;
    return h("span.cs-pill", { style, text, title: full, "aria-label": full });
  };
  /** A little stack of chips worth `amount`, with the number under it. */
  C.stack = (amount) => {
    const list = [];
    let left = Number(amount);
    for (const d of DENOMS) { while (left >= d && list.length < 60) { list.push(d); left -= d; } }
    const shown = list.length > 8 ? [...list.slice(0, 4), ...list.slice(-4)] : list;
    const box = h("div.cs-stack", { style: `--chip-w:34px;--h:${(shown.length - 1) * 5}px` });
    shown.slice().reverse().forEach((v, i) => { const c = C.chip(v); c.style.setProperty("--b", (shown.length - 1 - i) * 5 + "px"); c.style.setProperty("--cw2", "34px"); box.append(c); });
    return h("div", { style: "display:grid;justify-items:center;gap:3px" }, box, C.amountLabel(amount));
  };
  /** A row of chip buttons; picks one denomination. */
  C.rack = (values, onPick) => {
    const box = h("div.cs-rack");
    const btns = values.map((v) => { const b = C.chip(v, { button: true, onclick: () => { api.sel = v; sync(); onPick?.(v); } }); box.append(b); return [v, b]; });
    const api = { el: box, sel: values[0], sync, disable(fn) { btns.forEach(([v, b]) => { b.disabled = fn(v); }); }, values };
    function sync() { btns.forEach(([v, b]) => b.classList.toggle("sel", v === api.sel)); }
    sync();
    return api;
  };

  // ---- a small dialog ----
  C.modal = (title, body, buttons) => {
    const back = h("div", { style: "position:fixed;inset:0;z-index:60;background:#000a;display:grid;place-items:center;padding:16px" });
    const close = () => back.remove();
    const box = h("div.cs-panel", { style: "min-width:min(380px,92vw);display:grid;gap:14px;box-shadow:0 20px 60px #000" }, h("h2", { style: "margin:0", text: title }), body,
      h("div", { style: "display:flex;gap:10px;justify-content:flex-end" }, ...buttons.map(([label, kind, fn]) => h("button.cs-btn" + (kind ? "." + kind : ""), { type: "button", text: label, onclick: () => { if (fn?.() !== false) close(); } }))));
    back.append(box);
    back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
    document.body.append(back);
    return close;
  };

  // ---- the countdown bar along the table's bottom edge ----
  C.countdown = (bar) => {
    let last = null;
    return (view) => {
      const d = view.deadline;
      if (!d) { last = null; bar.style.transition = "none"; bar.style.transform = "scaleX(0)"; return; }
      if (d === last) return;
      last = d;
      const remaining = Math.max(0, d - (Date.now() + C.skew));
      bar.style.transition = "none"; bar.style.transform = "scaleX(1)";
      void bar.offsetWidth;
      bar.style.transition = `transform ${remaining}ms linear`; bar.style.transform = "scaleX(0)";
    };
  };
  C.skew = 0; // server clock minus this one

  // ---- leaderboards ----
  const BOARD_TABS = [["net", "Total winnings"], ["best", "Biggest win"], ["wins", "Rounds won"], ["chips", "Chips"]];
  C.leaderboard = (game, unlimited = false) => {
    const body = h("div.cs-lb"), tabs = h("div.cs-tabs");
    let by = "net";
    let generation = 0;
    const modes = h("div.cs-tabs", { role: "group", "aria-label": "Leaderboard mode" });
    const box = h("div", null, modes, tabs, body);
    const load = async () => {
      const request = ++generation;
      const metric = by, boardUnlimited = unlimited;
      body.replaceChildren(h("div.none", { role: "status", text: "Loading…" }));
      const entries = [];
      const page = async (button) => {
        if (button) button.disabled = true;
        try {
          const d = await core.api("casino_board", { game, by: metric, offset: entries.length, unlimited: boardUnlimited });
          if (request !== generation) return;
          entries.push(...d.top);
          const mine = core.boot?.me?.name;
          const rows = entries.map((r) => h("div.row" + (r.name === mine ? ".me" : ""), null,
            h("span.rk", { text: r.rank }), h("b", { text: S.shownEl ? S.shownEl(r.name) : r.name }),
            h("span", null, C.fmt(r.score), core.boot?.me?.id === 1 && metric !== "chips" ? h("button.cs-btn", {
              type: "button", text: "Remove", "aria-label": `Remove ${r.name}'s ${game} results`, onclick: async (event) => {
                if (!confirm(`Remove ${r.name}'s results from all ${boardUnlimited ? "Unlimited" : "Regular"} ${game} leaderboards?`)) return;
                const button = event.currentTarget;
                button.disabled = true;
                try { await core.api("casino_remove_score", { game, name: r.name, unlimited: boardUnlimited }); if (request === generation) await load(); }
                catch (e) { C.toast(e.message, "bad"); button.disabled = false; }
              },
            }) : null)));
          if (d.more) {
            const more = h("button.cs-btn", { type: "button", text: "Show more", onclick: () => page(more) });
            rows.push(more);
          }
          if (d.me && d.me.rank > entries.length) rows.push(h("div.row.me", null, h("span.rk", { text: d.me.rank }), h("b", { text: "You" }), h("span", { text: C.fmt(d.me.score) })));
          body.replaceChildren(...(rows.length ? rows : [h("div.none", { text: metric === "chips" ? "No one has played yet." : "No results yet. Play a round to get on the board." })]));
        } catch (e) {
          if (request !== generation) return;
          if (button) { button.disabled = false; C.toast(e.message, "bad"); }
          else body.replaceChildren(h("div.none", { role: "alert" }, e.message, " ", h("button.cs-btn", { type: "button", text: "Try again", onclick: load })));
        }
      };
      await page();
    };
    function draw() {
      const tab = (label, active, choose) => h(active ? "button.on" : "button", {
        type: "button", text: label, "aria-pressed": String(active),
        onclick: (event) => {
          if (active) return;
          const group = event.currentTarget.parentElement;
          choose();
          draw();
          group.querySelector(".on").focus({ preventScroll: true });
          load();
        },
      });
      modes.replaceChildren(...[false, true].map((mode) => tab(mode ? "Unlimited" : "Regular", mode === unlimited, () => {
        unlimited = mode;
        if (mode && by === "chips") by = "net";
      })));
      tabs.replaceChildren(...BOARD_TABS.filter(([key]) => !unlimited || key !== "chips")
        .map(([key, label]) => tab(label, key === by, () => { by = key; })));
    }
    draw(); load();
    box.refresh = load;
    return box;
  };

  // ---- the page ----
  C.boot = async (cfg) => {
    const { game } = cfg;
    const modeKey = "casino-unlimited";
    let unlimited = false;
    try { unlimited = sessionStorage.getItem(modeKey) === "1"; } catch {}
    const switchMode = (enabled) => {
      try { sessionStorage.setItem(modeKey, enabled ? "1" : "0"); }
      catch { C.toast("This browser could not save the casino mode.", "bad"); return; }
      location.reload();
    };
    document.documentElement.classList.add("cs");
    document.body.classList.add("cs-body");
    const walletNum = h("span", { text: "…" }), walletSub = h("small");
    const wallet = h("div.cs-wallet", { title: "Free chips. They can't be bought, cashed out or sent to anyone." }, C.chip(100, { sm: true }), walletNum, walletSub);
    const backBtn = h("a.cs-back", { href: "/", "aria-label": "Back to the launcher", title: "Back to the launcher", text: "‹" });
    const title = h("span.cs-title", { text: unlimited ? `${cfg.title} · Unlimited` : cfg.title }), sub = h("span.cs-sub");
    const tablesBtn = h("button.cs-btn", { type: "button", text: "Tables", hidden: true });
    const boardBtn = h("button.cs-btn", { type: "button", text: "Leaderboards", "aria-controls": "casino-boards", "aria-expanded": "false" });
    const bar = h("div.cs-bar", null, backBtn, h("div", null, title, h("br"), sub), h("span.cs-grow"), tablesBtn, boardBtn, wallet);
    if (unlimited) bar.append(h("button.cs-btn", { type: "button", text: "Regular casino", onclick: () => switchMode(false) }));
    else {
      let typed = "", lastKey = 0;
      addEventListener("keydown", (event) => {
        if (event.repeat || event.ctrlKey || event.altKey || event.metaKey ||
            event.target.closest?.("input, textarea, select, [contenteditable]")) return;
        if (event.key.length !== 1) return;
        const now = Date.now();
        typed = ((now - lastKey > 2000 ? "" : typed) + event.key.toLowerCase()).slice(-9);
        lastKey = now;
        if (typed === "freechips") switchMode(true);
      });
    }
    const lobby = h("div.cs-lobby");
    const main = h("div.cs-main", { hidden: true });
    const drawer = h("aside.cs-drawer", { id: "casino-boards", inert: true, "aria-label": "Leaderboards" });
    document.body.append(bar, lobby, main, drawer);
    ui.mount(null, { mode: "overlay" });

    // wallet
    let w = null, tick = null;
    const paintWallet = () => {
      walletNum.textContent = w.unlimited ? "Unlimited" : C.fmt(w.chips);
      if (w.next) {
        const s = Math.max(0, Math.ceil((w.next - Date.now() - C.skew) / 1000));
        walletSub.textContent = s > 0 ? `+${w.refillChips} in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "refilling…";
        if (s <= 0 && !paintWallet.busy) { paintWallet.busy = true; setTimeout(async () => { await loadWallet(); paintWallet.busy = false; }, 1200); }
      } else walletSub.textContent = "";
    };
    const setChips = (chips) => {
      if (!w || unlimited) return;
      const before = w.chips; w.chips = chips;
      if (chips >= w.floor) w.next = null;
      paintWallet();
      if (chips !== before) { wallet.classList.remove("bump"); void wallet.offsetWidth; if (chips > before) wallet.classList.add("bump"); }
      if (chips < w.floor && !w.next) loadWallet();
    };
    const loadWallet = async () => { try { w = (await core.api("casino_wallet", { game, unlimited })).wallet; paintWallet(); } catch (e) { C.toast(e.message, "bad"); } };
    clearInterval(tick); tick = setInterval(() => { if (w?.next) paintWallet(); }, 1000);

    // leaderboards drawer
    const closeDrawer = (restoreFocus = true) => {
      if (drawer.inert) return;
      drawer.classList.remove("open");
      drawer.inert = true;
      boardBtn.setAttribute("aria-expanded", "false");
      if (restoreFocus) boardBtn.focus({ preventScroll: true });
    };
    boardBtn.onclick = () => {
      if (!drawer.inert) return closeDrawer();
      const close = h("button.cs-btn", { type: "button", text: "Close", onclick: () => closeDrawer() });
      drawer.replaceChildren(h("h3", null, "Leaderboards", close), C.leaderboard(game, unlimited),
        h("p.cs-note", { text: "Chips are free and can't be bought, sold or sent to anyone." }));
      drawer.inert = false;
      drawer.classList.add("open");
      boardBtn.setAttribute("aria-expanded", "true");
      close.focus({ preventScroll: true });
    };
    drawer.onkeydown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeDrawer();
      }
    };
    drawer.onfocusout = (event) => {
      if (event.relatedTarget && event.relatedTarget !== boardBtn && !drawer.contains(event.relatedTarget)) {
        closeDrawer(false);
      }
    };

    // the socket to a table
    let ws = null, want = null, tries = 0, beat = null, gameUi = null, current = null;
    const KEEP = "casino-table:" + (unlimited ? "unlimited:" : "") + game;
    const showLobby = () => {
      want = null; current = null;
      clearInterval(beat);
      lobbyBoard?.refresh();
      try { sessionStorage.removeItem(KEEP); } catch { /* private mode */ }
      try { ws?.close(1000); } catch { /* closed */ }
      ws = null;
      gameUi?.destroy?.(); gameUi = null;
      main.hidden = true; main.replaceChildren(); lobby.hidden = false; tablesBtn.hidden = true; sub.textContent = "";
      refreshLobby();
    };
    tablesBtn.onclick = () => (cfg.confirmLeave && gameUi?.seated?.() ? cfg.confirmLeave(showLobby) : showLobby());
    const open = (t) => {
      want = t.n; current = t; tries = 0;
      try { sessionStorage.setItem(KEEP, String(t.n)); } catch { /* private mode */ }
      lobby.hidden = true; main.hidden = false; tablesBtn.hidden = false; sub.textContent = cfg.subtitle(t);
      main.replaceChildren();
      gameUi = cfg.mount(main, { send: (o) => { if (ws?.readyState === 1) ws.send(JSON.stringify(o)); }, table: t, wallet: () => w, toast: C.toast, leave: showLobby });
      connect();
    };
    const connect = () => {
      if (!want) return;
      const sock = ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/casino-ws?game=${game}&n=${want}`);
      let opened = false;
      sock.onopen = () => { if (sock !== ws) return sock.close(); opened = true; tries = 0; gameUi?.status?.(""); clearInterval(beat); beat = setInterval(() => { if (sock.readyState === 1) sock.send('{"type":"HEARTBEAT"}'); }, 25000); };
      sock.onmessage = (e) => {
        if (sock !== ws) return;
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.type === "PONG") return;
        if (m.t === "state") { if (m.serverNow) C.skew = m.serverNow - Date.now(); gameUi?.render(m); }
        else if (m.t === "wallet") setChips(m.chips);
        else if (m.t === "error") C.toast(m.text, "bad");
        else if (m.t === "ach") for (const a of m.list) C.toast(a.name, "ach", a.descr);
      };
      sock.onclose = () => {
        if (sock !== ws || !want) return;
        clearInterval(beat);
        if (!opened && ++tries >= 4) { C.toast("Couldn't open that table. Try again in a moment.", "bad"); showLobby(); return; }
        gameUi?.status?.("Reconnecting…");
        setTimeout(() => { if (sock === ws) connect(); }, Math.min(8000, 700 * 2 ** Math.min(tries, 4)));
      };
    };
    addEventListener("pagehide", () => { want = null; try { ws?.close(1000); } catch { /* gone */ } });

    // the lobby
    let lobbyTimer = null;
    let lobbyBoard = null;
    async function refreshLobby() {
      clearTimeout(lobbyTimer);
      if (lobby.hidden) return;
      let data;
      try { data = await core.api("casino_tables", { game, unlimited }); } catch (e) { C.toast(e.message, "bad"); lobbyTimer = setTimeout(refreshLobby, 8000); return; }
      if (lobby.hidden) return;
      w = data.wallet; paintWallet();
      const cards = data.tables.map((t) => h("div.cs-tcard", null, h("div.felt"), h("div.cs-grow", null, h("b", { text: t.name }), h("div.cs-sub", { text: cfg.describe(t) }),
        h("div.cs-sub", { text: t.seated == null ? "" : t.seated ? `${t.seated} seated` : "Empty" })),
        h("button.cs-btn.pri", { type: "button", text: cfg.joinText || "Play", onclick: () => open(t) })));
      lobbyBoard ||= C.leaderboard(game, unlimited);
      lobby.replaceChildren(h("div", null, h("h2", { text: "Pick a table" }), h("div.cs-tables", null, cards), h("p.cs-note", { text: cfg.rules })),
        h("div", null, h("div.cs-panel", null, h("h2", { text: "Leaderboards" }), lobbyBoard)));
      lobbyTimer = setTimeout(refreshLobby, 15000);
      // A reload while at a table goes straight back to it (the seat and the hand are kept by the table).
      if (!refreshLobby.resumed) { refreshLobby.resumed = true; let kept = null; try { kept = Number(sessionStorage.getItem(KEEP)); } catch { /* private mode */ } const t = data.tables.find((x) => x.n === kept); if (t) open(t); }
    }

    let ok = false;
    try { ok = await core.start(); } catch (e) { C.toast(e.message, "bad"); }
    if (!ok) { location.replace("/"); return; }
    core.on("signedout", () => location.replace("/"));
    await loadWallet();
    await refreshLobby();
    globalThis.LauncherLoading?.ready?.();
    C.setChips = setChips;
    C.wallet = () => w;
    C.closeDrawer = closeDrawer;
  };
})();
