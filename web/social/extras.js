// The social pieces from the features round: invite-link cards and settings,
// room cards, picture grids, report and hide, friend hover cards, looking for
// group, "join their voice call too", the notification bell and the site
// notices banner. ui.js and manage.js call into these when they need them.
(() => {
  const S = (globalThis.LauncherSocial ||= {});
  if (S.extras || !S.core || !S.ui) return;
  const { core, ui } = S;
  const h = (...a) => ui.helpers.h(...a);
  const btn = (...a) => ui.helpers.btn(...a);
  const ic = (name, size) => S.icon(name, size);
  const toast = (t, bad, action) => ui.toast(t, bad, action);
  const gameName = (id) => core.gameName(id);
  const gameIcon = (id, size) => ui.helpers.gameIcon(id, size);

  const style = document.createElement("style");
  style.textContent = `
.ls-imgs{display:grid;gap:4px;max-width:420px;margin-top:4px}
.ls-imgs button{padding:0;border:0;background:none;cursor:zoom-in;border-radius:8px;overflow:hidden;min-width:0}
.ls-imgs img{display:block;width:100%;height:100%;object-fit:cover}
.ls-imgs.n1{grid-template-columns:1fr}.ls-imgs.n1 img{height:auto;max-height:320px;object-fit:contain;object-position:left}
.ls-imgs.n2{grid-template-columns:1fr 1fr}.ls-imgs.n2 button{aspect-ratio:1}
.ls-imgs.n4{grid-template-columns:1fr 1fr}.ls-imgs.n4 button{aspect-ratio:4/3}
.ls-imgs.many{grid-template-columns:repeat(3,1fr)}.ls-imgs.many button{aspect-ratio:1}
.ls-tray{display:flex;gap:8px;flex-wrap:wrap;padding:8px 10px;align-items:flex-end;border-radius:10px 10px 0 0;background:var(--ls-panel2)}
.ls-tray-item{position:relative;width:76px;height:76px;border-radius:8px;overflow:hidden;background:#0004}
.ls-tray-item img{width:100%;height:100%;object-fit:cover}
.ls-tray-item button{position:absolute;top:2px;right:2px;width:22px;height:22px;display:grid;place-items:center;border:0;border-radius:6px;background:#000b;color:#fff;cursor:pointer;padding:0}
.ls-tray-share{display:flex;gap:6px;align-items:center;font-size:12px;opacity:.85;flex-basis:100%;cursor:pointer}
.ls-card{display:flex;gap:12px;align-items:center;max-width:420px;padding:12px;margin-top:6px;border-radius:10px;background:var(--ls-panel2);border:1px solid #ffffff14}
.ls-card .ls-grow{min-width:0}.ls-card b{display:block}.ls-card.off{opacity:.6}
.ls-hover{position:fixed;z-index:1200;width:280px;padding:0;border-radius:12px;overflow:hidden;background:var(--ls-panel2,#1b2430);box-shadow:0 10px 30px #0009;border:1px solid #ffffff18;color:var(--ls-text,#eee);font-size:13px}
.ls-hover-art{height:84px;background-size:cover;background-position:center 30%}
.ls-hover-body{padding:10px 12px;display:flex;flex-direction:column;gap:6px}
.ls-hover-acts{display:flex;gap:6px;flex-wrap:wrap}
.ls-lfg{padding:20px 16px 32px;overflow:auto;flex:1}
.ls-lfg-in{max-width:880px;margin:0 auto;display:flex;flex-direction:column;gap:12px}
.ls-lfg-you{display:flex;flex-wrap:wrap;gap:14px;align-items:center;padding:18px;border-radius:14px;background:var(--ls-panel2);border:1px solid #ffffff14}
.ls-lfg-you.on{border-color:#4cc38a66}
.ls-lfg-you>.ls-grow{min-width:200px}
.ls-lfg-you b{font-size:16px}
.ls-lfg-games{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.ls-lfg-game{display:flex;gap:8px;align-items:center;padding:6px 12px 6px 6px;border-radius:10px;background:#ffffff0f;color:inherit;text-decoration:none;font-size:13px;font-weight:600}
.ls-lfg-game:hover,.ls-lfg-game:focus-visible{background:#ffffff24}
.ls-lfg-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center;flex-basis:100%}
.ls-lfg-form select{width:auto}.ls-lfg-form input{flex:1;min-width:160px}
.ls-lfg-h{margin:12px 0 0;font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.65}
.ls-lfg-rooms{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
.ls-lfg-room{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:14px;background:var(--ls-panel2);border:1px solid #ffffff14;min-width:0}
.ls-lfg-top{display:flex;gap:12px;align-items:center;min-width:0}.ls-lfg-top>.ls-grow{min-width:0}
.ls-lfg-facts{display:flex;flex-wrap:wrap;gap:6px;font-size:12px}
.ls-lfg-facts span{padding:3px 9px;border-radius:calc(10px * var(--sq, 1));background:#ffffff12}
.ls-lfg-facts .need{background:#4cc38a2e;color:#8be0b6;font-weight:700}
.ls-lfg-room p{margin:0;font-size:13.5px;overflow-wrap:anywhere}
.ls-lfg-room>.ls-btn,.ls-lfg-acts{margin-top:auto}.ls-lfg-acts>.ls-btn{flex:1}
.ls-bell{position:relative}
.ls-bell .ls-pill{position:absolute;top:-4px;right:-4px}
.ls-pop:has(>.ls-bell-panel){overflow:hidden;background:#151b26!important;color:#eef2f7;border:1px solid #ffffff1a;border-radius:16px;box-shadow:0 24px 60px #000a!important}
.ls-pop>.ls-menu.static.ls-bell-panel{width:380px;max-width:calc(100vw - 16px);max-height:min(520px,calc(100vh - 110px));display:flex;flex-direction:column;padding:0;gap:0}
.ls-bell-head{display:flex;gap:14px;align-items:center;padding:14px 16px 11px;border-bottom:1px solid #ffffff14}
.ls-bell-head b{font-size:16px}
.ls-bell-head button{padding:0;border:0;background:none;color:#9fb0c6;font:600 12.5px var(--ls-font,system-ui);cursor:pointer}
.ls-bell-head button:hover,.ls-bell-head button:focus-visible{color:#fff;text-decoration:underline}
.ls-bell-list{overflow-y:auto;padding:6px;min-height:0;scrollbar-width:thin;scrollbar-color:#ffffff30 transparent}
.ls-bell-sect{padding:9px 10px 4px;font-size:12px;font-weight:700;color:#8394ab}
.ls-bell-row{display:grid;grid-template-columns:40px minmax(0,1fr) 8px;gap:12px;align-items:center;flex:none;width:100%;text-align:left;padding:9px 10px;border:0;border-radius:10px;background:none;color:inherit;font:inherit;cursor:pointer}
.ls-bell-row:hover,.ls-bell-row:focus-visible{background:#ffffff10}
.ls-bell-row>span{min-width:0}
.ls-bell-pic{width:40px;height:40px;border-radius:10px;display:grid;place-items:center;background:#ffffff12;color:#cfe0f7;overflow:hidden}
.ls-bell-pic img{width:100%;height:100%;object-fit:cover}
.ls-bell-title{display:block;font-size:13.5px;font-weight:650;line-height:1.3;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.ls-bell-text{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12.5px;line-height:1.35;color:#aab8cc}
.ls-bell-when{display:block;margin-top:2px;font-size:11.5px;color:#71819a}
.ls-bell-dot{width:8px;height:8px;border-radius:50%;corner-shape:round}
.ls-bell-row.new .ls-bell-dot{background:var(--t-accent,#4b9bff)}
.ls-bell-empty{padding:34px 16px;text-align:center;font-size:13.5px;color:#8394ab}
.cx-top .cx-round.ls-bell::after{content:"Notifications"}
.cx-top .cx-round.ls-bell.open::after{display:none}
.ls-news{display:flex;gap:10px;align-items:center;margin:8px 16px 0;padding:8px 12px;border-radius:10px;background:var(--ls-panel2,#1b2430);border:1px solid #ffffff1f;color:var(--ls-text,#eee);font-size:14px}
.ls-news .ls-grow{min-width:0}
.ls-hidden-msg{padding:2px 16px;font-size:12px;opacity:.6}
`;
  (document.head || document.documentElement).append(style);

  // ---- K: pictures in a message ----
  /** "::imgs::<id>,<id>\n<text>" -> { ids, text } */
  const parseImgs = (body) => {
    const rest = body.slice(8);
    const nl = rest.indexOf("\n");
    return { ids: (nl < 0 ? rest : rest.slice(0, nl)).split(",").map((x) => x.replace(/[^0-9a-f]/g, "")).filter((x) => x.length === 32), text: nl < 0 ? "" : rest.slice(nl + 1) };
  };
  /** sources: [{src, full}] */
  function grid(sources, onload) {
    const n = sources.length;
    const box = h("div.ls-imgs." + (n === 1 ? "n1" : n === 2 ? "n2" : n <= 4 ? "n4" : "many"));
    for (const s of sources) {
      box.append(h("button", { type: "button", "aria-label": "Open picture", onclick: () => { if (s.full) S.manage.lightbox(s.full); } },
        h("img", { src: s.src, alt: "picture", decoding: "async", loading: "lazy", onload })));
    }
    return box;
  }
  /** Shares one of my own sent pictures to my profile. */
  async function shareShot(image, game) {
    try { await core.api("shot_share", { image, game: game || core.game?.id || null }); toast("Added to your profile's screenshots."); }
    catch (e) { toast(e.message, true); }
  }

  // ---- V / AB: invite cards ----
  const SITE_HOSTS = ["learnacad.dev", "mcweb-8ek.pages.dev", "backuplauncher.pages.dev", "gamelauncher.pages.dev", "studyportal-ay5.pages.dev", "mathworksheets-bz8.pages.dev", "readinghub.pages.dev", "classarchive.pages.dev"];
  /** The invite code if this link is one of the site's invite links. */
  const inviteIn = (url) => {
    try {
      const u = new URL(url);
      if (u.host !== location.host && !SITE_HOSTS.includes(u.host)) return null;
      return /^\/invite\/([A-Za-z0-9]{3,32})\/?$/.exec(u.pathname)?.[1] || null;
    } catch { return null; }
  };
  const peeks = new Map();
  const peek = (code) => {
    let p = peeks.get(code.toLowerCase());
    if (!p) {
      p = core.api("invite_link_peek", { code });
      peeks.set(code.toLowerCase(), p);
      setTimeout(() => peeks.delete(code.toLowerCase()), 60_000);
      p.catch(() => peeks.delete(code.toLowerCase()));
    }
    return p;
  };
  const members = (s) => `${s.members} member${s.members === 1 ? "" : "s"} · ${s.online} online`;
  function openServer(id) {
    if (core.game && ui.mode === "overlay") { ui.openServer(id); ui.show(true); return; }
    if (S.openServer) S.openServer(id); else ui.openServer(id);
  }
  async function joinByCode(code, button) {
    if (button) button.disabled = true;
    try {
      const out = await core.api("invite_link_join", { code });
      peeks.delete(code.toLowerCase());
      await core.sync();
      openServer(out.server);
    } catch (e) { toast(e.message, true); if (button) button.disabled = false; }
  }
  const serverCard = (server, sub, action) => h("div.ls-card", null, ui.helpers.serverIcon(server, 48),
    h("div.ls-grow", null, h("b.ls-ell", { text: server.name }), h("div.ls-sub", { text: sub })), action);
  function inviteCard(code, done) {
    const slot = h("div", null, h("div.ls-card", null, h("div.ls-sub", { text: "Loading invite…" })));
    peek(code).then((p) => {
      if (!p.server) slot.replaceChildren(h("div.ls-card.off", null, ic("inbox", 22), h("div.ls-grow", null, h("b", { text: "Server invite" }), h("div.ls-sub", { text: p.problem || "This invite can't be used." }))));
      else {
        const action = p.member ? btn("ls-btn.small.grey", "Open", () => openServer(p.server.id))
          : p.ok ? btn("ls-btn.small.green", "Join", (e) => joinByCode(code, e.currentTarget)) : null;
        slot.replaceChildren(serverCard(p.server, p.problem || members(p.server), action));
        if (!p.ok && !p.member) slot.firstChild.classList.add("off");
      }
      done?.();
    }).catch((e) => slot.replaceChildren(h("div.ls-card.off", null, h("div.ls-sub", { text: e.message }))));
    return slot;
  }
  /** AB: a direct invite from the person this DM is with, as the same card. */
  const directInviteCard = (inv) => serverCard(inv, `${inv.by} invited you to this server`, h("div.ls-hover-acts", null,
    btn("ls-btn.small.green", "Join", async () => {
      try { const out = await core.api("server_invite_respond", { id: inv.id, accept: true }); await core.sync(); openServer(out.server); } catch (e) { toast(e.message, true); }
    }),
    btn("ls-btn.small.grey", "Decline", () => core.api("server_invite_respond", { id: inv.id, accept: false }).then(() => core.sync()).catch((e) => toast(e.message, true)))));

  // Server settings > Invites.
  const EXPIRY = [["30m", "30 minutes"], ["1h", "1 hour"], ["6h", "6 hours"], ["1d", "1 day"], ["7d", "7 days"], ["never", "Never"]];
  const USES = [1, 5, 10, 25, 50, 100, 0];
  function invitesTab(pane, srv) {
    const err = h("div.ls-form-err");
    const list = h("div.ls-form");
    const expires = h("select.ls-input", null, ...EXPIRY.map(([v, l]) => h("option", { value: v, text: l, selected: v === "7d" })));
    const uses = h("select.ls-input", null, ...USES.map((n) => h("option", { value: n, text: n ? `${n} use${n === 1 ? "" : "s"}` : "No limit", selected: !n })));
    const custom = h("input.ls-input", { maxLength: 32, placeholder: "Optional, like AmongUs", autocomplete: "off", spellcheck: false });
    const linkOf = (code) => `${location.origin}/invite/${code}`;
    const copy = (code) => navigator.clipboard?.writeText(linkOf(code)).then(() => toast("Link copied."), () => toast(linkOf(code)));
    const paint = (links) => {
      list.replaceChildren(h("div.ls-sect", { text: "Links" }));
      if (!links.length) list.append(h("div.ls-sub", { text: "No links yet." }));
      for (const l of links) {
        const left = l.expires ? `expires ${new Date(l.expires).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "never expires";
        list.append(h("div.ls-card" + (l.problem ? ".off" : ""), null, h("div.ls-grow", null, h("b.ls-ell", { text: linkOf(l.code) }),
          h("div.ls-sub", { text: `${l.uses}${l.maxUses ? ` of ${l.maxUses}` : ""} use${l.uses === 1 && !l.maxUses ? "" : "s"} · ${l.problem ? l.problem : left} · by ${l.by}` })),
          l.problem ? null : btn("ls-btn.small.grey", "Copy", () => copy(l.code)),
          l.problem ? null : btn("ls-btn.small.red", "Revoke", () => core.api("invite_link_revoke", { id: srv.server.id, code: l.code }).then((o) => paint(o.links)).catch((e) => toast(e.message, true)))));
      }
    };
    const load = () => core.api("invite_link_list", { id: srv.server.id }).then((o) => paint(o.links)).catch((e) => { err.textContent = e.message; });
    const field = (label, el) => h("label.ls-field", null, h("span.ls-field-label", { text: label }), el);
    pane.append(h("h3", { text: "Invite links" }), field("Expires after", expires), field("Can be used", uses), field("Custom name", custom),
      btn("ls-btn", "Make invite link", async () => {
        err.textContent = "";
        try {
          const o = await core.api("invite_link_create", { id: srv.server.id, expires: expires.value, maxUses: Number(uses.value), custom: custom.value.trim() });
          custom.value = "";
          copy(o.code);
          load();
        } catch (e) { err.textContent = e.message; }
      }), err, list);
    load();
  }

  // ---- Q: "<name> is hosting <game>" cards ----
  /** body "::room::<game>::<code>::<host>". Live while that member is still in that room. */
  function roomParts(body) {
    const [game, code, ...host] = body.slice(8).split("::");
    return { game, code, host: host.join("::") };
  }
  function roomState(body, srv) {
    const r = roomParts(body);
    const me = core.data?.me?.name;
    const p = r.host === me ? null : srv?.members.find((m) => m.name === r.host) || core.data?.friends.find((f) => f.name === r.host);
    const live = r.host === me ? !!core.game?.inviteCode?.() : !!p && p.status !== "offline" && p.game === r.game && p.worldCode === r.code;
    const players = live ? Number(/(\d+) players?\b/.exec(p?.activity || "")?.[1]) || null : null;
    return { ...r, live, players, mine: r.host === me };
  }
  function roomCard(body, srv) {
    const r = roomState(body, srv);
    return h("div.ls-card" + (r.live ? "" : ".off"), null, gameIcon(r.game, 40),
      h("div.ls-grow", null, h("b", { text: `${S.shown(r.host)} is hosting ${gameName(r.game)}` }),
        h("div.ls-sub", { text: !r.live ? "The room has closed." : r.players ? `${r.players} player${r.players === 1 ? "" : "s"}` : "Room open" })),
      r.live && !r.mine ? btn("ls-btn.small.green", "Join", () => ui.joinWorld(r.host, r.code, r.game)) : null);
  }

  // ---- I: report, block, hide ----
  const REASONS = [["bullying", "Bullying or harassment"], ["spam", "Spam"], ["inappropriate", "Inappropriate pictures or words"], ["cheating", "Cheating"], ["impersonation", "Pretending to be someone else"], ["other", "Something else"]];
  function report({ name, msg }) {
    document.querySelector(".ls-pop")?.remove();
    const reason = h("select.ls-input", null, h("option", { value: "", text: "Pick a reason" }), ...REASONS.map(([v, l]) => h("option", { value: v, text: l })));
    const note = h("textarea.ls-input", { rows: 3, maxLength: 500, placeholder: "Anything the admins should know (optional)" });
    const err = h("div.ls-form-err");
    S.manage.modal(`Report ${name}`, h("div.ls-form", null, reason, note,
      h("div.ls-sub", { text: msg ? "The admins will see this message and the few before it." : "The admins will see your reason and note." }), err), {
      actions: (close) => [btn("ls-btn.grey", "Cancel", close), btn("ls-btn.red", "Send report", async () => {
        if (!reason.value) { err.textContent = "Pick a reason."; return; }
        try { await core.api("report", { name, msg, reason: reason.value, note: note.value }); close(); toast("Report sent. You can also block them."); }
        catch (e) { err.textContent = e.message; }
      })],
    });
  }
  const mutedList = () => String(core.pref("muted") || "").split("\n").filter(Boolean);
  const isHidden = (name) => mutedList().includes(name);
  function toggleHidden(name) {
    const list = mutedList();
    const next = list.includes(name) ? list.filter((n) => n !== name) : [...list, name].slice(-100);
    core.setPrefs({ muted: next.join("\n") }).catch((e) => toast(e.message, true));
    toast(list.includes(name) ? `${name}'s server messages show again.` : `${name}'s messages in servers are hidden for you.`);
    ui.repaint?.();
  }

  // ---- O: friend hover cards ----
  let hoverEl = null, hoverTimer = 0, hoverFor = null;
  function closeHover() { clearTimeout(hoverTimer); hoverEl?.remove(); hoverEl = null; hoverFor = null; }
  function showHover(anchor, person) {
    closeHover();
    if (!anchor.isConnected || !person) return;
    const playing = person.game && person.status && person.status !== "offline";
    const art = playing ? core.boot?.games?.find((g) => g.id === person.game)?.art : null;
    const card = h("div.ls-hover.ls-theme", { role: "tooltip" });
    if (art && ui.helpers.GAME_ART.has(art)) card.append(h("div.ls-hover-art", { style: { backgroundImage: `url("/launcher/art/${art}-hero.webp")` } }));
    const acts = h("div.ls-hover-acts");
    const go = (fn) => () => { closeHover(); fn(); };
    if (person.worldCode && person.playingWith !== core.data?.me?.name) acts.append(btn("ls-btn.small.green", "Join", go(() => ui.joinWorld(person.name, person.worldCode, person.game || "minecraft"))));
    acts.append(btn("ls-btn.small", "Message", go(() => ui.openDm(person.name))),
      btn("ls-btn.small.grey", "Profile", go(() => (S.openProfile ? S.openProfile(person.name) : S.manage.profile(person.name, anchor, null)))));
    card.append(h("div.ls-hover-body", null, h("b", null, S.shownEl(person.name)),
      playing ? ui.helpers.richPresence(person, { size: 36, kicker: false }) : h("div.ls-sub", { text: ui.helpers.statusText(person) }), acts));
    document.body.append(card);
    const r = anchor.getBoundingClientRect(), box = card.getBoundingClientRect();
    const right = r.right + 8 + box.width < innerWidth;
    card.style.left = `${Math.max(8, right ? r.right + 8 : r.left - box.width - 8)}px`;
    card.style.top = `${Math.max(8, Math.min(innerHeight - box.height - 8, r.top))}px`;
    card.onmouseenter = () => clearTimeout(hoverTimer);
    card.onmouseleave = () => { hoverTimer = setTimeout(closeHover, 200); };
    hoverEl = card;
    hoverFor = anchor;
  }
  /** A card for a friend's row, on mouse hover or controller / keyboard focus. */
  function hover(row, person) {
    if (!person || !person.status || person.status === "offline" || matchMedia("(hover: none)").matches) return row;
    row.addEventListener("mouseenter", () => { clearTimeout(hoverTimer); hoverTimer = setTimeout(() => showHover(row, person), 450); });
    row.addEventListener("mouseleave", () => { clearTimeout(hoverTimer); hoverTimer = setTimeout(closeHover, 220); });
    row.addEventListener("focus", () => { if (document.documentElement.classList.contains("lx-pad")) showHover(row, person); });
    row.addEventListener("blur", () => { setTimeout(() => { if (hoverFor === row && !hoverEl?.contains(document.activeElement)) closeHover(); }, 100); });
    row.addEventListener("click", closeHover);
    return row;
  }
  addEventListener("scroll", closeHover, true);
  addEventListener("keydown", (e) => { if (e.key === "Escape") closeHover(); }, true);
  addEventListener("hashchange", closeHover);

  // ---- G: looking for group ----
  let lfg = { data: null, at: 0 };
  async function loadLfg(repaint) {
    try { lfg = { data: await core.api("lfg_list"), at: Date.now() }; }
    catch (e) { lfg = { data: null, at: Date.now(), error: e.message }; }
    repaint?.();
  }
  const ROOM_GAMES = ["minecraft", "horizon", "terraria", "stardew", "stickfight", "escapists2", "peak", "amongus"];
  /** The open rooms, for the home screens: asked for when a home is drawn, at most once a minute. */
  function openRooms() {
    if (Date.now() - lfg.at > 60_000) {
      lfg.at = Date.now();
      const was = JSON.stringify(lfg.data?.posts || []);
      // (the home is only drawn again when the list really changed)
      loadLfg(() => { if (JSON.stringify(lfg.data?.posts || []) !== was) core.emit("news"); });
    }
    return lfg.data?.posts || [];
  }
  const empty = (icon, title, hint, action) => h("div.ls-empty-state", null, h("div.ls-empty-art", null, ic(icon, 30)), h("b", { text: title }), h("div.ls-sub", { text: hint }), action || null);
  const openGame = (id) => {
    const g = core.boot.games.find((x) => x.id === id);
    if (g?.path) location.href = g.path; else toast("That game isn't in your library.", true);
  };
  function lfgView(menuBtn) {
    const again = () => ui.repaint?.();
    const send = (body) => core.api("lfg_post", body).then(() => loadLfg(again)).catch((e) => toast(e.message, true));
    const head = h("div.ls-main-head", null, menuBtn, h("span.ls-side-icon", null, ic("userPlus", 20)), h("b", { text: "Looking for group" }), h("span.ls-grow"),
      btn("ls-icon", ic("refresh", 18), () => loadLfg(again), "Refresh"));
    const page = h("div.ls-lfg-in");
    const body = h("div.ls-lfg", null, page);
    // (asked for when the page is open, at most every 20 s: no polling)
    if (Date.now() - lfg.at > 20_000) { lfg.at = Date.now(); loadLfg(again); }
    const d = lfg.data;
    if (!d) {
      page.append(lfg.error ? empty("wifiOff", "Couldn't load the rooms", lfg.error, btn("ls-btn.small", "Try again", () => loadLfg(again)))
        : h("div.ls-sub", { text: "Loading…" }));
      return [head, body];
    }
    // your side: your post, or the form to make one (any game, from anywhere)
    const host = (g) => ROOM_GAMES.includes(g);
    if (d.mine) {
      const m = d.mine;
      page.append(h("section.ls-lfg-you.on", null, gameIcon(m.game, 52), h("div.ls-grow", null, h("b", { text: `You're looking for players in ${gameName(m.game)}` }),
        h("div.ls-sub", { text: `Need ${m.need}${m.note ? ` · ${m.note}` : ""}. ${m.code ? "Your room is attached, so people can join it straight away." : host(m.game) ? "Host a room in the game and it's attached here, so people can join it straight away." : "People can message you or open the game."} It leaves the list after 30 minutes or when you leave the site.` })),
        btn("ls-btn.small.grey", "Remove", () => send({ stop: true }))));
    } else {
      const mine = core.boot.games.filter((g) => g.path);
      const pick = d.playing && mine.some((g) => g.id === d.playing) ? d.playing : (mine.find((g) => host(g.id)) || mine[0])?.id;
      const game = h("select.ls-input", { "aria-label": "Game" }, ...mine.map((g) => h("option", { value: g.id, text: g.name, selected: g.id === pick })));
      const need = h("select.ls-input", { "aria-label": "Players needed" }, ...[1, 2, 3, 4, 5, 7, 10].map((n) => h("option", { value: n, text: `Need ${n}` })));
      const note = h("input.ls-input", { maxLength: 80, "aria-label": "Note", placeholder: "Note (optional)" });
      page.append(h("section.ls-lfg-you" + (d.hosting ? ".on" : ""), null, h("div.ls-grow", null, h("b", { text: "Need players?" }),
        h("div.ls-sub", { text: d.hosting ? `You're hosting ${gameName(d.hosting.game)}. Post it and people can join your room straight away.` : "Post the game you want to play. If you host a room in it, people can join it straight from here." })),
        h("div.ls-lfg-form", null, game, need, note, btn("ls-btn.small.green", "Post", () => send({ game: game.value, need: Number(need.value), note: note.value })))));
    }
    page.append(h("h3.ls-lfg-h", { text: d.posts.length ? `Looking for players · ${d.posts.length}` : "Looking for players" }));
    if (!d.posts.length) page.append(empty("userPlus", "Nobody's looking for players right now", "A post shows up here as soon as someone makes one."));
    else page.append(h("div.ls-lfg-rooms", null, ...d.posts.map((p) => h("section.ls-lfg-room", null,
      h("div.ls-lfg-top", null, gameIcon(p.game, 48), h("div.ls-grow", null, h("b.ls-ell", { text: gameName(p.game) }),
        h("div.ls-sub.ls-ell", null, p.code ? "Hosted by " : "Posted by ", S.shownEl(p.name)))),
      h("div.ls-lfg-facts", null, h("span.need", { text: `Need ${p.need}` }), h("span", { text: p.code ? (p.players ? `${p.players} playing` : "Room open") : p.inGame ? "In the game" : "Not in a room yet" }), h("span", { text: core.ago(p.at) })),
      p.note ? h("p", { text: p.note }) : null,
      // (a room: straight in; otherwise talk first, or open the game and wait for theirs)
      p.code ? btn("ls-btn.green", "Join", () => ui.joinWorld(p.name, p.code, p.game))
        : h("div.ls-row-gap.ls-lfg-acts", null, btn("ls-btn.green", "Message", () => ui.openDm(p.name)), btn("ls-btn.grey", "Open game", () => openGame(p.game)))))));
    return [head, body];
  }

  // ---- H: join their voice call too ----
  const VOICE_KEY = "lx-join-voice";
  async function offerCall(name) {
    try {
      const { call } = await core.api("friend_voice", { name });
      if (!call || S.voice?.room) return;
      const target = call.channel != null ? { channel: call.channel } : { party: call.party };
      toast(`${S.shown(name)} is in a voice call. Join their voice call too?`, false, {
        label: "Join call", run: () => S.voice.join(target, call.label || "Voice", call.server ?? null),
      });
    } catch {}
  }
  /** After a Join button: now (same page) or once the game page has loaded. */
  function afterJoin(name, samePage) {
    if (samePage) { offerCall(name); return; }
    try { sessionStorage.setItem(VOICE_KEY, JSON.stringify({ name, at: Date.now() })); } catch {}
  }
  if (location.pathname.startsWith("/games/")) {
    const off = core.on("state", () => {
      off();
      let want = null;
      try { want = JSON.parse(sessionStorage.getItem(VOICE_KEY) || "null"); sessionStorage.removeItem(VOICE_KEY); } catch {}
      // (a moment later, once the page's socket has its id: voice needs it)
      if (want && Date.now() - want.at < 120_000) setTimeout(() => offerCall(want.name), 2500);
    });
  }

  // ---- AI: the notification bell ----
  const bell = { data: null, loading: null, buttons: new Set() };
  const ICONS = { friend: "userPlus", invite: "inbox", dm: "chat", mention: "chat", night: "gamepad", report: "shield", digest: "activity", update: "download", announce: "megaphone" };
  const items = () => {
    const d = bell.data;
    if (!d) return [];
    const seen = Number(core.pref("bellAt") || 0);
    // One line a game: its newest update.
    const updates = new Map();
    for (const u of d.updates) if (!updates.has(u.game)) updates.set(u.game, u);
    return [
      // (new-DM notices stay on the server for push and pop-ups; the bell doesn't list them)
      ...d.notices.filter((n) => n.kind !== "dm").map((n) => ({ ...n, unread: !n.read })),
      ...d.announcements.map((a) => ({ kind: "announce", text: a.text, link: a.link, at: a.at, unread: !!seen && a.at > seen })),
      ...[...updates.values()].map((u) => ({ kind: "update", game: u.game, text: u.text, link: `#/library/${u.game}`, at: u.at, unread: !!seen && u.at > seen })),
    ].sort((a, b) => b.at - a.at);
  };
  const unreadCount = () => items().filter((i) => i.unread).length;
  function paintBadges() {
    const n = unreadCount();
    for (const b of [...bell.buttons]) {
      if (!b.isConnected && b._shown) { bell.buttons.delete(b); continue; }
      if (b.isConnected) b._shown = true;
      b.querySelector(".ls-pill")?.remove();
      if (n) b.append(h("span.ls-pill", { text: n > 9 ? "9+" : String(n) }));
      b.setAttribute("aria-label", n ? `Notifications, ${n} unread` : "Notifications");
    }
  }
  function loadBell() {
    bell.loading ||= core.api("notices").then((d) => {
      bell.data = d;
      // (the first time: game updates and site notices from before now aren't "unread")
      if (!core.pref("bellAt")) core.setPrefs({ bellAt: String(Date.now()) }).catch(() => {});
      paintBadges();
    }).catch(() => {}).finally(() => { bell.loading = null; });
    return bell.loading;
  }
  function follow(link) {
    if (!link) return;
    if (/^https:\/\//.test(link)) { open(link, "_blank", "noopener"); return; }
    if (location.pathname.startsWith("/games/")) location.href = "/" + link;
    else location.hash = link;
  }
  const TITLES = { friend: "Friend request", invite: "Invite", dm: "Message", mention: "Mention", night: "Looking for players", report: "Report", digest: "Weekly summary", announce: "Announcement" };
  /** A notice as a title and a line under it; a game update leads with the game. */
  const wording = (i) => {
    if (i.kind === "update") {
      const at = i.text.indexOf(" was updated: ");
      return at < 0 ? [core.gameName(i.game), i.text] : [i.text.slice(0, at), i.text.slice(at + 14)];
    }
    return [TITLES[i.kind] || "Notice", i.kind === "digest" ? i.text.replace(/^Weekly summary: /, "") : i.text];
  };
  function picture(i) {
    const box = h("span.ls-bell-pic");
    const icon = () => ic(ICONS[i.kind] || "inbox", 19);
    if (i.game) box.append(h("img", { src: S.iconUrl ? S.iconUrl(i.game) : `/launcher/logos/${i.game}-icon.webp`, alt: "", onerror: (e) => e.target.replaceWith(icon()) }));
    else box.append(icon());
    return box;
  }
  function openBell(anchor) {
    const box = h("div.ls-menu.static.ls-bell-panel", { role: "dialog", "aria-label": "Notifications" });
    let pop = null;
    // What was unread when it opened keeps its dot while it's open; the badge clears at once.
    const fresh = new Set();
    const keyOf = (i) => `${i.kind}|${i.at}|${i.text}`;
    const paint = () => {
      const list = items().slice(0, 60);
      box.replaceChildren(h("div.ls-bell-head", null, h("b.ls-grow", { text: "Notifications" }),
        bell.data?.notices.some((n) => n.kind !== "dm") ? h("button", { type: "button", onclick: (e) => { e.stopPropagation(); core.api("notices_clear").then(() => { bell.data.notices = []; fresh.clear(); markAll(); }, (x) => toast(x.message, true)); } }, "Clear") : null));
      const body = h("div.ls-bell-list");
      if (!list.length) body.append(h("div.ls-bell-empty", { text: bell.data ? "Nothing new." : "Loading…" }));
      const row = (i) => {
        const [title, line] = wording(i);
        return h("button.ls-bell-row" + (fresh.has(keyOf(i)) ? ".new" : ""), { type: "button", onclick: () => {
          if (i.id && !i.read) { const n = bell.data.notices.find((x) => x.id === i.id); if (n) n.read = true; core.api("notices_read", { id: i.id }).catch(() => {}); paintBadges(); }
          pop?.remove(); follow(i.link);
        } }, picture(i), h("span", null, h("span.ls-bell-title", { text: title }), h("span.ls-bell-text", { text: line }), h("span.ls-bell-when", { text: core.ago(i.at) })), h("span.ls-bell-dot"));
      };
      const first = list.filter((i) => fresh.has(keyOf(i))), rest = list.filter((i) => !fresh.has(keyOf(i)));
      if (first.length) body.append(h("div.ls-bell-sect", { text: "New" }), ...first.map(row));
      if (rest.length) body.append(...(first.length ? [h("div.ls-bell-sect", { text: "Earlier" })] : []), ...rest.map(row));
      box.append(body);
    };
    const markAll = () => {
      for (const n of bell.data?.notices || []) n.read = true;
      core.api("notices_read", { all: true }).catch(() => {});
      core.setPrefs({ bellAt: String(Date.now()) }).catch(() => {});
      paintBadges(); paint();
    };
    const note = () => { for (const i of items()) if (i.unread) fresh.add(keyOf(i)); };
    note();
    paint();
    pop = S.manage.popover(anchor, box);
    anchor.classList.add("open");
    const watch = setInterval(() => { if (!pop.isConnected || pop.classList.contains("out")) { clearInterval(watch); anchor.classList.remove("open"); } }, 150);
    // Opening it reads everything in it; what was new keeps its dot and the "New" heading while it's open.
    const readAll = () => {
      if (bell.data?.notices.some((n) => !n.read)) { for (const n of bell.data.notices) n.read = true; core.api("notices_read", { all: true }).catch(() => {}); }
      core.setPrefs({ bellAt: String(Date.now()) }).then(paintBadges, () => {});
      paintBadges();
    };
    readAll();
    loadBell().then(() => {
      if (!box.isConnected) return;
      note();
      readAll();
      paint();
    });
  }
  function bellButton(cls = "ls-icon") {
    const b = btn(`${cls}.ls-bell`, ic("bell", 18), (e) => openBell(e.currentTarget), "Notifications");
    b.removeAttribute("title");
    bell.buttons.add(b);
    if (!bell.data) loadBell(); else queueMicrotask(paintBadges);
    return b;
  }
  core.on("ev:notice", () => loadBell());
  core.on("ev:announce", () => { loadBell(); loadNews(); });
  core.on("signedout", () => { bell.data = null; bell.buttons.clear(); news = null; });
  core.on("prefs", () => paintBadges());

  // ---- S: the site notice banner ----
  let news = null, newsLoading = null;
  function loadNews() {
    newsLoading = core.api("announcements").then((d) => { news = d.list; core.emit("news"); }).catch(() => {}).finally(() => { newsLoading = null; });
    return newsLoading;
  }
  /** The newest notice this player hasn't dismissed, as a slim banner (null when none). */
  function newsBanner() {
    if (news === null) { if (!newsLoading) loadNews(); return null; }
    const seen = new Set(String(core.pref("seenNews") || "").split(","));
    const n = news.find((x) => !seen.has(String(x.id)));
    if (!n) return null;
    const dismiss = (e) => {
      e.currentTarget.closest(".ls-news")?.remove();
      core.setPrefs({ seenNews: [...seen, String(n.id)].filter(Boolean).slice(-40).join(",") }).catch(() => {});
    };
    return h("div.ls-news", { role: "status" }, ic("megaphone", 16), h("span.ls-grow", { text: n.text }),
      n.link ? h("a.ls-link", { href: n.link, text: "More", ...(n.link.startsWith("https") ? { target: "_blank", rel: "noopener noreferrer" } : {}) }) : null,
      btn("ls-x", ic("x", 16), dismiss, "Dismiss"));
  }

  S.extras = {
    parseImgs, grid, shareShot, inviteIn, inviteCard, directInviteCard, joinByCode, invitesTab, roomCard, roomState,
    report, isHidden, toggleHidden, hover, closeHover, lfgView, openRooms, refreshLfg: () => { lfg.at = 0; }, afterJoin, bellButton, unreadCount, loadBell, newsBanner,
  };
})();
