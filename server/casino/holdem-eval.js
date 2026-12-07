// Texas Hold'em hand ranking and pot splitting.
// A score is one integer: category in the top bits, then up to five rank values, so a
// bigger score always beats a smaller one and equal scores split the pot.
import { rankOf, suitOf } from "./cards.js";

export const CATEGORY = ["High card", "Pair", "Two pair", "Three of a kind", "Straight", "Flush", "Full house", "Four of a kind", "Straight flush"];

const pack = (cat, ...ranks) => {
  let s = cat;
  for (let i = 0; i < 5; i++) s = s * 13 + (ranks[i] ?? 0);
  return s;
};

/** Score of exactly five cards. */
export function score5(cards) {
  const r = cards.map(rankOf).sort((a, b) => b - a);
  const flush = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  const counts = new Map();
  for (const x of r) counts.set(x, (counts.get(x) || 0) + 1);
  // Highest straight card; the wheel (A-2-3-4-5) counts as a five-high straight.
  let straight = -1;
  if (counts.size === 5) {
    if (r[0] - r[4] === 4) straight = r[0];
    else if (r[0] === 12 && r[1] === 3 && r[4] === 0) straight = 3;
  }
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const shape = groups.map((g) => g[1]).join("");
  const byGroup = groups.map((g) => g[0]);
  if (straight >= 0 && flush) return pack(8, straight);
  if (shape === "41") return pack(7, ...byGroup);
  if (shape === "32") return pack(6, ...byGroup);
  if (flush) return pack(5, ...r);
  if (straight >= 0) return pack(4, straight);
  if (shape === "311") return pack(3, ...byGroup);
  if (shape === "221") return pack(2, ...byGroup);
  if (shape === "2111") return pack(1, ...byGroup);
  return pack(0, ...r);
}

/** Best five-card score out of 5 to 7 cards. */
export function bestScore(cards) {
  const n = cards.length;
  if (n < 5 || n > 7) throw new RangeError("need 5 to 7 cards");
  let best = -1;
  for (let a = 0; a < n - 4; a++) for (let b = a + 1; b < n - 3; b++) for (let c = b + 1; c < n - 2; c++)
    for (let d = c + 1; d < n - 1; d++) for (let e = d + 1; e < n; e++) {
      const s = score5([cards[a], cards[b], cards[c], cards[d], cards[e]]);
      if (s > best) best = s;
    }
  return best;
}

export const categoryOf = (score) => Math.floor(score / 13 ** 5);
export const describe = (score) => CATEGORY[categoryOf(score)];

/**
 * Splits chips into a main pot and side pots.
 * `players`: [{ id, total, folded }] with total = everything that player put in this hand.
 * Folded players' chips stay in the pots but they can't win them.
 * Returns [{ amount, eligible: [ids] }] in order, main pot first.
 */
export function buildPots(players) {
  const levels = [...new Set(players.filter((p) => p.total > 0 && !p.folded).map((p) => p.total))].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const pots = [];
  const min = (a, b) => a < b ? a : b;
  const zero = typeof players[0]?.total === "bigint" ? 0n : 0;
  let prev = zero;
  for (const level of levels) {
    let amount = zero;
    for (const p of players) amount += min(p.total, level) - min(p.total, prev);
    const eligible = players.filter((p) => !p.folded && p.total >= level).map((p) => p.id);
    if (amount > 0) pots.push({ amount, eligible });
    prev = level;
  }
  // Chips from folded players above the highest live total (can't happen in a legal hand, but never lose chips).
  let rest = zero;
  for (const p of players) if (p.total > prev) rest += p.total - prev;
  if (rest > 0 && pots.length) pots[pots.length - 1].amount += rest;
  // Merge neighbours with the same eligible players (a folded player's chips don't make a new pot).
  const merged = [];
  for (const pot of pots) {
    const last = merged[merged.length - 1];
    if (last && last.eligible.length === pot.eligible.length && last.eligible.every((id, i) => id === pot.eligible[i])) last.amount += pot.amount;
    else merged.push({ amount: pot.amount, eligible: [...pot.eligible] });
  }
  return merged;
}

/**
 * Pays out pots. `scores`: { id: score } for players still in; `order`: ids by seat order
 * starting left of the button (odd chips go to the first winner in that order).
 * Returns { id: chipsWon } and the per-pot detail.
 */
export function awardPots(pots, scores, order) {
  const won = {};
  const detail = [];
  for (const pot of pots) {
    const live = pot.eligible.filter((id) => scores[id] !== undefined);
    if (!live.length) continue;
    const top = Math.max(...live.map((id) => scores[id]));
    const winners = order.filter((id) => live.includes(id) && scores[id] === top);
    const big = typeof pot.amount === "bigint";
    const count = big ? BigInt(winners.length) : winners.length;
    const share = big ? pot.amount / count : Math.floor(pot.amount / count);
    const zero = big ? 0n : 0, one = big ? 1n : 1;
    let odd = pot.amount - share * count;
    for (const id of winners) {
      const x = share + (odd > 0 ? one : zero);
      if (odd > 0) odd--;
      won[id] = (won[id] || zero) + x;
    }
    detail.push({ amount: pot.amount, winners });
  }
  return { won, detail };
}

const RANK_NAME = ["Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Jack", "Queen", "King", "Ace"];
const RANK_PLURAL = ["Twos", "Threes", "Fours", "Fives", "Sixes", "Sevens", "Eights", "Nines", "Tens", "Jacks", "Queens", "Kings", "Aces"];

/**
 * A plain-words reading of a player's own hand, for the player only:
 * { name, tier (0 weak .. 4 monster), label (Weak, Fair, Good, Strong, Monster) }.
 * Takes 2 cards (before the flop) or 5 to 7 (hole cards plus board).
 */
export function handInfo(cards) {
  const LABEL = ["Weak", "Fair", "Good", "Strong", "Monster"];
  if (cards.length === 2) {
    const [a, b] = cards.map(rankOf).sort((x, y) => y - x);
    const suited = suitOf(cards[0]) === suitOf(cards[1]);
    let name, tier;
    if (a === b) { name = `Pocket ${RANK_PLURAL[a]}`; tier = a >= 8 ? 3 : a >= 4 ? 2 : 1; }
    else {
      name = `${RANK_NAME[a]}-${RANK_NAME[b]}${suited ? " suited" : ""}`;
      tier = a >= 11 && b >= 10 ? 3 : (a >= 9 && b >= 8) || (suited && a - b === 1 && b >= 3) || (a === 12) ? 2 : suited || a - b <= 2 && b >= 4 ? 1 : 0;
    }
    return { name, tier, label: LABEL[tier] };
  }
  const s = bestScore(cards);
  const cat = categoryOf(s);
  const top = (k) => Math.floor(s / 13 ** (4 - k)) % 13; // k-th rank value packed after the category
  let name, tier;
  if (cat === 0) { name = `${RANK_NAME[top(0)]} high`; tier = 0; }
  else if (cat === 1) { name = `Pair of ${RANK_PLURAL[top(0)]}`; tier = top(0) >= 9 ? 2 : 1; }
  else if (cat === 2) { name = `Two pair, ${RANK_PLURAL[top(0)]} and ${RANK_PLURAL[top(1)]}`; tier = 2; }
  else if (cat === 3) { name = `Three ${RANK_PLURAL[top(0)]}`; tier = 2; }
  else if (cat === 4) { name = `Straight, ${RANK_NAME[top(0)]} high`; tier = 3; }
  else if (cat === 5) { name = `Flush, ${RANK_NAME[top(0)]} high`; tier = 3; }
  else if (cat === 6) { name = `Full house, ${RANK_PLURAL[top(0)]} over ${RANK_PLURAL[top(1)]}`; tier = 4; }
  else if (cat === 7) { name = `Four ${RANK_PLURAL[top(0)]}`; tier = 4; }
  else { name = top(0) === 12 ? "Royal flush" : `Straight flush, ${RANK_NAME[top(0)]} high`; tier = 4; }
  return { name, tier, label: LABEL[tier] };
}
