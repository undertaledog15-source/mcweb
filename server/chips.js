// Free chips for the casino games (Blackjack, Texas Hold'em, Roulette).
// Chips are only ever won or lost at these tables. Nothing buys them, nothing cashes
// them out and nothing moves them between accounts. Every change is a row in the
// append-only chip_ledger, written in the same batch (one transaction) as the balance.
// `db` is a D1 database (or anything shaped like one: tests use node:sqlite).

export const START_CHIPS = 20_000;
export const REFILL_FLOOR = 2_000; // a refill only happens while the balance is under this
export const REFILL_CHIPS = 100;
export const REFILL_EVERY_MS = 15 * 60_000;
export const GAMES = ["blackjack", "holdem", "roulette"];

/**
 * How many chips a refill gives: 100 for each full 15 minutes since the clock last ticked,
 * never past the floor, and only while the balance is under it.
 * Returns { grant, refillAt } (the clock's new value).
 */
export function refillPlan(chips, refillAt, now) {
  if (chips >= REFILL_FLOOR) return { grant: 0, refillAt: now };
  const ticks = Math.floor((now - refillAt) / REFILL_EVERY_MS);
  if (ticks <= 0) return { grant: 0, refillAt };
  const room = REFILL_FLOOR - chips;
  const grant = Math.min(ticks * REFILL_CHIPS, room);
  // Reaching the floor stops the clock; it starts again the next time the balance drops under it.
  return { grant, refillAt: grant === room ? now : refillAt + ticks * REFILL_EVERY_MS };
}

/** When the next refill lands (ms), or null when the balance is at or above the floor. */
export function nextRefill(chips, refillAt, now) {
  if (chips >= REFILL_FLOOR) return null;
  return refillAt + (Math.floor(Math.max(0, now - refillAt) / REFILL_EVERY_MS) + 1) * REFILL_EVERY_MS;
}

const ledgerFor = (db, uid, game, delta, reason, now) => db.prepare(
  "INSERT INTO chip_ledger (user_id, game, delta, reason, balance, at) "
  + "SELECT ?, ?, ?, ?, chips, ? FROM chip_balances WHERE user_id = ? AND changes() > 0").bind(uid, game, delta, reason, now, uid);

/** The player's balance (creating it on the first visit, applying any refill that is due). */
export async function wallet(db, uid, now) {
  const made = await db.batch([
    db.prepare("INSERT OR IGNORE INTO chip_balances (user_id, chips, refill_at, created) VALUES (?, ?, ?, ?)").bind(uid, START_CHIPS, now, now),
    db.prepare("INSERT INTO chip_ledger (user_id, game, delta, reason, balance, at) SELECT ?, 'casino', ?, 'start', ?, ? WHERE changes() > 0")
      .bind(uid, START_CHIPS, START_CHIPS, now),
  ]);
  void made;
  let row = await db.prepare("SELECT chips, refill_at FROM chip_balances WHERE user_id = ?").bind(uid).first();
  const plan = refillPlan(row.chips, row.refill_at, now);
  if (plan.grant > 0) {
    const done = await db.batch([
      db.prepare("UPDATE chip_balances SET chips = chips + ?, refill_at = ? WHERE user_id = ? AND refill_at = ? AND chips < ? AND chips + ? <= ?")
        .bind(plan.grant, plan.refillAt, uid, row.refill_at, REFILL_FLOOR, plan.grant, REFILL_FLOOR),
      ledgerFor(db, uid, "casino", plan.grant, "refill", now),
    ]);
    void done;
    row = await db.prepare("SELECT chips, refill_at FROM chip_balances WHERE user_id = ?").bind(uid).first();
  } else if (row.chips >= REFILL_FLOOR && row.refill_at !== now && now - row.refill_at > REFILL_EVERY_MS) {
    // (the clock only runs while under the floor)
    await db.prepare("UPDATE chip_balances SET refill_at = ? WHERE user_id = ? AND chips >= ?").bind(now, uid, REFILL_FLOOR).run();
    row.refill_at = now;
  }
  return { chips: row.chips, floor: REFILL_FLOOR, refillChips: REFILL_CHIPS, everyMs: REFILL_EVERY_MS, next: nextRefill(row.chips, row.refill_at, now) };
}

/** Takes chips (a bet, a buy-in). { ok: false } if the balance is short; it never goes below 0. */
export async function debit(db, uid, amount, game, reason, now) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return { ok: false, error: "bad amount" };
  const res = await db.batch([
    db.prepare("UPDATE chip_balances SET chips = chips - ?, refill_at = CASE WHEN chips >= ? AND chips - ? < ? THEN ? ELSE refill_at END "
      + "WHERE user_id = ? AND chips >= ?").bind(amount, REFILL_FLOOR, amount, REFILL_FLOOR, now, uid, amount),
    ledgerFor(db, uid, game, -amount, reason, now),
    db.prepare("SELECT chips FROM chip_balances WHERE user_id = ?").bind(uid),
  ]);
  return { ok: (res[0].meta?.changes || 0) === 1, chips: res[2].results[0]?.chips ?? null };
}

/** Gives chips back (winnings, a refunded bet, a cash-out). */
export async function credit(db, uid, amount, game, reason, now, maxBalance = null) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return { ok: amount === 0 };
  const res = await db.batch([
    db.prepare("UPDATE chip_balances SET chips = chips + ? WHERE user_id = ? AND (? IS NULL OR chips <= ? - ?)").bind(amount, uid, maxBalance, maxBalance, amount),
    ledgerFor(db, uid, game, amount, reason, now),
    db.prepare("SELECT chips FROM chip_balances WHERE user_id = ?").bind(uid),
  ]);
  return { ok: (res[0].meta?.changes || 0) === 1, chips: res[2].results[0]?.chips ?? null };
}

/** Several credits in one transaction: [{ uid, amount, game, reason }]. */
export async function creditMany(db, list, now) {
  const steps = [];
  for (const e of list) {
    if (!(e.amount > 0)) continue;
    steps.push(db.prepare("UPDATE chip_balances SET chips = chips + ? WHERE user_id = ?").bind(e.amount, e.uid), ledgerFor(db, e.uid, e.game, e.amount, e.reason, now));
  }
  if (steps.length) await db.batch(steps);
}

/**
 * One finished round, for the leaderboards: `net` is chips won minus chips staked.
 * `streak`: "win" adds one, "loss" resets, "push" leaves it.
 */
export async function recordResult(db, uid, game, { net, streak }, now) {
  const win = streak === "win" ? 1 : 0;
  const bestWin = Math.max(0, net);
  const first = streak === "win" ? 1 : 0;
  await db.prepare("INSERT INTO casino_stats (user_id, game, hands, wins, net, best_win, best_at, streak, best_streak, updated) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?) "
    + "ON CONFLICT (game, user_id) DO UPDATE SET hands = hands + 1, wins = wins + excluded.wins, net = net + excluded.net, "
    + "best_at = CASE WHEN excluded.best_win > best_win THEN excluded.best_at ELSE best_at END, best_win = MAX(best_win, excluded.best_win), "
    + "streak = CASE ? WHEN 'win' THEN streak + 1 WHEN 'loss' THEN 0 ELSE streak END, "
    + "best_streak = MAX(best_streak, CASE ? WHEN 'win' THEN streak + 1 ELSE 0 END), updated = excluded.updated")
    .bind(uid, game, win, net, bestWin, bestWin > 0 ? now : 0, first, first, now, streak, streak).run();
  return db.prepare("SELECT hands, wins, net, best_win, streak, best_streak FROM casino_stats WHERE game = ? AND user_id = ?").bind(game, uid).first();
}

// A prefix keeps SQLite's INTEGER affinity from rounding these decimal values.
export async function recordUnlimitedResult(db, uid, game, { net, streak }, now) {
  const win = Number(streak === "win");
  const read = (value) => typeof value === "string" && value.startsWith("@") ? BigInt(value.slice(1)) : BigInt(value ?? 0);
  const best = net > 0n ? net : 0n;
  for (;;) {
    const row = await db.prepare("SELECT net, best_win FROM casino_stats WHERE game = ? AND user_id = ?").bind(game, uid).first();
    const nextNet = "@" + (read(row?.net) + net);
    const previousBest = read(row?.best_win);
    const nextBest = "@" + (best > previousBest ? best : previousBest);
    const result = await db.prepare(`INSERT INTO casino_stats
      (user_id, game, hands, wins, net, best_win, best_at, updated)
      VALUES (?, ?, 1, ?, ?, ?, ?, ?)
      ON CONFLICT (game, user_id) DO UPDATE SET hands = hands + 1, wins = wins + excluded.wins,
        net = excluded.net, best_win = excluded.best_win, best_at = CASE WHEN ? THEN excluded.best_at ELSE best_at END,
        updated = excluded.updated WHERE net = ? AND best_win = ?`)
      .bind(uid, game, win, nextNet, nextBest, best > 0n ? now : 0, now, Number(best > previousBest), row?.net ?? null, row?.best_win ?? null).run();
    if (result.meta.changes) return;
  }
}

/** Unlocks achievements (only ones that exist for the game). Returns the new ones: [{ id, name, descr }]. */
export async function unlockAch(db, uid, game, ids, now) {
  const want = [...new Set(ids)];
  if (!want.length) return [];
  const have = new Set((await db.prepare("SELECT ach FROM unlocks WHERE user_id = ? AND game = ?").bind(uid, game).all()).results.map((r) => r.ach));
  const fresh = want.filter((id) => !have.has(id));
  if (!fresh.length) return [];
  const defs = (await db.prepare(`SELECT id, name, descr, icon FROM achievements WHERE game = ? AND id IN (${fresh.map(() => "?").join(",")})`).bind(game, ...fresh).all()).results;
  if (!defs.length) return [];
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO play_stats (user_id, game, first, last, total_ms, launches) VALUES (?, ?, ?, ?, 0, 0)").bind(uid, game, now, now),
    ...defs.map((d) => db.prepare("INSERT OR IGNORE INTO unlocks (user_id, game, ach, at) VALUES (?, ?, ?, ?)").bind(uid, game, d.id, now)),
  ]);
  return defs;
}

// ---- leaderboards (read by the API route in server/casino.js) ----
export const BOARDS = {
  best: { col: "best_win", label: "Biggest win" },
  net: { col: "net", label: "Total winnings" },
  wins: { col: "wins", label: "Rounds won" },
  chips: { label: "Chips" },
};
