import assert from "node:assert/strict";
import test from "node:test";
import { REFILL_CHIPS, REFILL_EVERY_MS, REFILL_FLOOR, START_CHIPS, credit, creditMany, debit, nextRefill, recordResult, refillPlan, unlockAch, wallet } from "../server/chips.js";
import { testDb } from "./casino-d1.mjs";

const T0 = 1_800_000_000_000;
const MIN = 60_000;

test("a new player starts with the configured chips and a ledger row", async () => {
  const db = testDb();
  const w = await wallet(db, 7, T0);
  assert.equal(w.chips, START_CHIPS);
  assert.equal(w.next, null);
  const rows = db.raw.prepare("SELECT * FROM chip_ledger WHERE user_id = 7").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reason, "start");
  // Visiting again doesn't start another balance.
  await wallet(db, 7, T0 + 1000);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM chip_ledger WHERE user_id = 7").get().n, 1);
});

test("refill plan: 100 per full 15 minutes, only under the floor, never past it", () => {
  assert.deepEqual(refillPlan(5000, T0, T0 + 99 * REFILL_EVERY_MS).grant, 0, "at or over the floor: nothing");
  assert.equal(refillPlan(1000, T0, T0 + 14 * MIN).grant, 0);
  assert.equal(refillPlan(1000, T0, T0 + 15 * MIN).grant, 100);
  assert.equal(refillPlan(1000, T0, T0 + 44 * MIN).grant, 200);
  assert.equal(refillPlan(1000, T0, T0 + 44 * MIN).refillAt, T0 + 30 * MIN, "the leftover minutes keep counting");
  // A long wait stops at the floor.
  const long = refillPlan(1000, T0, T0 + 1000 * REFILL_EVERY_MS);
  assert.equal(long.grant, REFILL_FLOOR - 1000);
  assert.equal(refillPlan(1950, T0, T0 + 15 * MIN).grant, 50);
  assert.equal(nextRefill(1000, T0, T0 + 20 * MIN), T0 + 30 * MIN);
  assert.equal(nextRefill(2000, T0, T0), null);
});

test("going broke means a short wait, not endless chips", async () => {
  const db = testDb();
  await wallet(db, 1, T0);
  assert.equal((await debit(db, 1, START_CHIPS, "blackjack", "bet", T0)).ok, true);
  assert.equal((await wallet(db, 1, T0 + 10 * MIN)).chips, 0, "not yet");
  let w = await wallet(db, 1, T0 + 15 * MIN);
  assert.equal(w.chips, 100);
  assert.equal(w.next, T0 + 30 * MIN);
  w = await wallet(db, 1, T0 + 15 * MIN + 1);
  assert.equal(w.chips, 100, "no double refill for the same 15 minutes");
  w = await wallet(db, 1, T0 + 24 * 60 * MIN);
  assert.equal(w.chips, REFILL_FLOOR, "caps at the floor");
  assert.equal(w.next, null);
  w = await wallet(db, 1, T0 + 48 * 60 * MIN);
  assert.equal(w.chips, REFILL_FLOOR, "stays put once at the floor");
});

test("the refill clock starts when the balance drops under the floor, not before", async () => {
  const db = testDb();
  await wallet(db, 1, T0);
  // The balance stays above the floor for a week, then drops below it.
  const later = T0 + 7 * 24 * 60 * MIN;
  await debit(db, 1, START_CHIPS - 1000, "roulette", "bet", later); // 1,000 left: under the floor now
  const w = await wallet(db, 1, later + MIN);
  assert.equal(w.chips, 1000, "no refill banked from the week it was above the floor");
  assert.equal((await wallet(db, 1, later + 15 * MIN)).chips, 1100);
});

test("a balance never goes negative and a failed bet leaves no ledger row", async () => {
  const db = testDb();
  await wallet(db, 1, T0);
  const before = db.raw.prepare("SELECT COUNT(*) AS n FROM chip_ledger").get().n;
  assert.equal((await debit(db, 1, START_CHIPS + 1, "blackjack", "bet", T0)).ok, false);
  assert.equal((await debit(db, 1, -5, "blackjack", "bet", T0)).ok, false);
  assert.equal((await debit(db, 1, 0, "blackjack", "bet", T0)).ok, false);
  assert.equal((await debit(db, 99, 10, "blackjack", "bet", T0)).ok, false, "no balance yet");
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM chip_ledger").get().n, before);
  assert.equal((await wallet(db, 1, T0)).chips, START_CHIPS);
  assert.throws(() => db.raw.prepare("UPDATE chip_balances SET chips = -1 WHERE user_id = 1").run(), /CHECK/);
});

test("two bets at once can't spend the same chips twice", async () => {
  const db = testDb();
  await wallet(db, 1, T0);
  const bet = START_CHIPS - 4000;
  const results = await Promise.all([debit(db, 1, bet, "holdem", "buy-in", T0), debit(db, 1, bet, "holdem", "buy-in", T0)]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal((await wallet(db, 1, T0)).chips, 4000);
});

test("every change is in the ledger and the ledger can't be edited", async () => {
  const db = testDb();
  await wallet(db, 1, T0);
  await debit(db, 1, 500, "blackjack", "bet", T0 + 1);
  await credit(db, 1, 1250, "blackjack", "payout", T0 + 2);
  await creditMany(db, [{ uid: 1, amount: 50, game: "roulette", reason: "payout" }, { uid: 1, amount: 0, game: "roulette", reason: "x" }], T0 + 3);
  const rows = db.raw.prepare("SELECT delta, balance, reason FROM chip_ledger WHERE user_id = 1 ORDER BY id").all();
  assert.deepEqual(rows.map((r) => r.delta), [START_CHIPS, -500, 1250, 50]);
  assert.deepEqual(rows.map((r) => r.balance), [START_CHIPS, START_CHIPS - 500, START_CHIPS + 750, START_CHIPS + 800]);
  assert.equal((await wallet(db, 1, T0 + 4)).chips, START_CHIPS + 800);
  assert.throws(() => db.raw.prepare("UPDATE chip_ledger SET delta = 1").run(), /append-only/);
  assert.throws(() => db.raw.prepare("DELETE FROM chip_ledger").run(), /append-only/);
});

test("results build the leaderboard numbers and streaks", async () => {
  const db = testDb();
  let s = await recordResult(db, 1, "blackjack", { net: 100, streak: "win" }, T0);
  assert.deepEqual([s.hands, s.wins, s.net, s.best_win, s.streak], [1, 1, 100, 100, 1]);
  s = await recordResult(db, 1, "blackjack", { net: 0, streak: "push" }, T0 + 1);
  assert.equal(s.streak, 1, "a push doesn't break a streak");
  s = await recordResult(db, 1, "blackjack", { net: 400, streak: "win" }, T0 + 2);
  assert.deepEqual([s.hands, s.wins, s.net, s.best_win, s.streak, s.best_streak], [3, 2, 500, 400, 2, 2]);
  s = await recordResult(db, 1, "blackjack", { net: -300, streak: "loss" }, T0 + 3);
  assert.deepEqual([s.net, s.best_win, s.streak, s.best_streak], [200, 400, 0, 2]);
});

test("achievements unlock once, and only ones that exist", async () => {
  const db = testDb();
  const first = await unlockAch(db, 1, "blackjack", ["BJ_FIRST", "NOT_REAL"], T0);
  assert.deepEqual(first.map((a) => a.id), ["BJ_FIRST"]);
  assert.deepEqual(await unlockAch(db, 1, "blackjack", ["BJ_FIRST"], T0 + 1), []);
});

test("the three games are registered closed to everyone but admins", () => {
  const db = testDb();
  const rows = db.raw.prepare("SELECT id, path, open_to_all FROM games ORDER BY id").all();
  assert.deepEqual(rows.map((r) => r.id), ["blackjack", "holdem", "roulette"]);
  assert.ok(rows.every((r) => r.open_to_all === 0 && r.path === `/games/${r.id}/`));
  assert.ok(REFILL_CHIPS === 100);
});
