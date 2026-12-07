// A Texas Hold'em table: nine seats, no limit. Rules live in server/casino/holdem.js.
// Chips on the table come out of the player's wallet when they sit down (the buy-in) and go back
// when they stand up. Nothing else moves them.
import * as hx from "../server/casino/holdem.js";
import { categoryOf, handInfo } from "../server/casino/holdem-eval.js";

const ACT_MS = 25_000;
const AWAY_ACT_MS = 1_500;
const NEXT_HAND_MS = 3_500;
const SHOWDOWN_MS = 7_000;
const FOLDWIN_MS = 4_000;
const AWAY_LEAVE_MS = 10 * 60_000; // a disconnected player's seat is cashed out after this

export class HoldemRoom {
  constructor(host, cfg) {
    this.host = host; this.cfg = cfg;
    this.t = hx.newTable(cfg);
    this.deadline = null;   // the current player's time, or when the next hand starts
    this.mode = "idle";     // idle | hand | between
    this.labels = {};       // seat -> last action text
    this.awaySince = {};
  }

  async load(saved) {
    if (!saved) return;
    Object.assign(this, { t: saved.t, deadline: saved.deadline, mode: saved.mode, labels: saved.labels || {}, awaySince: saved.awaySince || {} });
    this.t.maxBuy = this.cfg.maxBuy;
    if (this.cfg.unlimited) hx.enableExact(this.t);
  }
  async persist() { await this.host.save({ t: this.t, deadline: this.deadline, mode: this.mode, labels: this.labels, awaySince: this.awaySince }); }
  seatOf(uid) { return this.t.seats.findIndex((s) => s && s.uid === uid); }
  info() { return { seated: this.t.seats.filter(Boolean).length, seats: hx.MAX_SEATS }; }
  nextWake() {
    const away = Object.values(this.awaySince);
    const leave = away.length ? Math.min(...away) + AWAY_LEAVE_MS : null;
    const times = [this.deadline, leave].filter((x) => x);
    return times.length ? Math.min(...times) : null;
  }

  // ---- views: a player sees their own cards; others' cards stay hidden until a showdown ----
  view(uid) {
    const t = this.t;
    const me = this.seatOf(uid);
    const res = t.phase === "showdown" ? t.result : null;
    const zero = this.cfg.unlimited ? 0n : 0;
    const pot = t.seats.reduce((n, s) => n + (s?.total ?? zero), zero);
    return {
      game: "holdem",
      table: { n: this.cfg.n, name: this.cfg.name, sb: t.sb, bb: t.bb, minBuy: t.minBuy, maxBuy: t.maxBuy },
      phase: t.phase, hand: t.hand, board: t.board, pot, button: t.button, toAct: t.toAct, currentBet: t.currentBet,
      deadline: this.deadline, serverNow: Date.now(),
      seats: t.seats.map((s, i) => s && {
        seat: i, name: s.name, mine: s.uid === uid, stack: s.stack, bet: s.bet, folded: s.folded, allIn: s.allIn, inHand: s.inHand, out: s.out, away: s.away,
        label: this.labels[i] || "",
        cards: s.uid === uid && s.cards.length ? s.cards
          : res?.shown[i] ? res.shown[i].cards
          : s.inHand && !s.folded && s.cards.length ? [null, null] : [],
        handName: res?.shown[i]?.name || null,
      }),
      legal: me >= 0 ? hx.legal(t, me) : null,
      result: res && { showdown: res.showdown, pots: res.pots.map((p) => ({ amount: p.amount, winners: p.winners })), rows: res.rows.map((r) => ({ seat: r.seat, won: r.won, net: r.net })) },
      mine: this.mineInfo(me),
      me: { seat: me },
    };
  }
  /** What the player's own hand is worth, in words (their cards and the board only). */
  mineInfo(me) {
    const s = me >= 0 ? this.t.seats[me] : null;
    if (!s || s.cards.length !== 2 || s.folded || !s.inHand) return null;
    const all = [...s.cards, ...this.t.board];
    return handInfo(all.length === 2 || all.length >= 5 ? all : s.cards);
  }
  push() { this.host.sendViews((uid) => this.view(uid)); }

  async connect(uid, name) {
    const i = this.seatOf(uid);
    if (i >= 0) {
      const s = this.t.seats[i];
      s.away = false; delete this.awaySince[uid];
      if (s.autoOut) { s.out = false; s.autoOut = false; }
      s.name = name || s.name;
    }
    this.host.send(uid, { t: "wallet", chips: await this.host.balance(uid) });
    this.push();
    this.kick();
    await this.persist();
  }

  async disconnect(uid) {
    const i = this.seatOf(uid);
    if (i < 0) return;
    const s = this.t.seats[i];
    s.away = true; s.autoOut = !s.out; s.out = true;
    this.awaySince[uid] = Date.now();
    if (this.t.toAct === i) this.deadline = Math.min(this.deadline ?? Infinity, Date.now() + AWAY_ACT_MS);
    this.push();
    await this.persist();
  }

  /** Starts a hand when two players are ready. */
  kick() {
    if (this.mode === "idle" && hx.dealable(this.t).length >= 2) { this.mode = "between"; this.deadline = Date.now() + NEXT_HAND_MS; }
  }

  async message(uid, name, m, reply) {
    const t = this.t;
    const err = (text) => reply({ t: "error", text });
    const me = this.seatOf(uid);
    const parse = (value) => {
      if (!this.cfg.unlimited) return Math.floor(Number(value));
      if (!/^\d+$/.test(String(value)) || typeof value === "number" && !Number.isSafeInteger(value)) return null;
      return BigInt(value);
    };
    const valid = (value) => this.cfg.unlimited ? typeof value === "bigint" : Number.isSafeInteger(value);
    if (m.t === "sit") {
      if (me >= 0) return err("You're already seated.");
      const buy = parse(m.buyin);
      if (!valid(buy) || buy < t.minBuy || (t.maxBuy != null && buy > t.maxBuy)) return err(`The buy-in here is ${t.minBuy.toLocaleString()} ${t.maxBuy == null ? "minimum" : `to ${t.maxBuy.toLocaleString()}`}.`);
      const i = Number.isInteger(m.seat) && m.seat >= 0 && m.seat < hx.MAX_SEATS && !t.seats[m.seat] ? m.seat : t.seats.findIndex((s) => !s);
      if (i < 0) return err("This table is full.");
      if (!(await this.host.debit(uid, buy, "buy-in"))) return err("You don't have enough chips for that buy-in.");
      t.seats[i] = hx.newSeat(uid, name, buy);
      this.kick();
    } else if (m.t === "topup") {
      if (me < 0) return;
      const s = t.seats[me];
      if (s.inHand && !s.folded && t.phase !== "showdown") return err("Add chips between hands.");
      const add = parse(m.amount);
      if (!valid(add) || add <= 0 || (!this.cfg.unlimited && !Number.isSafeInteger(s.stack + add))) return err("Enter a positive amount within the supported chip range.");
      if (t.maxBuy != null && s.stack + add > t.maxBuy) return err(`A stack can't be more than ${t.maxBuy.toLocaleString()}.`);
      if (!(await this.host.debit(uid, add, "add chips"))) return err("You don't have enough chips.");
      s.stack += add; s.startStack += add;
      this.kick();
    } else if (m.t === "sitout" || m.t === "sitin") {
      if (me < 0) return;
      t.seats[me].out = m.t === "sitout"; t.seats[me].autoOut = false;
      if (m.t === "sitin") this.kick();
    } else if (m.t === "leave") {
      if (me < 0) return;
      await this.leave(me);
    } else if (["fold", "check", "call", "raise"].includes(m.t)) {
      if (me < 0 || t.toAct !== me) return err("It isn't your turn.");
      await this.act(me, m.t, m.amount, reply);
    } else return;
    this.push();
    await this.persist();
  }

  async act(seat, action, amount, reply) {
    const t = this.t;
    const r = hx.act(t, seat, action, amount);
    if (r.error) { reply?.({ t: "error", text: r.error }); return false; }
    const s = t.seats[seat];
    this.labels[seat] = action === "raise" ? (s.allIn ? "All in" : `Raise ${s.bet.toLocaleString()}`) : action === "call" ? (s.allIn ? "All in" : "Call") : action === "check" ? "Check" : "Fold";
    await this.afterAction();
    return true;
  }

  async afterAction() {
    const t = this.t;
    if (t.phase === "showdown") { await this.finishHand(); return; }
    if (t.board.length !== (this.lastBoard ?? 0)) { this.lastBoard = t.board.length; for (const k of Object.keys(this.labels)) delete this.labels[k]; }
    const s = t.seats[t.toAct];
    this.deadline = Date.now() + (s?.away ? AWAY_ACT_MS : ACT_MS);
  }

  /** A player stands up: fold if in a hand, cash out the stack when the hand is over. */
  async leave(seat) {
    const t = this.t;
    const s = t.seats[seat];
    if (!s) return;
    s.left = true;
    delete this.awaySince[s.uid];
    if (s.inHand && !s.folded && t.phase !== "showdown") {
      hx.forceFold(t, seat);
      this.labels[seat] = "Fold";
      if (t.phase === "showdown") await this.finishHand();
      else await this.afterAction();
      return;
    }
    if (!s.inHand || t.phase === "showdown" || t.phase === "waiting") {
      // Between hands (or already out of this one): the chips come straight back.
      t.seats[seat] = null;
      delete this.labels[seat];
      await this.host.credit(s.uid, s.stack, "cash-out");
    }
  }

  async finishHand() {
    const t = this.t, res = t.result;
    this.mode = "between";
    this.deadline = Date.now() + (res.showdown ? SHOWDOWN_MS : FOLDWIN_MS);
    this.lastBoard = 0;
    for (const row of res.rows) {
      const streak = row.net > 0 ? "win" : row.net < 0 ? "loss" : "push";
      const seat = t.seats[row.seat];
      const shown = res.shown[row.seat];
      this.host.result(row.uid, { net: row.net, streak }, (st) => {
        const ids = ["HE_FIRST"];
        if (row.net > 0) {
          ids.push("HE_WIN");
          if (!res.showdown) ids.push("HE_UNCONTESTED");
          if (seat?.allIn) ids.push("HE_ALLIN");
          if (shown && categoryOf(shown.score) >= 6) ids.push("HE_FULLHOUSE");
          if (st.streak >= 3) ids.push("HE_STREAK");
          if (row.net >= 20_000) ids.push("HE_BIG");
        }
        return ids;
      });
    }
  }

  async tick(now) {
    const t = this.t;
    // Seats that stayed disconnected too long are cashed out between hands.
    if (this.mode !== "hand" || t.phase === "waiting") await this.sweepAway(now);
    if (this.deadline === null || now < this.deadline) return;
    if (this.mode === "hand") {
      const seat = t.toAct;
      if (seat !== null && seat >= 0) {
        const l = hx.legal(t, seat);
        const action = l?.check ? "check" : "fold";
        this.labels[seat] = action === "check" ? "Check" : "Timed out";
        hx.act(t, seat, action, 0);
        await this.afterAction();
      }
    } else if (this.mode === "between") {
      if (t.phase === "showdown") await this.clear();
      if (hx.startHand(t)) { this.mode = "hand"; this.labels = {}; this.lastBoard = 0; await this.afterAction(); }
      else { this.mode = "idle"; this.deadline = null; }
    }
    this.push();
    await this.persist();
  }

  /** The hand is over and the result has been shown: cash out leavers and busted seats. */
  async clear() {
    const gone = hx.clearAfterHand(this.t);
    for (const g of gone) await this.host.credit(g.uid, g.stack, "cash-out");
    this.labels = {};
    for (const s of this.t.seats) if (s) { s.startStack = s.stack; }
  }

  async sweepAway(now) {
    for (let i = 0; i < this.t.seats.length; i++) {
      const s = this.t.seats[i];
      if (s && s.away && now - (this.awaySince[s.uid] || now) >= AWAY_LEAVE_MS && (!s.inHand || s.folded || this.t.phase === "waiting")) {
        await this.leave(i);
        if (this.t.seats[i]) this.t.seats[i].left = true;
      }
    }
  }
}
