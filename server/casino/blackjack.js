// Blackjack rules: pure state, no I/O. The table room (rt/tables.js) calls check() to
// learn what an action costs, takes the chips from the player's wallet, then apply()s it.
//
// House rules (the usual ones): six decks, dealer stands on every 17, blackjack pays 3:2,
// insurance pays 2:1, double on any first two cards (also after a split), split any two
// cards of the same value up to four hands, split aces get one card each and no more.
import { randomInt, rankOf, shuffle, freshDeck } from "./cards.js";

export const DECKS = 6;
export const MAX_SEATS = 5;
export const MAX_HANDS = 4;
export const RESHUFFLE_BELOW = Math.floor(DECKS * 52 * 0.25);

/** Card value for blackjack: aces 11 (reduced later), faces 10. */
export const pips = (card) => { const r = rankOf(card); return r === 12 ? 11 : r >= 8 ? 10 : r + 2; };

export function handValue(cards) {
  let total = 0, aces = 0;
  for (const c of cards) { total += pips(c); if (rankOf(c) === 12) aces++; }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return { total, soft: aces > 0 };
}

export const newShoe = (rnd = randomInt) => {
  const shoe = [];
  for (let i = 0; i < DECKS; i++) shoe.push(...freshDeck());
  return shuffle(shoe, rnd);
};

export function newTable(rnd = randomInt) {
  return { phase: "betting", shoe: newShoe(rnd), dealer: [], hole: false, seats: Array(MAX_SEATS).fill(null), turn: null, round: 0 };
}

export const newSeat = (uid, name) => ({ uid, name, bet: 0, hands: [], insurance: 0, insured: null, idle: 0, away: false });
export const newHand = (cards, bet, extra = {}) => ({ cards, bet, done: false, doubled: false, split: false, ...extra });
export const insuranceCost = (bet) => typeof bet === "bigint" ? bet / 2n : bet / 2;

export function draw(t, rnd = randomInt) {
  if (!t.shoe.length) t.shoe = newShoe(rnd);
  return t.shoe.pop();
}

export const isNatural = (hand) => !hand.split && hand.cards.length === 2 && handValue(hand.cards).total === 21;
export const dealerNatural = (t) => t.dealer.length === 2 && handValue(t.dealer).total === 21;

const seatsWithBets = (t) => t.seats.map((s, i) => (s && s.bet > 0 ? i : -1)).filter((i) => i >= 0);

/** Starts a round for everyone who has bet: reshuffles if the shoe is low, deals two cards each. */
export function deal(t, rnd = randomInt) {
  const active = seatsWithBets(t);
  if (!active.length) return false;
  if (t.shoe.length < RESHUFFLE_BELOW) { t.shoe = newShoe(rnd); t.reshuffled = true; } else t.reshuffled = false;
  t.round++;
  t.dealer = [];
  t.hole = true;
  for (const s of t.seats) if (s) { s.hands = []; s.insurance = 0; s.insured = null; }
  for (const i of active) t.seats[i].hands = [newHand([], t.seats[i].bet)];
  for (let pass = 0; pass < 2; pass++) {
    for (const i of active) t.seats[i].hands[0].cards.push(draw(t, rnd));
    t.dealer.push(draw(t, rnd));
  }
  t.turn = null;
  t.phase = pips(t.dealer[0]) === 11 ? "insurance" : "player";
  if (t.phase === "player") afterInsurance(t);
  return true;
}

/** After the insurance step: the dealer peeks on an ace or a ten; then play starts. */
export function afterInsurance(t) {
  const up = pips(t.dealer[0]);
  if ((up === 11 || up === 10) && dealerNatural(t)) {
    t.hole = false;
    t.phase = "done";
    for (const s of t.seats) for (const h of s?.hands || []) h.done = true;
    return;
  }
  t.phase = "player";
  t.turn = null;
  nextTurn(t);
}

/** Moves play to the next hand that still needs a decision, or to the dealer. */
export function nextTurn(t) {
  for (let i = 0; i < t.seats.length; i++) {
    const s = t.seats[i];
    if (!s) continue;
    for (let j = 0; j < s.hands.length; j++) {
      const h = s.hands[j];
      if (h.done) continue;
      if (isNatural(h) || handValue(h.cards).total >= 21) { h.done = true; continue; }
      t.turn = { seat: i, hand: j };
      return true;
    }
  }
  t.turn = null;
  t.phase = "dealer";
  return false;
}

export function canSplit(s, h) {
  if (h.cards.length !== 2 || s.hands.length >= MAX_HANDS) return false;
  return pips(h.cards[0]) === pips(h.cards[1]);
}

/** What an action by `seat` costs, or { error }. Doesn't change anything. */
export function check(t, seat, action) {
  const s = t.seats[seat];
  if (!s) return { error: "You aren't seated." };
  if (action === "insure") {
    if (t.phase !== "insurance") return { error: "Insurance isn't offered right now." };
    if (!s.hands.length) return { error: "You aren't in this round." };
    if (s.insured !== null) return { error: "You already answered." };
    return { cost: insuranceCost(s.bet) };
  }
  if (action === "decline") {
    if (t.phase !== "insurance" || !s.hands.length || s.insured !== null) return { error: "Nothing to decline." };
    return { cost: 0 };
  }
  if (t.phase !== "player" || !t.turn || t.turn.seat !== seat) return { error: "It isn't your turn." };
  const h = s.hands[t.turn.hand];
  if (action === "hit" || action === "stand") return { cost: 0 };
  if (action === "double") {
    if (h.cards.length !== 2) return { error: "You can only double on your first two cards." };
    return { cost: h.bet };
  }
  if (action === "split") {
    if (!canSplit(s, h)) return { error: "You can't split this hand." };
    return { cost: h.bet };
  }
  return { error: "Unknown action." };
}

/** Does it. Call check() first and take the chips it names. */
export function apply(t, seat, action, rnd = randomInt) {
  const s = t.seats[seat];
  if (action === "insure" || action === "decline") {
    s.insured = action === "insure";
    if (s.insured) s.insurance = insuranceCost(s.bet);
    const waiting = t.seats.some((x) => x && x.hands.length && x.insured === null && !x.away);
    if (!waiting) afterInsurance(t);
    return;
  }
  const hand = s.hands[t.turn.hand];
  if (action === "hit") {
    hand.cards.push(draw(t, rnd));
    if (handValue(hand.cards).total >= 21) hand.done = true;
  } else if (action === "stand") {
    hand.done = true;
  } else if (action === "double") {
    hand.bet *= typeof hand.bet === "bigint" ? 2n : 2;
    hand.doubled = true;
    hand.cards.push(draw(t, rnd));
    hand.done = true;
  } else if (action === "split") {
    const aces = rankOf(hand.cards[0]) === 12;
    const second = newHand([hand.cards.pop()], hand.bet, { split: true });
    hand.split = true;
    s.hands.splice(t.turn.hand + 1, 0, second);
    hand.cards.push(draw(t, rnd));
    second.cards.push(draw(t, rnd));
    if (aces) { hand.done = true; second.done = true; }
    else for (const x of [hand, second]) if (handValue(x.cards).total === 21) x.done = true;
  }
  if (hand.done) nextTurn(t);
}

/** Someone's turn timed out (or they left): stand every hand they still have. */
export function standAll(t, seat) {
  const s = t.seats[seat];
  if (!s) return;
  for (const h of s.hands) h.done = true;
  if (t.phase === "insurance" && s.insured === null) { s.insured = false; if (!t.seats.some((x) => x && x.hands.length && x.insured === null && !x.away)) afterInsurance(t); }
  else if (t.phase === "player") nextTurn(t);
}

/** One step of the dealer's turn: turn the hole card, then draw until 17. Returns true while more steps remain. */
export function dealerStep(t, rnd = randomInt) {
  if (t.phase !== "dealer") return false;
  if (t.hole) t.hole = false;
  else if (needsDraw(t)) t.dealer.push(draw(t, rnd));
  if (needsDraw(t)) return true;
  t.phase = "done";
  return false;
}
function needsDraw(t) {
  if (!t.seats.some((s) => s?.hands.some((h) => !isNatural(h) && handValue(h.cards).total <= 21))) return false;
  return handValue(t.dealer).total < 17;
}

/**
 * Results of a finished round: per seat, every hand's outcome and the chips paid back
 * (the stake plus winnings; 0 for a loss, the stake alone for a push).
 */
export function settle(t) {
  const dealer = handValue(t.dealer).total;
  const dBJ = dealerNatural(t);
  const out = [];
  t.seats.forEach((s, seat) => {
    if (!s || !s.hands.length) return;
    const big = typeof s.hands[0].bet === "bigint";
    const zero = big ? 0n : 0;
    let staked = zero, back = zero;
    const hands = s.hands.map((h) => {
      const v = handValue(h.cards).total;
      let outcome, pay;
      if (v > 21) { outcome = "bust"; pay = zero; }
      else if (isNatural(h)) { if (dBJ) { outcome = "push"; pay = h.bet; } else { outcome = "blackjack"; pay = h.bet + (big ? (h.bet * 3n) / 2n : (h.bet * 3) / 2); } }
      else if (dBJ) { outcome = "lose"; pay = zero; }
      else if (dealer > 21 || v > dealer) { outcome = "win"; pay = h.bet * (big ? 2n : 2); }
      else if (v === dealer) { outcome = "push"; pay = h.bet; }
      else { outcome = "lose"; pay = zero; }
      staked += h.bet; back += pay;
      return { outcome, bet: h.bet, pay, total: v };
    });
    const insurance = s.insurance || zero;
    const insPay = insurance && dBJ ? insurance * (big ? 3n : 3) : zero;
    staked += insurance; back += insPay;
    out.push({ seat, uid: s.uid, hands, insurance: s.insurance, insurancePay: insPay, staked, back, net: back - staked,
      wins: hands.filter((h) => h.outcome === "win" || h.outcome === "blackjack").length,
      blackjack: hands.some((h) => h.outcome === "blackjack") });
  });
  return out;
}
