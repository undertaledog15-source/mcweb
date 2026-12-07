// Texas Hold'em page: draws what the table room sends (rt/table-holdem.js). Other players' hole cards
// are never in what this page receives until a showdown.
(() => {
  const Casino = globalThis.Casino;
  if (!Casino) return;
  const { h, fmt } = Casino;

  Casino.boot({
    game: "holdem",
    title: "Texas Hold'em",
    joinText: "Join table",
    subtitle: (t) => `${t.name} · blinds ${fmt(t.sb)}/${fmt(t.bb)}`,
    describe: (t) => `Blinds ${fmt(t.sb)} / ${fmt(t.bb)} · buy-in ${fmt(t.minBuy)}${t.maxBuy == null ? " minimum" : ` to ${fmt(t.maxBuy)}`}`,
    rules: "No-limit Texas Hold'em, up to nine players. Your buy-in comes out of your chips and goes back when you stand up. Side pots, showdown reveals and split pots are handled for you. Out of time means check or fold.",
    confirmLeave: (go) => Casino.modal("Leave the table?", h("p", { text: "Your chips on the table go back to your balance. If you're in a hand, you fold it." }), [["Stay", ""], ["Leave", "bad", () => { go(); return true; }]]),
    mount(main, api) {
      const t = api.table;
      const felt = h("div.cs-felt"), actions = h("div.cs-actions"), bar = h("div.cs-timer"), msg = h("div.cs-msg", { hidden: true });
      const boardBox = h("div.cs-hand.cs-board", { style: "min-height:0" });
      const potEl = h("div", { style: "display:grid;justify-items:center;gap:4px;min-height:60px" });
      const info = h("div.cs-sub", { style: "color:#fffa;font-weight:700" });
      const center = h("div", { style: "position:absolute;left:50%;top:44%;transform:translate(-50%,-50%);display:grid;justify-items:center;gap:10px" }, info, boardBox, potEl);
      const seatLayer = h("div", { style: "position:absolute;inset:0" });
      // Top left: what your hand is worth right now, and the rankings for anyone who doesn't know them by heart.
      const handEl = h("div", { hidden: true, style: "display:grid;gap:2px;padding:8px 12px;border-radius:calc(12px*var(--sq,1));background:#000a;max-width:230px" });
      const RANKS = [
        ["Royal flush", "A K Q J 10, all the same suit", "The best hand there is"],
        ["Straight flush", "Five in a row, all the same suit", "Almost unbeatable"],
        ["Four of a kind", "Four cards of one rank", "Very strong"],
        ["Full house", "Three of one rank and two of another", "Very strong"],
        ["Flush", "Five cards of the same suit", "Strong"],
        ["Straight", "Five in a row, any suits (A can be high or low)", "Strong"],
        ["Three of a kind", "Three cards of one rank", "Good"],
        ["Two pair", "Two different pairs", "Good"],
        ["Pair", "Two cards of one rank", "Fair. Higher pairs are better"],
        ["High card", "None of the above: your highest card plays", "Weak"],
      ];
      const showRankings = () => Casino.modal("Hand rankings", h("div", { style: "display:grid;gap:12px;max-width:min(520px,86vw);max-height:68vh;overflow:auto" },
        h("p", { style: "margin:0", text: "You make the best five-card hand from your two cards and the five shared cards. Best to worst:" }),
        h("div", { style: "display:grid;gap:6px" }, ...RANKS.map(([n, d, g], i) => h("div", { style: "display:grid;grid-template-columns:22px 1fr;gap:8px;align-items:baseline" },
          h("b", { text: String(i + 1) }), h("div", null, h("b", { text: n }), h("div.cs-sub", { text: d + ". " + g + "." }))))),
        h("p", { style: "margin:0", text: "How a hand goes: everyone posts a blind, gets two private cards and bets. Then come the flop (3 cards), turn (1) and river (1), with a round of betting after each. The best hand left at the end wins the pot. If everyone else folds, you win without showing your cards. Equal hands split the pot. A player who is all in can only win the part of the pot they covered; the rest is a side pot." }),
        h("p", { style: "margin:0", text: "Check: pass without betting. Call: match the bet. Raise: bet more. Fold: give up your hand." })), [["Close", "pri"]]);
      const rankBtn = h("button.cs-btn", { type: "button", text: "Hand rankings", style: "padding:7px 12px;min-width:0;font-size:13px", onclick: showRankings });
      const corner = h("div", { style: "position:absolute;left:2.5%;top:3%;display:grid;gap:8px;justify-items:start;z-index:2" }, handEl, rankBtn);
      felt.append(h("div.cs-label", { style: "top:30%", text: "Texas Hold'em" }), seatLayer, center, corner, bar, msg);
      main.append(felt, actions);
      const hole = new Map();
      const holeBox = (i, big) => { let b = hole.get(i); if (!b) { b = h("div.cs-hand"); hole.set(i, b); } b.style.setProperty("--cw", big ? "62px" : "46px"); return b; };
      const countdown = Casino.countdown(bar);
      let raiseTo = 0, last = null, lastHand = -1, msgTimer = null, floated = -1;
      const say = (text) => { msg.hidden = !text; msg.textContent = text || ""; };

      function unlimitedAmount(title, min, action, send) {
        const input = h("input.cs-btn", { type: "text", inputmode: "numeric", pattern: "[0-9]+", required: true, value: min, "aria-label": "Chips" });
        Casino.modal(title, h("label", null, "Chips ", input), [["Cancel", ""], [action, "pri", () => {
          if (!input.reportValidity()) return false;
          if (BigInt(input.value) < BigInt(min)) { Casino.toast(`Enter at least ${fmt(min)} chips.`, "bad"); return false; }
          send(input.value);
          return true;
        }]]);
      }
      function openBuyIn(seat) {
        if (t.unlimited) return unlimitedAmount("Buy in at Unlimited", t.minBuy, "Sit down", (buyin) => api.send({ t: "sit", seat, buyin }));
        const wallet = Casino.wallet()?.chips ?? 0;
        const max = Math.min(t.maxBuy ?? wallet, wallet);
        if (max < t.minBuy) { Casino.toast(`You need ${fmt(t.minBuy)} chips to sit here. You have ${fmt(wallet)}.`, "bad"); return; }
        const val = h("b", { style: "font-size:22px", text: fmt(Math.min(max, t.minBuy * 2 > max ? max : t.minBuy * 2)) });
        const slider = h("input", { type: "range", min: t.minBuy, max, step: t.maxBuy == null ? 1 : Math.max(1, t.bb), value: Math.min(max, t.minBuy * 2), style: "width:100%" });
        slider.oninput = () => { val.textContent = fmt(slider.value); };
        Casino.modal(`Buy in at ${t.name}`, h("div", { style: "display:grid;gap:8px" }, h("div", { text: `Blinds ${fmt(t.sb)} / ${fmt(t.bb)}. ${t.maxBuy == null ? `Minimum buy-in ${fmt(t.minBuy)}.` : `Between ${fmt(t.minBuy)} and ${fmt(t.maxBuy)}.`}` }), val, slider),
          [["Cancel", ""], ["Sit down", "pri", () => { api.send({ t: "sit", seat, buyin: Number(slider.value) }); return true; }]]);
      }
      function openTopUp(v, mine) {
        if (t.unlimited) return unlimitedAmount("Add chips", 1, "Add", (amount) => api.send({ t: "topup", amount }));
        const wallet = Casino.wallet()?.chips ?? 0;
        const max = Math.min(t.maxBuy == null ? wallet : t.maxBuy - mine.stack, wallet);
        if (max <= 0) { Casino.toast((t.maxBuy != null && mine.stack >= t.maxBuy) ? "Your stack is already the most this table allows." : "You have no more chips to add.", "bad"); return; }
        const val = h("b", { style: "font-size:22px", text: fmt(max) });
        const slider = h("input", { type: "range", min: Math.min(t.bb, max), max, step: t.maxBuy == null ? 1 : Math.max(1, t.bb), value: max, style: "width:100%" });
        slider.oninput = () => { val.textContent = fmt(slider.value); };
        Casino.modal("Add chips", h("div", { style: "display:grid;gap:8px" }, val, slider), [["Cancel", ""], ["Add", "pri", () => { api.send({ t: "topup", amount: Number(slider.value) }); return true; }]]);
      }

      function pos(i, me) {
        const vis = (i - Math.max(me, 0) + 9) % 9;
        const a = (vis / 9) * Math.PI * 2;
        return { x: 50 + 43 * Math.sin(a) * -1, y: 49 + 40 * Math.cos(a) };
      }

      function seatEl(v, s, i, me) {
        const p = pos(i, me);
        const root = h("div.cs-seat" + (s?.mine ? ".me" : "") + (v.toAct === i ? ".turn" : "") + (s?.away ? ".away" : "") + (s && (s.folded && s.inHand) ? ".folded" : ""), { style: `left:${p.x}%;top:${p.y}%${s && s.folded && s.inHand ? ";opacity:.5" : ""}` });
        if (!s) { if (me < 0) root.append(h("button.sit", { type: "button", text: "Sit", onclick: () => openBuyIn(i) })); return root; }
        const showCards = s.cards.length ? holeBox(i, s.mine) : null;
        if (showCards) Casino.syncCards(showCards, s.cards);
        else hole.delete(i);
        const won = v.result?.rows.find((r) => r.seat === i);
        root.append(...[showCards ? h("div", { style: "min-height:0" }, showCards) : null,
          h("div.cs-name" + (won && won.won > 0 ? "" : ""), { style: won && won.won > 0 && v.phase === "showdown" ? "background:var(--t-podium,#f0b847);color:#2a1a00" : "" }, s.name + (s.away ? " (away)" : "") + (s.out && !s.away ? " (sitting out)" : "")),
          h("span.cs-pill", null, Casino.chip(100, { sm: true }), fmt(s.stack))].filter(Boolean));
        if (v.button === i) root.append(h("span", { style: "position:absolute;left:-14px;top:30px;width:26px;height:26px;border-radius:50%;corner-shape:round;background:#fff;color:#111;font-weight:900;display:grid;place-items:center;box-shadow:0 2px 6px #000a", text: "D" }));
        const tag = s.allIn && s.inHand && !s.folded ? "All in" : s.label;
        if (tag && v.phase !== "showdown") root.append(h("span.cs-badge", { text: tag }));
        if (v.phase === "showdown" && won) {
          root.append(h("span.cs-badge" + (won.won > 0 ? ".win" : ""), { text: won.won > 0 ? `${s.handName ? s.handName + ": " : ""}+${fmt(won.won)}` : (s.handName || "") }));
        }
        if (s.bet) {
          const toward = { x: 50 - p.x, y: 46 - p.y };
          const len = Math.hypot(toward.x, toward.y) || 1;
          root.append(h("div", { style: `position:absolute;left:50%;top:50%;transform:translate(calc(-50% + ${toward.x / len * 110}px),calc(-50% + ${toward.y / len * 70}px));z-index:2` }, Casino.stack(s.bet)));
        }
        return root;
      }

      function render(v) {
        if (t.unlimited) {
          v.pot = BigInt(v.pot);
          v.currentBet = BigInt(v.currentBet);
          for (const seat of v.seats) {
            if (!seat) continue;
            seat.stack = BigInt(seat.stack);
            seat.bet = BigInt(seat.bet);
          }
          for (const row of v.result?.rows || []) {
            row.net = BigInt(row.net);
            row.won = BigInt(row.won);
          }
          if (v.legal) {
            v.legal.call = BigInt(v.legal.call);
            if (v.legal.raise) {
              v.legal.raise.min = BigInt(v.legal.raise.min);
              v.legal.raise.max = BigInt(v.legal.raise.max);
            }
          }
        }
        const me = v.me.seat;
        const mine = me >= 0 ? v.seats[me] : null;
        seatLayer.replaceChildren(...v.seats.map((s, i) => seatEl(v, s, i, me)));
        for (const k of [...hole.keys()]) if (!v.seats[k] || !v.seats[k].cards.length) hole.delete(k);
        Casino.syncCards(boardBox, v.board);
        potEl.replaceChildren(v.pot ? Casino.stack(v.pot) : h("span.cs-sub", { style: "color:#fff8", text: v.phase === "waiting" ? "Waiting for players" : "" }));
        info.textContent = v.phase === "waiting" ? "" : v.phase === "showdown" ? (v.result?.showdown ? "Showdown" : "Everyone folded") : v.phase[0].toUpperCase() + v.phase.slice(1);
        countdown(v);
        last = v;
        const mi = v.mine;
        handEl.hidden = !mi;
        if (mi) {
          const col = ["#ff9b8f", "#ffd27a", "#b7e68a", "#7fe0a8", "#7fe0e8"][mi.tier];
          handEl.replaceChildren(h("span.cs-sub", { style: "color:#fffa", text: v.board.length ? "Your hand" : "Your cards" }), h("b", { style: "font-size:16px", text: mi.name }), h("span", { style: "font-weight:800;font-size:12px;color:" + col, text: mi.label }));
        }
        actions.replaceChildren();
        const wallet = t.unlimited ? Infinity : Casino.wallet()?.chips ?? 0;
        if (me < 0) { actions.append(h("span.cs-sub", { text: "Pick a seat to join this table. You can watch from here." })); say(""); return; }
        const l = v.legal;
        if (l && v.toAct === me) {
          const toCall = l.call;
          const potNow = v.pot;
          if (v.hand !== lastHand || !raiseTo || (l.raise && (raiseTo < l.raise.min || raiseTo > l.raise.max))) { lastHand = v.hand; raiseTo = l.raise ? l.raise.min : 0; }
          actions.append(h("button.cs-btn.bad", { type: "button", text: "Fold", onclick: () => api.send({ t: "fold" }) }),
            l.check ? h("button.cs-btn.acc", { type: "button", text: "Check", onclick: () => api.send({ t: "check" }) })
              : h("button.cs-btn.acc", { type: "button", text: toCall >= mine.stack ? `All in ${fmt(mine.stack)}` : `Call ${fmt(toCall)}`, onclick: () => api.send({ t: "call" }) }));
          if (l.raise && t.unlimited) {
            const { min, max } = l.raise;
            const send = (amount) => api.send({ t: "raise", amount: String(amount) });
            const label = v.currentBet ? "Raise to" : "Bet";
            const quick = (text, amount) => h("button.cs-btn", { type: "button", text, onclick: () => send(amount < min ? min : amount > max ? max : amount) });
            actions.append(quick("Min", min), quick("½ pot", v.currentBet + potNow / 2n),
              quick("Pot", v.currentBet + potNow), quick("All in", max),
              h("button.cs-btn.pri", { type: "button", text: label, onclick: () =>
                unlimitedAmount(label, min, label, (amount) => {
                  if (BigInt(amount) <= max) send(amount);
                  else Casino.toast("That amount exceeds your stack.", "bad");
                }) }));
          } else if (l.raise) {
            const amount = h("input", { type: "number", min: l.raise.min, max: l.raise.max, value: raiseTo, style: "width:110px;padding:10px;border-radius:var(--r-s);border:0;background:var(--t-surface-2,#1a232f);color:inherit;font:inherit;font-weight:800" });
            const slider = h("input", { type: "range", min: l.raise.min, max: l.raise.max, value: raiseTo, step: 1, style: "width:min(220px,30vw)" });
            const set = (n) => { raiseTo = Math.max(l.raise.min, Math.min(l.raise.max, Math.round(n))); amount.value = raiseTo; slider.value = raiseTo; go.textContent = raiseTo >= l.raise.max ? `All in ${fmt(raiseTo)}` : `${v.currentBet ? "Raise to" : "Bet"} ${fmt(raiseTo)}`; };
            const go = h("button.cs-btn.pri", { type: "button", onclick: () => api.send({ t: "raise", amount: raiseTo }) });
            slider.oninput = () => set(slider.value); amount.onchange = () => set(amount.value);
            const quick = (label, n) => h("button.cs-btn", { type: "button", text: label, style: "min-width:0;padding:9px 12px", onclick: () => set(n) });
            actions.append(quick("Min", l.raise.min), quick("½ pot", v.currentBet + potNow / 2), quick("Pot", v.currentBet + potNow), quick("All in", l.raise.max), slider, amount, go);
            set(raiseTo);
          }
          say(`Your turn · blinds ${fmt(v.table.sb)}/${fmt(v.table.bb)}`);
        } else {
          const inHand = mine.inHand && !mine.folded;
          if (v.phase === "showdown") {
            const r = v.result?.rows.find((x) => x.seat === me);
            say(r ? (r.net > 0 ? `You won ${fmt(r.won)}` : r.won > 0 ? `You got back ${fmt(r.won)}` : r.showdown || r.net < 0 ? `You lost ${fmt(-r.net)}` : "") : "");
          } else say(v.toAct != null && v.seats[v.toAct] ? `${v.seats[v.toAct].name} is thinking…` : v.phase === "waiting" ? "Waiting for another player" : (mine.out ? "You're sitting out" : ""));
          const between = v.phase === "waiting" || v.phase === "showdown" || !inHand;
          actions.append(
            h("button.cs-btn", { type: "button", text: mine.out ? "Sit in" : "Sit out", onclick: () => api.send({ t: mine.out ? "sitin" : "sitout" }) }),
            h("button.cs-btn", { type: "button", text: "Add chips", disabled: !between || (t.maxBuy != null && mine.stack >= t.maxBuy), onclick: () => openTopUp(v, mine) }),
            h("button.cs-btn", { type: "button", text: "Stand up", onclick: () => Casino.modal("Stand up?", h("p", { text: `You take ${fmt(mine.stack)} chips back to your balance.${inHand ? " Your hand is folded." : ""}` }), [["Stay", ""], ["Stand up", "bad", () => { api.send({ t: "leave" }); return true; }]]) }));
        }
        if (v.phase === "showdown" && v.result && floated !== v.hand) {
          floated = v.hand;
          const pots = v.result.pots;
          if (pots.length > 1) Casino.toast(`${pots.length} pots: the main pot and ${pots.length - 1} side pot${pots.length > 2 ? "s" : ""}.`);
        }
      }

      return { render, status: (text) => say(text), seated: () => !!last && last.me.seat >= 0, destroy() { clearTimeout(msgTimer); } };
    },
  });
})();
