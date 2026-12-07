// Roulette page: draws the wheel and the cloth, sends bets. The spin itself is decided by the table room
// (rt/table-roulette.js) and arrives with the "spinning" state; the wheel animation lands on that number.
(() => {
  const Casino = globalThis.Casino;
  if (!Casino) return;
  const { h, fmt } = Casino;
  const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const colorOf = (n) => (n === 0 ? "green" : REDS.has(n) ? "red" : "black");
  const FILL = { red: "#c4262e", black: "#17181c", green: "#0f7a45" };
  const NS = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids); return e; };
  const PAY = { s: "Straight up pays 35 to 1", sp: "Split pays 17 to 1", st: "Street pays 11 to 1", c: "Corner pays 8 to 1", sl: "Six line pays 5 to 1", tr: "Trio pays 11 to 1", fr: "First four pays 8 to 1", col: "Column pays 2 to 1", doz: "Dozen pays 2 to 1" };

  /** The numbers a bet key covers (the same table the server pays from: server/casino/roulette.js). */
  function numsOf(key) {
    const [kind, rest] = key.split(":");
    if (rest && /^[\d-]+$/.test(rest) && kind !== "col" && kind !== "doz") return rest.split("-").map(Number);
    if (kind === "col") return Array.from({ length: 36 }, (_, i) => i + 1).filter((n) => (n - 1) % 3 === Number(rest) - 1);
    if (kind === "doz") return Array.from({ length: 12 }, (_, i) => 12 * (Number(rest) - 1) + i + 1);
    const all = Array.from({ length: 36 }, (_, i) => i + 1);
    return { red: all.filter((n) => REDS.has(n)), black: all.filter((n) => !REDS.has(n)), even: all.filter((n) => n % 2 === 0), odd: all.filter((n) => n % 2 === 1),
      low: all.slice(0, 18), high: all.slice(18) }[key] || [];
  }

  function buildWheel(order) {
    const step = 360 / order.length;
    const polar = (r, deg) => { const a = ((deg - 90) * Math.PI) / 180; return [200 + r * Math.cos(a), 200 + r * Math.sin(a)]; };
    const g = svg("g");
    g.append(svg("circle", { cx: 200, cy: 200, r: 194, fill: "#3a2314" }), svg("circle", { cx: 200, cy: 200, r: 182, fill: "#c9a24b" }), svg("circle", { cx: 200, cy: 200, r: 176, fill: "#2a1a10" }));
    order.forEach((n, i) => {
      const a0 = i * step, a1 = (i + 1) * step;
      const [x0, y0] = polar(172, a0), [x1, y1] = polar(172, a1), [x2, y2] = polar(122, a1), [x3, y3] = polar(122, a0);
      g.append(svg("path", { d: `M${x0},${y0} A172,172 0 0 1 ${x1},${y1} L${x2},${y2} A122,122 0 0 0 ${x3},${y3} Z`, fill: FILL[colorOf(n)] }));
      const [tx, ty] = polar(150, a0 + step / 2);
      g.append(svg("text", { x: tx, y: ty, "text-anchor": "middle", "dominant-baseline": "central", fill: "#fff", "font-size": 14, "font-weight": 800, transform: `rotate(${a0 + step / 2} ${tx} ${ty})` }, String(n)));
    });
    g.append(svg("circle", { cx: 200, cy: 200, r: 120, fill: "#c9a24b" }), svg("circle", { cx: 200, cy: 200, r: 112, fill: "#1b1410" }), svg("circle", { cx: 200, cy: 200, r: 70, fill: "#2b2118" }),
      svg("circle", { cx: 200, cy: 200, r: 22, fill: "#d8b25a" }));
    for (const a of [0, 90, 180, 270]) { const [x, y] = polar(60, a); g.append(svg("circle", { cx: x, cy: y, r: 7, fill: "#d8b25a" })); }
    return g;
  }

  Casino.boot({
    game: "roulette",
    title: "Roulette",
    joinText: "Join table",
    subtitle: (t) => `${t.name} · ${fmt(t.min)}${t.max == null ? " minimum per spot" : ` to ${fmt(t.max)} a spot`}`,
    describe: (t) => t.max == null ? `${fmt(t.min)} minimum per spot` : `Chips ${fmt(t.min)} to ${fmt(t.max)} on a spot · up to ${fmt(t.totalMax)} a round`,
    rules: "European roulette: 37 pockets with a single zero. Straight up pays 35 to 1, split 17, street 11, corner 8, six line 5, column and dozen 2, red, black, odd, even, low and high 1 to 1. Everyone at the table bets during the same window and the wheel spins once.",
    mount(main, api) {
      const t = api.table;
      const felt = h("div.cs-felt", { style: "display:grid;grid-template-columns:minmax(260px,34%) 1fr;align-items:center;gap:2%;padding:2% 2.5%" }), actions = h("div.cs-actions"), bar = h("div.cs-timer"), msg = h("div.cs-msg", { hidden: true });
      const left = h("div", { style: "display:grid;gap:10px;justify-items:center;align-content:center;min-width:0" });
      const wheelSvg = svg("svg", { viewBox: "0 0 400 400", style: "width:min(100%,38vh,330px);aspect-ratio:1;filter:drop-shadow(0 12px 18px #000a)" });
      const wheelG = svg("g"), ballG = svg("g"), ball = svg("circle", { cx: 200, cy: 24, r: 7, fill: "#f5f5f0" });
      let wheelBuilt = null;
      ballG.append(ball);
      const resultBadge = h("div", { style: "position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(.6);opacity:0;transition:all .35s;font-weight:900;font-size:clamp(28px,5vh,48px);width:1.9em;height:1.9em;display:grid;place-items:center;border-radius:calc(14px*var(--sq,1));color:#fff;text-shadow:0 2px 4px #0008;z-index:2" });
      const wheelWrap = h("div", { style: "position:relative;display:grid;place-items:center;width:100%" }, wheelSvg, resultBadge);
      const history = h("div", { style: "display:flex;gap:5px;flex-wrap:wrap;justify-content:center;min-height:28px" });
      const players = h("div.cs-sub", { style: "color:#fffb;text-align:center;font-size:12.5px;line-height:1.5" });
      left.append(wheelWrap, history, players);
      wheelSvg.append(wheelG, ballG);

      // ---- the cloth ----
      const U = "var(--u)";
      const cloth = h("div", { style: "position:relative;--u:clamp(30px,min(4.3vw,7vh),62px);width:calc(var(--u)*14);height:calc(var(--u)*5);justify-self:center;margin:auto" });
      const spots = new Map(); // key -> { el, cx, cy }
      const at = (r, c) => 3 * r + c + 1;
      const rect = (x, y, w, hh, cls, text, key, extra = "") => {
        const e = h("div.rl-spot" + (cls ? "." + cls : ""), { "data-key": key || null, style: `left:calc(${U}*${x});top:calc(${U}*${y});width:calc(${U}*${w});height:calc(${U}*${hh});${extra}` }, text != null ? h("span", { text: String(text) }) : null);
        if (key) { spots.set(key, { el: e, cx: x + w / 2, cy: y + hh / 2 }); e.title = PAY[key.split(":")[0]] || "Even money pays 1 to 1"; }
        cloth.append(e);
        return e;
      };
      rect(0, 0, 1, 3, "green", 0, "s:0");
      for (let r = 0; r < 12; r++) for (let g = 0; g < 3; g++) { const n = at(r, 2 - g); rect(1 + r, g, 1, 1, colorOf(n), n, `s:${n}`); }
      for (let g = 0; g < 3; g++) rect(13, g, 1, 1, "out", "2:1", `col:${3 - g}`);
      for (let k = 0; k < 3; k++) rect(1 + k * 4, 3, 4, 1, "out", ["1st 12", "2nd 12", "3rd 12"][k], `doz:${k + 1}`);
      [["1-18", "low"], ["Even", "even"], ["", "red"], ["", "black"], ["Odd", "odd"], ["19-36", "high"]].forEach(([label, key], k) => {
        const e = rect(1 + k * 2, 4, 2, 1, "out" + (key === "red" ? " dia red" : key === "black" ? " dia black" : ""), label, key);
        if (label === "") e.firstChild?.remove(), e.append(h("i.rl-dia"));
      });
      // zones on the borders: splits, corners, streets, six lines, zero's neighbours
      const zone = (key, x, y) => { const e = h("div.rl-zone", { "data-key": key, title: PAY[key.split(":")[0]], style: `left:calc(${U}*${x});top:calc(${U}*${y})` }); spots.set(key, { el: e, cx: x, cy: y, zone: true }); cloth.append(e); };
      const num = (r, g) => at(r, 2 - g);
      const sorted = (...ns) => ns.sort((a, b) => a - b);
      for (let r = 0; r < 12; r++) for (let g = 0; g < 3; g++) {
        if (r < 11) zone(`sp:${num(r, g)}-${num(r + 1, g)}`, 2 + r, g + 0.5);
        if (g < 2) zone(`sp:${sorted(num(r, g), num(r, g + 1)).join("-")}`, 1 + r + 0.5, g + 1);
        if (r < 11 && g < 2) zone(`c:${sorted(num(r, g), num(r + 1, g), num(r, g + 1), num(r + 1, g + 1)).join("-")}`, 2 + r, g + 1);
      }
      for (let r = 0; r < 12; r++) zone(`st:${at(r, 0)}-${at(r, 1)}-${at(r, 2)}`, 1 + r + 0.5, 3);
      for (let r = 0; r < 11; r++) zone(`sl:${Array.from({ length: 6 }, (_, i) => at(r, 0) + i).join("-")}`, 2 + r, 3);
      zone("sp:0-3", 1, 0.5); zone("sp:0-2", 1, 1.5); zone("sp:0-1", 1, 2.5); zone("tr:0-2-3", 1, 1); zone("tr:0-1-2", 1, 2); zone("fr:0-1-2-3", 1, 3);
      const rack = Casino.rack(Casino.denoms.filter((v) => v >= t.min && (t.max == null || v <= t.max) && v % t.step === 0).reverse().slice(-5));
      const custom = t.max == null ? h("input.cs-btn", {
        ...(t.unlimited ? { type: "text", inputmode: "numeric", pattern: "[0-9]+" } : { type: "number", min: t.min, step: t.step }),
        placeholder: "Custom chips", "aria-label": "Custom chips per spot",
      }) : null;
      const markers = h("div", { style: "position:absolute;inset:0;pointer-events:none;z-index:3" });
      cloth.append(markers);
      cloth.addEventListener("click", (e) => {
        const el = e.target.closest("[data-key]");
        if (!el) return;
        if (custom?.value && !custom.reportValidity()) return;
        api.send({ t: "bet", key: el.dataset.key, stake: custom?.value ? (t.unlimited ? custom.value : custom.valueAsNumber) : rack.sel });
      });
      cloth.addEventListener("pointerover", (e) => {
        const el = e.target.closest("[data-key]");
        for (const s of cloth.querySelectorAll(".hl")) s.classList.remove("hl");
        if (!el) return;
        for (const n of numsOf(el.dataset.key)) spots.get(`s:${n}`)?.el.classList.add("hl");
      });
      cloth.addEventListener("pointerleave", () => { for (const s of cloth.querySelectorAll(".hl")) s.classList.remove("hl"); });
      felt.append(left, cloth, bar, msg);
      main.append(felt, actions);

      const countdown = Casino.countdown(bar);
      let spunRound = -1, anim = 0, last = null, shownResult = -1;
      const say = (text) => { msg.hidden = !text; msg.textContent = text || ""; };

      function spinTo(order, number, ms, from = 0) {
        cancelAnimationFrame(anim);
        const step = 360 / order.length;
        const idx = order.indexOf(number);
        const end = -(idx + 0.5) * step - 360 * 4;
        const start = spinTo.angle || 0;
        const t0 = performance.now() - from;
        const loop = (now) => {
          const p = Math.min(1, (now - t0) / ms);
          const e = 1 - (1 - p) ** 3, eb = 1 - (1 - p) ** 4;
          const wa = start + (end - start) * e;
          wheelG.setAttribute("transform", `rotate(${wa} 200 200)`);
          const ba = 360 * 7 * (1 - eb);
          ballG.setAttribute("transform", `rotate(${ba} 200 200)`);
          ball.setAttribute("cy", String(200 - (p < 0.72 ? 176 : p < 0.93 ? 176 - 33 * ((p - 0.72) / 0.21) ** 1.4 : 143)));
          if (p < 1) anim = requestAnimationFrame(loop);
          else spinTo.angle = end % 360;
        };
        anim = requestAnimationFrame(loop);
      }
      spinTo.angle = 0;

      function placeMarkers(v) {
        markers.replaceChildren();
        for (const [key, stake] of Object.entries(v.bets || {})) {
          const s = spots.get(key);
          if (!s) continue;
          markers.append(h("div", { style: `position:absolute;left:calc(${U}*${s.cx});top:calc(${U}*${s.cy});transform:translate(-50%,-50%);display:grid;justify-items:center` },
            Casino.chip(Casino.denoms.find((d) => d <= stake) || 10, { sm: true }), Casino.amountLabel(stake, "margin-top:-8px;font-size:11px;padding:1px 6px")));
        }
      }

      function render(v) {
        last = v;
        if (!wheelBuilt) { wheelG.replaceChildren(buildWheel(v.wheel)); wheelBuilt = v.wheel; }
        for (const el of cloth.querySelectorAll(".win")) el.classList.remove("win");
        history.replaceChildren(...v.history.map((x) => h("span", { style: `min-width:28px;padding:3px 0;text-align:center;border-radius:calc(7px*var(--sq,1));background:${FILL[x.color]};color:#fff;font-weight:800;font-size:13px`, text: x.n })));
        players.textContent = v.players.length ? "At the table: " + v.players.map((p) => `${p.name}${p.staked ? ` (${fmt(p.staked)})` : ""}`).join(", ") : "";
        countdown(v);
        placeMarkers(v);
        if (v.phase === "spinning" && v.result != null && spunRound !== v.round) {
          spunRound = v.round;
          resultBadge.style.opacity = "0"; resultBadge.style.transform = "translate(-50%,-50%) scale(.6)";
          const remain = Math.max(500, v.deadline - (Date.now() + Casino.skew));
          spinTo(v.wheel, v.result, remain, 0);
        }
        if (v.phase === "result" && v.result != null) {
          if (spunRound !== v.round) { spunRound = v.round; spinTo(v.wheel, v.result, 400); } // (joined late: land the wheel)
          resultBadge.textContent = v.result; resultBadge.style.background = FILL[colorOf(v.result)];
          resultBadge.style.opacity = "1"; resultBadge.style.transform = "translate(-50%,-50%) scale(1)";
          spots.get(`s:${v.result}`)?.el.classList.add("win");
          for (const [key] of Object.entries(v.bets || {})) { if (numsOf(key).includes(v.result)) spots.get(key)?.el.classList.add("win"); }
        } else if (v.phase === "betting") { resultBadge.style.opacity = "0"; ball.setAttribute("cy", "24"); }
        // actions
        const wallet = t.unlimited ? Infinity : Casino.wallet()?.chips ?? 0;
        const open = v.phase === "betting";
        rack.disable((val) => !open || val > wallet);
        if (custom) custom.disabled = !open;
        if (!rack.values.includes(rack.sel) || rack.sel > wallet) rack.sel = rack.values.filter((x) => x <= wallet).pop() || rack.values[0];
        rack.sync?.();
        const allIn = custom && !t.unlimited && h("button.cs-btn", { type: "button", text: "All in", disabled: !open || wallet < t.min, onclick: () => {
          custom.value = wallet;
          say("Choose a spot to place your all-in bet.");
        } });
        const hasBet = v.total > 0;
        actions.replaceChildren(rack.el, ...(custom ? [custom] : []), ...(allIn ? [allIn] : []), h("span.cs-pill", null, "Your bets ", h("b", { text: fmt(v.total) })),
          h("button.cs-btn", { type: "button", text: "Undo", disabled: !open || !hasBet, onclick: () => api.send({ t: "undo" }) }),
          h("button.cs-btn", { type: "button", text: "Clear", disabled: !open || !hasBet, onclick: () => api.send({ t: "clear" }) }),
          h("button.cs-btn", { type: "button", text: "Rebet", disabled: !open || !v.hasLast, onclick: () => api.send({ t: "rebet" }) }),
          h("button.cs-btn", { type: "button", text: "Double", disabled: !open || !hasBet, onclick: () => api.send({ t: "double" }) }));
        if (v.phase === "betting") say(hasBet ? "Bets are open. Click the cloth to add more." : "Place your bets");
        else if (v.phase === "spinning") say("No more bets");
        else {
          const me = v.outcomes?.find((o) => o.mine);
          const net = me ? (t.unlimited ? BigInt(me.net) : me.net) : 0;
          say(`${v.result} ${colorOf(v.result)}${me ? (net > 0 ? ` · you won ${fmt(net)}` : net < 0 ? ` · you lost ${fmt(-net)}` : " · you broke even") : ""}`);
          if (me && shownResult !== v.round) { shownResult = v.round; if (net) Casino.toast(net > 0 ? `+${fmt(net)} chips` : `${fmt(net)} chips`, net > 0 ? "" : "bad"); }
        }
      }
      return { render, status: (text) => say(text), seated: () => false, destroy() { cancelAnimationFrame(anim); } };
    },
  });
})();
