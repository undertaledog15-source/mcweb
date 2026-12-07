// European roulette (one zero): the wheel, every standard bet and what it pays.
// A bet is named by a key: "s:17" (straight), "sp:17-20" (split), "st:13-14-15" (street),
// "c:1-2-4-5" (corner), "sl:1-2-3-4-5-6" (six line), "tr:0-1-2" (trio), "fr:0-1-2-3" (first four),
// "col:1".."col:3", "doz:1".."doz:3", "red", "black", "even", "odd", "low", "high".
import { randomInt } from "./cards.js";

// The wheel's pockets in order around it (the client draws them the same way).
export const WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
export const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const colorOf = (n) => (n === 0 ? "green" : REDS.has(n) ? "red" : "black");
export const spin = (rnd = randomInt) => WHEEL[rnd(WHEEL.length)];

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// The cloth: column c (0-2) of row r (0-11) holds 3r + c + 1.
const at = (r, c) => 3 * r + c + 1;

/** Every bet the table accepts: key -> { type, nums, pays (to 1) }. */
export const BETS = (() => {
  const m = new Map();
  const add = (key, type, nums, pays) => m.set(key, { key, type, nums, pays });
  for (const n of range(0, 36)) add(`s:${n}`, "straight", [n], 35);
  for (let r = 0; r < 12; r++) for (let c = 0; c < 3; c++) {
    if (c < 2) add(`sp:${at(r, c)}-${at(r, c + 1)}`, "split", [at(r, c), at(r, c + 1)], 17);
    if (r < 11) add(`sp:${at(r, c)}-${at(r + 1, c)}`, "split", [at(r, c), at(r + 1, c)], 17);
    if (r < 11 && c < 2) add(`c:${at(r, 0) + c}-${at(r, 0) + c + 1}-${at(r + 1, 0) + c}-${at(r + 1, 0) + c + 1}`, "corner", [at(r, c), at(r, c + 1), at(r + 1, c), at(r + 1, c + 1)], 8);
  }
  for (let r = 0; r < 12; r++) add(`st:${at(r, 0)}-${at(r, 1)}-${at(r, 2)}`, "street", [at(r, 0), at(r, 1), at(r, 2)], 11);
  for (let r = 0; r < 11; r++) add(`sl:${range(at(r, 0), at(r + 1, 2)).join("-")}`, "sixline", range(at(r, 0), at(r + 1, 2)), 5);
  // zero splits and trios as on a real layout
  add("sp:0-1", "split", [0, 1], 17); add("sp:0-2", "split", [0, 2], 17); add("sp:0-3", "split", [0, 3], 17);
  add("tr:0-1-2", "trio", [0, 1, 2], 11); add("tr:0-2-3", "trio", [0, 2, 3], 11);
  add("fr:0-1-2-3", "firstfour", [0, 1, 2, 3], 8);
  for (let c = 1; c <= 3; c++) add(`col:${c}`, "column", range(1, 36).filter((n) => (n - 1) % 3 === c - 1), 2);
  for (let d = 1; d <= 3; d++) add(`doz:${d}`, "dozen", range(12 * d - 11, 12 * d), 2);
  add("red", "even-money", range(1, 36).filter((n) => REDS.has(n)), 1);
  add("black", "even-money", range(1, 36).filter((n) => !REDS.has(n)), 1);
  add("even", "even-money", range(1, 36).filter((n) => n % 2 === 0), 1);
  add("odd", "even-money", range(1, 36).filter((n) => n % 2 === 1), 1);
  add("low", "even-money", range(1, 18), 1);
  add("high", "even-money", range(19, 36), 1);
  return m;
})();

/** Chips returned for a bet on `key` when `n` comes up: the stake plus winnings, or 0. */
export function payout(key, stake, n) {
  const b = BETS.get(key);
  const big = typeof stake === "bigint";
  if (!b || !b.nums.includes(n)) return big ? 0n : 0;
  return stake + stake * (big ? BigInt(b.pays) : b.pays);
}

/** Settles one player's bets: [{ key, stake }] -> { staked, back, net, wins }. */
export function settle(bets, n) {
  const zero = typeof bets[0]?.stake === "bigint" ? 0n : 0;
  let staked = zero, back = zero, wins = 0;
  for (const { key, stake } of bets) {
    staked += stake;
    const p = payout(key, stake, n);
    back += p;
    if (p) wins++;
  }
  return { staked, back, net: back - staked, wins };
}
