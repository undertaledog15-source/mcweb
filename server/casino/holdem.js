// No-limit Texas Hold'em: pure table state, no I/O. rt/tables.js feeds it actions and
// does the wallet and timer work. Chips on the table are each seat's `stack`.
import { randomInt, shuffledDeck } from "./cards.js";
import { awardPots, bestScore, buildPots, describe } from "./holdem-eval.js";

export const MAX_SEATS = 9;
const min = (a, b) => a < b ? a : b;
const zero = (amount) => typeof amount === "bigint" ? 0n : 0;

export function enableExact(t) {
  for (const key of ["sb", "bb", "currentBet", "minRaise"]) t[key] = BigInt(t[key]);
  for (const seat of t.seats) {
    if (seat) for (const key of ["stack", "bet", "total", "startStack"]) seat[key] = BigInt(seat[key]);
  }
}

export function newTable(cfg) {
  const t = {
    sb: cfg.sb, bb: cfg.bb, minBuy: cfg.minBuy, maxBuy: cfg.maxBuy,
    seats: Array(MAX_SEATS).fill(null), button: -1, phase: "waiting", board: [], deck: [],
    toAct: null, currentBet: 0, minRaise: cfg.bb, hand: 0, result: null,
  };
  if (cfg.unlimited) enableExact(t);
  return t;
}

export const newSeat = (uid, name, stack) => ({
  uid, name, stack, bet: zero(stack), total: zero(stack), cards: [], folded: true, allIn: false, acted: false, canRaise: true,
  out: false, away: false, left: false, startStack: stack, inHand: false,
});

export const inHand = (t) => t.seats.map((s, i) => (s && s.inHand ? i : -1)).filter((i) => i >= 0);
const live = (t) => inHand(t).filter((i) => !t.seats[i].folded);
const canBet = (t) => live(t).filter((i) => !t.seats[i].allIn);
const nextFrom = (t, from, pred) => {
  for (let k = 1; k <= MAX_SEATS; k++) { const i = (from + k) % MAX_SEATS; if (t.seats[i] && pred(t.seats[i], i)) return i; }
  return -1;
};

/** Seats that would be dealt in: have chips and aren't sitting out. */
export const dealable = (t) => t.seats.map((s, i) => (s && s.stack > 0 && !s.out && !s.left ? i : -1)).filter((i) => i >= 0);

function post(t, i, amount) {
  const s = t.seats[i];
  const pay = min(amount, s.stack);
  s.stack -= pay; s.bet += pay; s.total += pay;
  if (!s.stack) s.allIn = true;
}

/** Starts a hand if two or more players can play. Returns false if not. */
export function startHand(t, rnd = randomInt, deck = null) {
  const players = dealable(t);
  if (players.length < 2) { t.phase = "waiting"; return false; }
  t.hand++;
  t.result = null;
  t.board = [];
  t.deck = deck || shuffledDeck(rnd);
  for (const s of t.seats) if (s) { s.bet = zero(s.stack); s.total = zero(s.stack); s.cards = []; s.folded = true; s.allIn = false; s.acted = false; s.canRaise = true; s.inHand = false; s.startStack = s.stack; }
  for (const i of players) { const s = t.seats[i]; s.folded = false; s.inHand = true; }
  const eligible = (s) => s.inHand;
  t.button = nextFrom(t, t.button < 0 ? MAX_SEATS - 1 : t.button, eligible);
  const headsUp = players.length === 2;
  const sb = headsUp ? t.button : nextFrom(t, t.button, eligible);
  const bb = nextFrom(t, sb, eligible);
  post(t, sb, t.sb);
  post(t, bb, t.bb);
  t.currentBet = (t.seats[sb].bet > t.seats[bb].bet ? t.seats[sb].bet : t.seats[bb].bet);
  t.minRaise = t.bb;
  for (let r = 0; r < 2; r++) for (const i of players.slice().sort((a, b) => ((a - t.button + MAX_SEATS - 1) % MAX_SEATS) - ((b - t.button + MAX_SEATS - 1) % MAX_SEATS))) t.seats[i].cards.push(t.deck.pop());
  t.phase = "preflop";
  t.bbSeat = bb;
  t.toAct = nextFrom(t, bb, (s) => s.inHand && !s.folded && !s.allIn);
  // Everyone all-in from the blinds: nothing to decide.
  if (bettingOver(t)) advance(t, rnd);
  return true;
}

/** True when nobody is left who could still bet against someone (all but one all-in, or all of them). */
function bettingOver(t) {
  const able = canBet(t);
  return able.length === 0 || (able.length === 1 && t.seats[able[0]].bet >= t.currentBet);
}

/** What `seat` may do right now. */
export function legal(t, seat) {
  const s = t.seats[seat];
  if (!s || t.toAct !== seat) return null;
  const toCall = min(t.currentBet - s.bet, s.stack);
  const out = { fold: true, check: t.currentBet === s.bet, call: toCall > 0 ? toCall : zero(s.stack), raise: null };
  const maxTo = s.bet + s.stack;
  if (s.canRaise && maxTo > t.currentBet) {
    out.raise = { min: min(t.currentBet + t.minRaise, maxTo), max: maxTo, allInOnly: maxTo < t.currentBet + t.minRaise };
  }
  return out;
}

/** Applies an action. Returns { error } or { ok: true }. `amount` is the "raise to" total for this round. */
export function act(t, seat, action, amount, rnd = randomInt) {
  const s = t.seats[seat];
  const l = legal(t, seat);
  if (!l) return { error: "It isn't your turn." };
  if (action === "fold") { s.folded = true; }
  else if (action === "check") {
    if (!l.check) return { error: "You can't check. Call or fold." };
  } else if (action === "call") {
    if (l.check) return { error: "Nothing to call." };
    post(t, seat, l.call);
  } else if (action === "raise") {
    if (!l.raise) return { error: "You can't raise here." };
    if (typeof t.bb === "bigint") {
      if (!/^\d+$/.test(String(amount)) || typeof amount === "number" && !Number.isSafeInteger(amount)) return { error: "Enter a whole number of chips." };
      amount = BigInt(amount);
    } else {
      amount = Math.floor(Number(amount));
      if (!Number.isSafeInteger(amount)) return { error: "Enter a valid chip amount." };
    }
    if (amount > l.raise.max) return { error: "You don't have that many chips." };
    if (amount < l.raise.min) return { error: `The smallest raise is to ${l.raise.min.toLocaleString()}.` };
    const increase = amount - t.currentBet;
    post(t, seat, amount - s.bet);
    if (increase >= t.minRaise) {
      t.minRaise = increase;
      for (const i of live(t)) if (i !== seat) { t.seats[i].acted = false; t.seats[i].canRaise = true; }
    } else {
      // A short all-in doesn't give players who already acted the right to raise again.
      for (const i of live(t)) if (i !== seat && t.seats[i].acted) t.seats[i].canRaise = false;
    }
    t.currentBet = amount;
  } else return { error: "Unknown action." };
  s.acted = true;
  advance(t, rnd);
  return { ok: true };
}

/** Moves on after an action: next player, next street, or the end of the hand. */
export function advance(t, rnd = randomInt) {
  if (live(t).length === 1) { finish(t, false); return true; }
  const waiting = canBet(t).filter((i) => !t.seats[i].acted || t.seats[i].bet < t.currentBet);
  if (bettingOver(t) || waiting.length === 0) { nextStreet(t, rnd); return true; }
  // The next player to act, clockwise from the one who just did.
  const from = t.toAct ?? t.button;
  const nxt = nextFrom(t, from, (s, i) => s.inHand && !s.folded && !s.allIn && (!s.acted || s.bet < t.currentBet));
  t.toAct = nxt;
  return false;
}

function nextStreet(t, rnd) {
  for (;;) {
    for (const s of t.seats) if (s) { s.bet = zero(s.stack); s.acted = false; s.canRaise = true; }
    t.currentBet = zero(t.bb);
    t.minRaise = t.bb;
    if (t.phase === "preflop") { t.deck.pop(); t.board.push(t.deck.pop(), t.deck.pop(), t.deck.pop()); t.phase = "flop"; }
    else if (t.phase === "flop") { t.deck.pop(); t.board.push(t.deck.pop()); t.phase = "turn"; }
    else if (t.phase === "turn") { t.deck.pop(); t.board.push(t.deck.pop()); t.phase = "river"; }
    else { finish(t, true); return; }
    if (canBet(t).length >= 2) { t.toAct = nextFrom(t, t.button, (s) => s.inHand && !s.folded && !s.allIn); return; }
    // Only one (or nobody) left who can bet: deal the rest of the board out.
    t.toAct = null;
    t.runout = true;
  }
}

/** Ends the hand and pays the pots. */
function finish(t, showdown) {
  const players = inHand(t).map((i) => ({ id: i, total: t.seats[i].total, folded: t.seats[i].folded }));
  const remaining = live(t);
  const scores = {};
  if (showdown) for (const i of remaining) scores[i] = bestScore([...t.seats[i].cards, ...t.board]);
  else scores[remaining[0]] = 0;
  const pots = buildPots(players);
  const order = [];
  for (let k = 1; k <= MAX_SEATS; k++) order.push((t.button + k) % MAX_SEATS);
  const { won, detail } = awardPots(pots, scores, order.filter((i) => scores[i] !== undefined));
  const shown = {};
  if (showdown) for (const i of remaining) shown[i] = { cards: t.seats[i].cards.slice(), name: describe(scores[i]), score: scores[i] };
  const rows = inHand(t).map((i) => {
    const s = t.seats[i];
    const payout = won[i] || zero(s.stack);
    s.stack += payout;
    return { seat: i, uid: s.uid, name: s.name, won: payout, put: s.total, net: payout - s.total, showdown: showdown && !s.folded };
  });
  t.result = { hand: t.hand, showdown, board: t.board.slice(), pots: detail, rows, shown };
  t.phase = "showdown";
  t.toAct = null;
  t.runout = false;
  for (const s of t.seats) if (s) { s.bet = zero(s.stack); }
}

/** Seats leave the table between hands. Returns the seats removed: [{ seat, uid, stack }]. */
export function clearAfterHand(t) {
  const gone = [];
  t.seats.forEach((s, i) => {
    if (s && (s.left || s.stack <= 0)) { gone.push({ seat: i, uid: s.uid, stack: s.stack }); t.seats[i] = null; }
  });
  for (const s of t.seats) if (s) { s.cards = []; s.inHand = false; s.folded = true; s.total = zero(s.stack); }
  t.board = []; t.phase = "waiting"; t.toAct = null;
  return gone;
}

/** A player leaves (or is removed) in the middle of a hand: they fold, unless they're already all in. */
export function forceFold(t, seat, rnd = randomInt) {
  const s = t.seats[seat];
  if (!s || !s.inHand || s.folded || s.allIn) return;
  if (t.toAct === seat) { act(t, seat, "fold", 0, rnd); return; }
  s.folded = true;
  if (live(t).length === 1) finish(t, false);
}
