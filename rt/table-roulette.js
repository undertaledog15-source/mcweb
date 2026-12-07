// A roulette table: everyone at the table bets during the same window, then one spin decides
// all of it. European wheel, rules and payouts in server/casino/roulette.js.
import { BETS, WHEEL, colorOf, settle, spin } from "../server/casino/roulette.js";

const BET_MS = 25_000;
const SPIN_MS = 7_500;    // the wheel animation; the result is already decided when it starts
const SHOW_MS = 6_000;
const HISTORY = 14;

export class RouletteRoom {
  constructor(host, cfg) {
    this.host = host; this.cfg = cfg;
    this.phase = "idle";       // idle | betting | spinning | result
    this.deadline = null;
    this.round = 0;
    this.result = null;        // the number that came up (set when the spin starts)
    this.players = {};         // uid -> { name, bets: { key: stake }, order: [[key, stake], ...], last: [[key, stake]] }
    this.history = [];
    this.outcomes = null;      // per player after a spin: { name, net }
  }

  async load(saved) {
    if (!saved) return;
    Object.assign(this, saved);
    if (this.cfg.unlimited) for (const p of Object.values(this.players)) {
      for (const key of Object.keys(p.bets)) p.bets[key] = BigInt(p.bets[key]);
      for (const pair of [...p.order, ...p.last]) pair[1] = BigInt(pair[1]);
    }
  }
  async persist() {
    await this.host.save({ phase: this.phase, deadline: this.deadline, round: this.round, result: this.result, players: this.players, history: this.history, outcomes: this.outcomes });
  }
  info() { return { seated: Object.values(this.players).filter((p) => Object.keys(p.bets).length).length, seats: 0 }; }
  nextWake() { return this.deadline; }

  get zero() { return this.cfg.unlimited ? 0n : 0; }
  total(p) { return Object.values(p.bets).reduce((n, x) => n + x, this.zero); }

  view(uid) {
    const p = this.players[uid];
    const spun = this.phase === "spinning" || this.phase === "result";
    return {
      game: "roulette",
      table: { n: this.cfg.n, name: this.cfg.name, min: this.cfg.min, max: this.cfg.max, step: this.cfg.step, totalMax: this.cfg.totalMax },
      phase: this.phase, round: this.round, deadline: this.deadline, serverNow: Date.now(),
      // (the number is only sent once the spin has started: the wheel animation lands on it)
      result: spun ? this.result : null,
      history: this.history,
      wheel: WHEEL,
      bets: p ? p.bets : {},
      total: p ? this.total(p) : 0,
      hasLast: !!p?.last?.length,
      players: Object.entries(this.players).filter(([, x]) => Object.keys(x.bets).length || x.here).map(([id, x]) => ({ name: x.name, staked: this.total(x), mine: Number(id) === uid })),
      outcomes: this.phase === "result" ? (this.outcomes || []).map((o) => ({ name: o.name, net: o.net, mine: o.uid === uid })) : null,
      me: { net: this.phase === "result" ? (this.outcomes?.find((o) => o.uid === uid)?.net ?? null) : null },
    };
  }
  push() { this.host.sendViews((uid) => this.view(uid)); }

  async connect(uid, name) {
    const p = (this.players[uid] ||= { name, bets: {}, order: [], last: [] });
    p.name = name || p.name; p.here = true;
    this.host.send(uid, { t: "wallet", chips: await this.host.balance(uid) });
    if (this.phase === "idle") this.startBetting();
    this.push();
    await this.persist();
  }

  async disconnect(uid) {
    const p = this.players[uid];
    if (p) { p.here = false; if (!Object.keys(p.bets).length) delete this.players[uid]; }
    this.push();
    await this.persist();
  }

  startBetting() {
    this.phase = "betting"; this.round++; this.result = null; this.outcomes = null;
    this.deadline = Date.now() + BET_MS;
  }

  async message(uid, name, m, reply) {
    const err = (text) => reply({ t: "error", text });
    const p = (this.players[uid] ||= { name, bets: {}, order: [], last: [], here: true });
    if (!["bet", "undo", "clear", "rebet", "double"].includes(m.t)) return;
    if (this.phase !== "betting" || (this.deadline && Date.now() >= this.deadline)) return err("Betting is closed. Wait for the next round.");
    const { min, max, step, totalMax } = this.cfg;
    if (m.t === "bet") {
      const big = this.cfg.unlimited;
      if (big && (!/^\d+$/.test(String(m.stake)) || typeof m.stake === "number" && !Number.isSafeInteger(m.stake))) return err("Enter a whole number of chips.");
      const stake = big ? BigInt(m.stake) : Math.floor(Number(m.stake));
      if (!BETS.has(m.key)) return err("That isn't a bet on this table.");
      if (stake < min || (!big && (!Number.isSafeInteger(stake) || stake % step !== 0))) return err(`The smallest chip here is ${min.toLocaleString()}.`);
      const now = (p.bets[m.key] || this.zero) + stake;
      if (!big && !Number.isSafeInteger(this.total(p) + stake)) return err("That amount exceeds the supported chip range.");
      if (max != null && now > max) return err(`The most on one spot is ${max.toLocaleString()}.`);
      if (totalMax != null && this.total(p) + stake > totalMax) return err(`The most you can bet in one round is ${totalMax.toLocaleString()}.`);
      if (!(await this.host.debit(uid, stake, "bet"))) return err("You don't have enough chips.");
      p.bets[m.key] = now; p.order.push([m.key, stake]);
    } else if (m.t === "undo") {
      const last = p.order.pop();
      if (!last) return;
      const [key, stake] = last;
      p.bets[key] -= stake;
      if (p.bets[key] <= 0) delete p.bets[key];
      await this.host.credit(uid, stake, "bet removed");
    } else if (m.t === "clear") {
      const t = this.total(p);
      p.bets = {}; p.order = [];
      await this.host.credit(uid, t, "bets cleared");
    } else if (m.t === "rebet" || m.t === "double") {
      // All or nothing: either the whole set of bets goes down or none of it does.
      const source = m.t === "rebet" ? Object.fromEntries(p.last.reduce((a, [k, s]) => a.set(k, (a.get(k) || this.zero) + s), new Map())) : { ...p.bets };
      if (!Object.keys(source).length) return err(m.t === "rebet" ? "You have no earlier bets to repeat." : "Place a bet first.");
      const add = source;
      const cost = Object.values(add).reduce((n, x) => n + x, this.zero);
      if (!this.cfg.unlimited && !Number.isSafeInteger(this.total(p) + cost)) return err("That amount exceeds the supported chip range.");
      if (totalMax != null && this.total(p) + cost > totalMax) return err(`The most you can bet in one round is ${totalMax.toLocaleString()}.`);
      for (const [k, s] of Object.entries(add)) if (max != null && (p.bets[k] || 0) + s > max) return err(`The most on one spot is ${max.toLocaleString()}.`);
      if (!(await this.host.debit(uid, cost, "bet"))) return err("You don't have enough chips.");
      for (const [k, s] of Object.entries(add)) { p.bets[k] = (p.bets[k] || this.zero) + s; p.order.push([k, s]); }
    }
    this.push();
    await this.persist();
  }

  async tick(now) {
    if (this.deadline === null || now < this.deadline) return;
    if (this.phase === "betting") {
      const anyBets = Object.values(this.players).some((p) => Object.keys(p.bets).length);
      const anyone = this.host.users().size > 0;
      if (!anyBets && !anyone) { this.phase = "idle"; this.deadline = null; await this.persist(); return; }
      if (!anyBets) { this.deadline = now + BET_MS; await this.persist(); return; } // nobody has bet: wait, no spin
      this.phase = "spinning";
      this.result = spin();
      this.deadline = now + SPIN_MS;
    } else if (this.phase === "spinning") {
      await this.payOut();
      this.phase = "result";
      this.deadline = now + SHOW_MS;
    } else if (this.phase === "result") {
      for (const [uid, p] of Object.entries(this.players)) {
        p.last = p.order.length ? p.order.slice() : p.last;
        p.bets = {}; p.order = [];
        if (!p.here) delete this.players[uid];
      }
      if (this.host.users().size === 0) { this.phase = "idle"; this.deadline = null; }
      else this.startBetting();
    }
    this.push();
    await this.persist();
  }

  async payOut() {
    const n = this.result;
    this.history = [{ n, color: colorOf(n) }, ...this.history].slice(0, HISTORY);
    const list = [], outcomes = [];
    for (const [id, p] of Object.entries(this.players)) {
      const bets = Object.entries(p.bets).map(([key, stake]) => ({ key, stake }));
      if (!bets.length) continue;
      const uid = Number(id);
      const r = settle(bets, n);
      list.push({ uid, amount: r.back, reason: "spin payout" });
      outcomes.push({ uid, name: p.name, net: r.net, back: r.back });
      const hitStraight = bets.some((b) => b.key.startsWith("s:") && BETS.get(b.key).nums.includes(n));
      const hitZero = n === 0 && bets.some((b) => BETS.get(b.key).nums.includes(0));
      const streak = r.net > 0 ? "win" : r.net < 0 ? "loss" : "push";
      this.host.result(uid, { net: r.net, streak }, (s) => {
        const ids = ["RL_FIRST"];
        if (hitStraight) ids.push("RL_STRAIGHT");
        if (hitZero) ids.push("RL_ZERO");
        if (s.streak >= 5) ids.push("RL_STREAK");
        if (r.net >= 10_000) ids.push("RL_BIG");
        return ids;
      });
    }
    this.outcomes = outcomes;
    await this.host.creditMany(list);
  }
}
