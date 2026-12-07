// Blackjack page: draws what the table room sends (rt/table-blackjack.js). The deal, the shoe and the
// dealer's hole card all stay on the server; this only shows the view this seat may see.
(() => {
  const Casino = globalThis.Casino;
  if (!Casino) return;
  const { h, fmt } = Casino;
  const OUTCOME = { win: ["Win", "win"], blackjack: ["Blackjack", "win"], push: ["Push", "push"], lose: ["Lose", "lose"], bust: ["Bust", "lose"] };

  Casino.boot({
    game: "blackjack",
    title: "Blackjack",
    joinText: "Sit down",
    subtitle: (t) => `${t.name} · bets ${fmt(t.min)}${t.max == null ? " minimum" : ` to ${fmt(t.max)}`}`,
    describe: (t) => `Bets ${fmt(t.min)}${t.max == null ? " minimum" : ` to ${fmt(t.max)}`}`,
    rules: "Six decks. Blackjack pays 3 to 2. The dealer stands on every 17. Double on any two cards, split pairs up to four hands, insurance pays 2 to 1. Leave mid-round and your hand is played out for you.",
    mount(main, api) {
      const t = api.table;
      const felt = h("div.cs-felt"), actions = h("div.cs-actions"), bar = h("div.cs-timer"), msg = h("div.cs-msg", { hidden: true });
      const label = h("div.cs-label", null, "Blackjack pays 3 to 2", h("br"), h("span", { style: "font-size:.55em;letter-spacing:3px", text: "Dealer stands on all 17" }));
      const dealerBox = h("div.cs-hand"), dealerTotal = h("span.cs-total", { hidden: true });
      const shoe = h("div", { style: "position:absolute;right:5%;top:6%;width:64px;height:84px;border-radius:calc(8px*var(--sq,1));background:linear-gradient(135deg,#7d1c26,#3d0c12);box-shadow:0 6px 14px #000a;display:grid;place-items:end center;color:#fff9;font-weight:800;font-size:12px;padding-bottom:5px" });
      const dealer = h("div.cs-seat", { style: "left:50%;top:21%" }, h("div.cs-name", { text: "Dealer" }), dealerBox, dealerTotal);
      const seatsRow = h("div", { style: "position:absolute;left:3%;right:3%;bottom:2%;display:flex;justify-content:space-around;align-items:flex-end;gap:6px" });
      felt.append(label, shoe, dealer, seatsRow, bar, msg);
      main.append(felt, actions);
      const boxes = new Map();
      const box = (k) => { let b = boxes.get(k); if (!b) { b = h("div.cs-hand"); boxes.set(k, b); } return b; };
      const countdown = Casino.countdown(bar);
      let curBet = t.unlimited ? 0n : 0;
      const rack = Casino.rack(Casino.denoms.filter((v) => v >= t.min && (t.max == null || v <= t.max) && v % t.step === 0).reverse().slice(-5), (v) => api.send({ t: "bet", amount: t.unlimited ? String(curBet + BigInt(v)) : curBet + v }));
      const custom = t.max == null ? h("input.cs-btn", {
        ...(t.unlimited ? { type: "text", inputmode: "numeric", pattern: "[0-9]+" } : { type: "number", min: t.min, step: t.step }),
        placeholder: "Custom bet", "aria-label": "Custom total bet",
      }) : null;
      let lastRound = -1, lastPhase = "", msgTimer = null;

      const say = (text, ms = 0) => { msg.hidden = !text; msg.textContent = text || ""; clearTimeout(msgTimer); if (ms) msgTimer = setTimeout(() => { msg.hidden = true; }, ms); };
      const total = (hand) => (hand.natural ? "Blackjack" : hand.total > 21 ? `Bust ${hand.total}` : `${hand.soft && hand.total < 21 ? "Soft " : ""}${hand.total}`);

      function seatEl(v, s, i, me, slot) {
        const root = h("div.cs-seat.bj" + (s?.mine ? ".me" : "") + (s?.away ? ".away" : "") + (v.turn?.seat === i ? ".turn" : ""), { style: `margin-bottom:${[10, 30, 40, 30, 10][slot] * 1.2}px` });
        if (!s) {
          if (me < 0) root.append(h("button.sit", { type: "button", text: "Sit here", onclick: () => api.send({ t: "sit", seat: i }) }));
          else root.append(h("div.cs-sub", { text: " " }));
          return root;
        }
        const res = v.results?.find((r) => r.seat === i);
        if (s.hands.length) {
          const row = h("div", { style: "display:flex;gap:14px;align-items:flex-end" });
          s.hands.forEach((hand, j) => {
            const b = box(`${i}:${j}`);
            Casino.syncCards(b, hand.cards);
            const active = v.turn && v.turn.seat === i && v.turn.hand === j && v.phase === "player";
            b.style.setProperty("--cw", s.hands.length > 1 ? "56px" : "66px");
            b.style.outline = "none";
            const out = res && OUTCOME[res.hands[j]];
            row.append(h("div", { style: "display:grid;justify-items:center;gap:4px;padding:6px;border-radius:calc(10px*var(--sq,1));" + (active ? "background:#ffffff1f" : "") }, b,
              h("span.cs-total" + (hand.total > 21 ? ".bust" : hand.natural ? ".bj" : ""), { text: total(hand) }),
              out ? h("span.cs-badge." + out[1], { text: out[0] }) : null,
              hand.bet && s.hands.length > 1 ? h("span.cs-sub", { text: fmt(hand.bet) }) : null));
          });
          root.append(row);
        }
        if (s.bet) root.append(Casino.stack(s.hands.length ? s.hands.reduce((n, x) => n + x.bet, t.unlimited ? 0n : 0) : s.bet));
        if (s.insurance) root.append(h("span.cs-badge", { text: `Insurance ${fmt(s.insurance)}` }));
        if (res?.net) root.append(h("span.cs-float " + (res.net > 0 ? "pos" : "neg"), { text: (res.net > 0 ? "+" : "") + fmt(res.net) }));
        root.append(h("div.cs-name", { text: s.name + (s.away ? " (away)" : "") }));
        return root;
      }

      function render(v) {
        if (t.unlimited) {
          v.me.lastBet = BigInt(v.me.lastBet);
          for (const s of v.seats) {
            if (!s) continue;
            s.bet = BigInt(s.bet);
            s.insurance = BigInt(s.insurance);
            for (const hand of s.hands) hand.bet = BigInt(hand.bet);
          }
          for (const result of v.results || []) result.net = BigInt(result.net);
        }
        const me = v.me.seat;
        const mine = me >= 0 ? v.seats[me] : null;
        const newRound = v.round !== lastRound && v.phase !== "betting";
        // dealer
        Casino.syncCards(dealerBox, v.dealer.cards);
        dealerTotal.hidden = !v.dealer.cards.length;
        const d = v.dealer;
        dealerTotal.textContent = d.cards.length ? (d.cards.includes(null) ? `${d.total}` : d.total > 21 ? `Bust ${d.total}` : (d.cards.length === 2 && d.total === 21 ? "Blackjack" : `${d.soft && d.total < 21 ? "Soft " : ""}${d.total}`)) : "";
        dealerTotal.className = "cs-total" + (d.total > 21 ? " bust" : "");
        shoe.textContent = `${v.shoe}`;
        label.style.opacity = v.dealer.cards.length ? ".35" : "1";
        // seats
        // Your own seat sits in the middle slot, so you always play from the center.
        const n = v.seats.length, shift = me >= 0 ? me - 2 : 0;
        const frag = Array.from({ length: n }, (_, slot) => { const i = (slot + shift + n) % n; return seatEl(v, v.seats[i], i, me, slot); });
        seatsRow.replaceChildren(...frag);
        for (const k of [...boxes.keys()]) { const [si, hi] = k.split(":").map(Number); if (!v.seats[si] || !v.seats[si].hands[hi]) boxes.delete(k); }
        countdown(v);
        if (v.phase === "betting" && lastPhase !== "betting") say("");
        lastPhase = v.phase; lastRound = v.round;
        if (v.reshuffled && v.phase === "player" && newRound) Casino.toast("The shoe was shuffled.");

        // actions
        actions.replaceChildren();
        const wallet = t.unlimited ? Infinity : Casino.wallet()?.chips ?? 0;
        if (me < 0) {
          const free = v.seats.some((s) => !s);
          actions.append(free ? h("button.cs-btn.pri", { type: "button", text: "Sit down", onclick: () => api.send({ t: "sit" }) }) : h("span.cs-sub", { text: "The table is full. You can watch." }));
          say(v.phase === "betting" ? "Place your bets" : "");
          return;
        }
        if (v.phase === "betting") {
          const bet = curBet = mine.bet;
          rack.disable((val) => (t.max != null && bet + val > t.max) || val > wallet);
          if (custom) {
            actions.append(custom, h("button.cs-btn", { type: "button", text: "Set bet", onclick: () => {
              if (custom.value && custom.reportValidity()) api.send({ t: "bet", amount: t.unlimited ? custom.value : custom.valueAsNumber });
            } }));
            if (!t.unlimited) {
              const allIn = Math.floor((wallet + bet) / t.step) * t.step;
              actions.append(h("button.cs-btn", { type: "button", text: "All in", disabled: allIn < t.min || allIn === bet, onclick: () => api.send({ t: "bet", amount: allIn }) }));
            }
          }
          actions.append(rack.el, h("span.cs-pill", null, "Bet ", h("b", { text: fmt(bet) })),
            h("button.cs-btn", { type: "button", text: "Clear", disabled: !bet, onclick: () => api.send({ t: "clear" }) }),
            h("button.cs-btn", { type: "button", text: `Rebet ${v.me.lastBet ? fmt(v.me.lastBet) : ""}`, disabled: !v.me.lastBet || bet === v.me.lastBet || (!t.unlimited && v.me.lastBet > wallet + bet), onclick: () => api.send({ t: "rebet" }) }),
            h("button.cs-btn", { type: "button", text: "Stand up", onclick: () => api.send({ t: "stand-up" }) }));
          say(bet ? "Waiting for the other players to bet. Dealing soon." : `Place your bet: ${fmt(t.min)}${t.max == null ? " minimum" : ` to ${fmt(t.max)}`}`);
        } else if (v.phase === "insurance") {
          if (mine.hands.length && mine.insured === null) {
            const insurance = t.unlimited ? mine.bet / 2n : mine.bet / 2;
            actions.append(h("span", { text: `The dealer shows an ace. Insurance costs ${fmt(insurance)} and pays 2 to 1.` }),
              h("button.cs-btn.pri", { type: "button", text: "Take insurance", disabled: wallet < insurance, onclick: () => api.send({ t: "insure" }) }),
              h("button.cs-btn", { type: "button", text: "No thanks", onclick: () => api.send({ t: "decline" }) }));
            say("");
          } else say("Waiting for insurance answers…");
        } else if (v.phase === "player") {
          const mineTurn = v.turn && v.turn.seat === me;
          if (mineTurn) {
            const hand = mine.hands[v.turn.hand];
            const pair = hand.cards.length === 2 && pips(hand.cards[0]) === pips(hand.cards[1]) && mine.hands.length < 4;
            actions.append(h("button.cs-btn.pri", { type: "button", text: "Hit", onclick: () => api.send({ t: "hit" }) }),
              h("button.cs-btn.acc", { type: "button", text: "Stand", onclick: () => api.send({ t: "stand" }) }),
              h("button.cs-btn", { type: "button", text: `Double ${fmt(hand.bet)}`, disabled: hand.cards.length !== 2 || wallet < hand.bet, onclick: () => api.send({ t: "double" }) }),
              h("button.cs-btn", { type: "button", text: "Split", disabled: !pair || wallet < hand.bet, onclick: () => api.send({ t: "split" }) }));
            say("");
          } else say(v.turn ? `${v.seats[v.turn.seat]?.name || "A player"} is deciding…` : "");
        } else if (v.phase === "dealer") say("The dealer plays…");
        else if (v.phase === "done") {
          const r = v.results?.find((x) => x.seat === me);
          say(r ? (r.net > 0 ? `You won ${fmt(r.net)}` : r.net < 0 ? `You lost ${fmt(-r.net)}` : "Push: your bet comes back") : "Round over", 0);
        }
      }
      const pips = (c) => { const r = c >> 2; return r === 12 ? 11 : r >= 8 ? 10 : r + 2; };

      return {
        render,
        status: (text) => say(text),
        seated: () => false,
        destroy() { clearTimeout(msgTimer); },
      };
    },
  });
})();
