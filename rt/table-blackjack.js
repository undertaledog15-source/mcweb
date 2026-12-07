// A blackjack table: up to five seats against the dealer. Rules live in server/casino/blackjack.js.
import * as bj from "../server/casino/blackjack.js";

const BET_MS = 15_000;      // betting window, from the first bet
const READY_MS = 1_500;     // when everyone seated has bet
const INSURE_MS = 10_000;
const TURN_MS = 20_000;
const AWAY_TURN_MS = 1_200; // a disconnected player's hand is played out quickly
const DEAL_STEP_MS = 850;   // pause between dealer cards (the page animates them)
const SHOW_MS = 6_000;      // results stay up this long
const IDLE_ROUNDS = 3;      // seated but never betting: stood up after this many rounds
const AWAY_REMOVE_MS = 60_000;

export class BlackjackRoom {
  constructor(host, cfg) {
    this.host = host; this.cfg = cfg;
    this.t = bj.newTable();
    this.deadline = null;     // when the current phase ends on its own
    this.results = null;      // the last round's results, shown until the next betting phase
    this.last = {};           // uid -> last bet, for Rebet
    this.awaySince = {};
  }

  async load(saved) {
    if (!saved) return;
    Object.assign(this, { t: saved.t, deadline: saved.deadline, results: saved.results, last: saved.last || {}, awaySince: saved.awaySince || {} });
  }
  async persist() { await this.host.save({ t: this.t, deadline: this.deadline, results: this.results, last: this.last, awaySince: this.awaySince }); }

  seatOf(uid) { return this.t.seats.findIndex((s) => s && s.uid === uid); }
  info() { return { seated: this.t.seats.filter(Boolean).length, seats: bj.MAX_SEATS }; }
  nextWake() {
    if (this.t.phase === "dealer" || this.t.phase === "settling") return this.deadline;
    return this.deadline;
  }

  // ---- what each person may see (the shoe and the hole card never leave the server) ----
  view(uid) {
    const t = this.t;
    const me = this.seatOf(uid);
    const dealerCards = t.dealer.map((c, i) => (i === 1 && t.hole ? null : c));
    const shown = t.dealer.filter((_, i) => !(i === 1 && t.hole));
    return {
      game: "blackjack",
      table: { n: this.cfg.n, name: this.cfg.name, min: this.cfg.min, max: this.cfg.max, step: this.cfg.step },
      phase: t.phase, round: t.round, deadline: this.deadline, serverNow: Date.now(),
      dealer: { cards: dealerCards, total: shown.length ? bj.handValue(shown).total : 0, soft: shown.length ? bj.handValue(shown).soft : false },
      seats: t.seats.map((s, i) => s && {
        seat: i, name: s.name, mine: s.uid === uid, bet: s.bet, away: s.away, insurance: s.insurance, insured: s.insured,
        ready: s.bet > 0,
        hands: s.hands.map((h) => ({ cards: h.cards, bet: h.bet, doubled: h.doubled, done: h.done, total: bj.handValue(h.cards).total, soft: bj.handValue(h.cards).soft,
          natural: bj.isNatural(h) })),
      }),
      turn: t.turn,
      results: this.results && t.phase === "done" ? this.results.map((r) => ({ seat: r.seat, net: r.net, hands: r.hands.map((h) => h.outcome), insurancePay: r.insurancePay })) : null,
      shoe: t.shoe.length, reshuffled: !!t.reshuffled,
      me: { seat: me, lastBet: this.last[uid] || 0 },
    };
  }
  push() { this.host.sendViews((uid) => this.view(uid)); }

  async connect(uid, name) {
    const i = this.seatOf(uid);
    if (i >= 0) { this.t.seats[i].away = false; delete this.awaySince[uid]; this.t.seats[i].name = name || this.t.seats[i].name; }
    const w = await this.host.balance(uid);
    this.host.send(uid, { t: "wallet", chips: w });
    this.push();
    await this.persist();
  }

  async disconnect(uid) {
    const i = this.seatOf(uid);
    if (i < 0) return;
    const s = this.t.seats[i];
    s.away = true;
    this.awaySince[uid] = Date.now();
    if (this.t.phase === "betting" && !s.bet) await this.removeSeat(i);
    else this.speedUp();
    this.push();
    await this.persist();
  }

  /** Disconnected players' turns come up fast. */
  speedUp() {
    const t = this.t;
    if (t.phase === "player" && t.turn && t.seats[t.turn.seat]?.away) this.deadline = Math.min(this.deadline ?? Infinity, Date.now() + AWAY_TURN_MS);
    if (t.phase === "insurance") this.checkInsurance();
  }

  checkInsurance() {
    // Away players decline.
    for (let i = 0; i < this.t.seats.length; i++) { const s = this.t.seats[i]; if (s?.away && s.hands.length && s.insured === null) { s.insured = false; } }
    if (!this.t.seats.some((x) => x && x.hands.length && x.insured === null)) { bj.afterInsurance(this.t); this.afterPhaseChange(); }
  }

  async removeSeat(i) {
    const s = this.t.seats[i];
    if (!s) return;
    if (s.bet > 0 && !s.hands.length) await this.host.credit(s.uid, s.bet, "bet refunded");
    this.t.seats[i] = null;
  }

  async message(uid, name, m, reply) {
    const t = this.t;
    const err = (text) => reply({ t: "error", text });
    const me = this.seatOf(uid);
    if (m.t === "sit") {
      if (me >= 0) return;
      let i = Number.isInteger(m.seat) && m.seat >= 0 && m.seat < bj.MAX_SEATS && !t.seats[m.seat] ? m.seat : t.seats.findIndex((s) => !s);
      if (i < 0) return err("This table is full.");
      t.seats[i] = bj.newSeat(uid, name);
    } else if (m.t === "stand-up") {
      if (me < 0) return;
      const s = t.seats[me];
      if (s.hands.length && t.phase !== "done") { s.left = true; bj.standAll(t, me); this.afterPhaseChange(); }
      else await this.removeSeat(me);
    } else if (m.t === "bet" || m.t === "clear" || m.t === "rebet") {
      if (me < 0) return err("Take a seat first.");
      if (t.phase !== "betting") return err("Betting is closed.");
      const s = t.seats[me];
      let want = m.t === "clear" ? 0 : m.t === "rebet" ? this.last[uid] || 0 : m.amount;
      if (this.cfg.unlimited) {
        if (!/^\d+$/.test(String(want)) || typeof want === "number" && !Number.isSafeInteger(want)) return err("Enter a whole number of chips.");
        want = BigInt(want);
      } else {
        want = Math.floor(Number(want));
        if (!Number.isSafeInteger(want) || want < 0) return err("That bet isn't valid.");
      }
      if (want > 0 && (want < this.cfg.min || (this.cfg.max != null && want > this.cfg.max) || (!this.cfg.unlimited && want % this.cfg.step !== 0))) {
        return err(`Bets here are ${this.cfg.min.toLocaleString()} ${this.cfg.max == null ? "minimum" : `to ${this.cfg.max.toLocaleString()}`}.`);
      }
      const diff = want - (this.cfg.unlimited ? BigInt(s.bet) : s.bet);
      if (diff > 0 && !(await this.host.debit(uid, diff, "bet"))) return err("You don't have enough chips.");
      if (diff < 0) await this.host.credit(uid, -diff, "bet reduced");
      s.bet = want;
      if (want > 0) this.last[uid] = want;
      s.idle = 0;
      this.armBetting();
    } else if (["hit", "stand", "double", "split", "insure", "decline"].includes(m.t)) {
      if (me < 0) return err("You aren't seated.");
      const c = bj.check(t, me, m.t);
      if (c.error) return err(c.error);
      if (c.cost > 0 && !(await this.host.debit(uid, c.cost, m.t === "insure" ? "insurance" : m.t))) return err("You don't have enough chips.");
      bj.apply(t, me, m.t);
      this.afterPhaseChange();
    } else return;
    this.push();
    await this.persist();
  }

  /** Starts (or shortens) the betting window as bets come in. */
  armBetting() {
    const t = this.t, now = Date.now();
    if (t.phase !== "betting") return;
    const seated = t.seats.filter((s) => s && !s.away);
    const anyBet = t.seats.some((s) => s && s.bet > 0);
    if (!anyBet) { this.deadline = null; return; }
    if (this.deadline === null) this.deadline = now + BET_MS;
    if (seated.length && seated.every((s) => s.bet > 0)) this.deadline = Math.min(this.deadline, now + READY_MS);
  }

  /** Sets the next timer after the engine moved to a new phase or turn. */
  afterPhaseChange() {
    const t = this.t, now = Date.now();
    if (t.phase === "insurance") { this.deadline = now + INSURE_MS; this.checkInsurance(); }
    else if (t.phase === "player") this.deadline = now + (t.turn && t.seats[t.turn.seat]?.away ? AWAY_TURN_MS : TURN_MS);
    else if (t.phase === "dealer") this.deadline = now + DEAL_STEP_MS;
    else if (t.phase === "done") this.deadline = now + 600;
  }

  async tick(now) {
    const t = this.t;
    if (this.deadline === null || now < this.deadline) { if (this.deadline === null) await this.sweepAway(now); return; }
    if (t.phase === "betting") {
      this.deadline = null;
      for (const s of t.seats) if (s && !s.bet) s.idle++;
      if (bj.deal(t)) { this.results = null; this.afterPhaseChange(); }
      for (let i = 0; i < t.seats.length; i++) { const s = t.seats[i]; if (s && !s.hands.length && (s.idle >= IDLE_ROUNDS || s.away)) await this.removeSeat(i); }
    } else if (t.phase === "insurance") {
      for (const s of t.seats) if (s?.hands.length && s.insured === null) s.insured = false;
      bj.afterInsurance(t);
      this.afterPhaseChange();
    } else if (t.phase === "player") {
      if (t.turn) bj.standAll(t, t.turn.seat);
      this.afterPhaseChange();
    } else if (t.phase === "dealer") {
      bj.dealerStep(t);
      this.afterPhaseChange();
      if (t.phase === "done") await this.finishRound();
    } else if (t.phase === "done") {
      if (!this.results) await this.finishRound();
      else await this.newRound();
    }
    this.push();
    await this.persist();
  }

  /** Pay everyone and record the round. */
  async finishRound() {
    const t = this.t;
    this.results = bj.settle(t);
    this.deadline = Date.now() + SHOW_MS;
    await this.host.creditMany(this.results.map((r) => ({ uid: r.uid, amount: r.back, reason: "round payout" })));
    for (const r of this.results) {
      const hands = t.seats[r.seat]?.hands || [];
      const streak = r.net > 0 ? "win" : r.net < 0 ? "loss" : "push";
      this.host.result(r.uid, { net: r.net, streak }, (s) => {
        const ids = ["BJ_FIRST"];
        if (r.blackjack) ids.push("BJ_NATURAL");
        if (hands.some((h, k) => h.doubled && ["win"].includes(r.hands[k].outcome))) ids.push("BJ_DOUBLE");
        if (hands.some((h, k) => h.split && ["win", "blackjack"].includes(r.hands[k].outcome))) ids.push("BJ_SPLIT");
        if (r.insurancePay > 0) ids.push("BJ_INSURED");
        if (s.streak >= 5) ids.push("BJ_STREAK");
        if (r.net >= 10_000) ids.push("BJ_BIG");
        return ids;
      });
    }
  }

  async newRound() {
    const t = this.t;
    this.results = null;
    t.phase = "betting";
    t.dealer = []; t.hole = false; t.turn = null;
    for (let i = 0; i < t.seats.length; i++) {
      const s = t.seats[i];
      if (!s) continue;
      if (s.left || (s.away && Date.now() - (this.awaySince[s.uid] || 0) > 0 && !this.host.users().has(s.uid))) { t.seats[i] = null; continue; }
      s.bet = 0; s.hands = []; s.insurance = 0; s.insured = null;
    }
    this.deadline = null;
  }

  async sweepAway(now) {
    for (let i = 0; i < this.t.seats.length; i++) {
      const s = this.t.seats[i];
      if (s?.away && this.t.phase === "betting" && now - (this.awaySince[s.uid] || now) > AWAY_REMOVE_MS) await this.removeSeat(i);
    }
  }
}
