// Casino table rooms: one Durable Object per table ("blackjack:1", "holdem:2", "roulette:1").
// Everything is decided here, never in the browser: the shuffle, the deal, hidden cards, bet
// checks, timers and payouts. A browser only ever gets the view its seat may see.
// The Pages Function (functions/api/casino-ws.js) signs the player in and checks they may play;
// the hub passes the socket on with the player's id and name in headers.
import { DurableObject } from "cloudflare:workers";
import { credit, creditMany, debit, recordResult, recordUnlimitedResult, unlockAch, wallet } from "../server/chips.js";
import { tableOf } from "../server/casino/tables.js";
import { BlackjackRoom } from "./table-blackjack.js";
import { HoldemRoom } from "./table-holdem.js";
import { RouletteRoom } from "./table-roulette.js";

const ROOMS = { blackjack: BlackjackRoom, holdem: HoldemRoom, roulette: RouletteRoom };

export class Table extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"HEARTBEAT"}', '{"type":"PONG"}'));
    this.queue = Promise.resolve();
    this.room = null;
    ctx.blockConcurrencyWhile(async () => {
      this.name = (await ctx.storage.get("name")) || null;
      if (this.name) await this.open(this.name);
    });
  }

  async open(name) {
    const [game, n] = name.split(":");
    const cfg = tableOf(game, Number(n));
    if (!cfg || !ROOMS[game]) throw new Error("no such table");
    this.name = name;
    this.room = new ROOMS[game](this.host(game, cfg.unlimited), cfg);
    if (!cfg.unlimited && this.env.CASINO_RESET_EPOCH && await this.ctx.storage.get("resetEpoch") !== this.env.CASINO_RESET_EPOCH) {
      await this.ctx.storage.transaction(async (txn) => {
        await txn.delete("state");
        await txn.put("resetEpoch", this.env.CASINO_RESET_EPOCH);
      });
      await this.ctx.storage.deleteAlarm();
      for (const ws of this.ctx.getWebSockets()) ws.close(1012, "Casino reset");
      return;
    }
    await this.room.load(await this.ctx.storage.get("state"));
  }

  /** What a room needs from its table: sockets, chips, results, timers. */
  host(game, unlimited) {
    const self = this;
    return {
      game,
      now: () => Date.now(),
      db: this.env.DB,
      users: () => new Set(self.ctx.getWebSockets().map((ws) => self.info(ws).uid).filter(Boolean)),
      send(uid, msg) { const text = JSON.stringify(msg, (_, value) => typeof value === "bigint" ? value.toString() : value); for (const ws of self.ctx.getWebSockets("u" + uid)) { try { ws.send(text); } catch { /* closing */ } } },
      sendViews(view) { for (const uid of this.users()) this.send(uid, { t: "state", ...view(uid) }); },
      async save(state) { await self.ctx.storage.put("state", state); },
      async debit(uid, amount, reason) {
        if (unlimited) return (typeof amount === "bigint" || Number.isSafeInteger(amount)) && amount > 0;
        const r = await debit(self.env.DB, uid, amount, game, reason, Date.now());
        if (r.ok) this.send(uid, { t: "wallet", chips: r.chips });
        return r.ok;
      },
      async credit(uid, amount, reason) {
        if (unlimited) return;
        if (!(amount > 0)) return;
        const r = await credit(self.env.DB, uid, amount, game, reason, Date.now());
        if (r.ok) this.send(uid, { t: "wallet", chips: r.chips });
      },
      async creditMany(list) {
        if (unlimited) return;
        await creditMany(self.env.DB, list.map((e) => ({ ...e, game })), Date.now());
        for (const uid of new Set(list.filter((e) => e.amount > 0).map((e) => e.uid))) {
          const w = await wallet(self.env.DB, uid, Date.now());
          this.send(uid, { t: "wallet", chips: w.chips });
        }
      },
      async balance(uid) { return unlimited ? null : (await wallet(self.env.DB, uid, Date.now())).chips; },
      /** One finished round for a player: leaderboard numbers and achievements. */
      async result(uid, { net, streak }, earned) {
        try {
          const now = Date.now();
          if (unlimited) {
            await recordUnlimitedResult(self.env.DB, uid, `unlimited:${game}`, { net: BigInt(net), streak }, now);
            return;
          }
          const s = await recordResult(self.env.DB, uid, unlimited ? `unlimited:${game}` : game, { net, streak }, now);
          if (unlimited) return;
          const ids = earned(s);
          const fresh = await unlockAch(self.env.DB, uid, game, ids, now);
          if (fresh.length) this.send(uid, { t: "ach", list: fresh.map((a) => ({ id: a.id, name: a.name, descr: a.descr })) });
        } catch (e) { console.error("casino result", e?.stack || e); }
      },
    };
  }

  info(ws) { try { return ws.deserializeAttachment() || {}; } catch { return {}; } }
  inMaintenance() { return this.env.CASINO_MAINTENANCE === "1" && !this.room?.cfg.unlimited; }
  run(fn) {
    const p = this.queue.then(fn);
    this.queue = p.catch((e) => console.error("table error", this.name, e?.stack || e));
    return p;
  }
  async after() {
    if (!this.room) return;
    const wake = this.room.nextWake();
    if (wake) await this.ctx.storage.setAlarm(Math.max(wake, Date.now() + 30));
    else await this.ctx.storage.deleteAlarm();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/table\/(blackjack|holdem|roulette)\/(\d{1,2})\/(ws|info)$/);
    if (!m) return new Response("not found", { status: 404 });
    const name = `${m[1]}:${Number(m[2])}`;
    if (!tableOf(m[1], Number(m[2]))) return new Response("no such table", { status: 404 });
    if (!this.room) { await this.ctx.storage.put("name", name); await this.open(name); }
    if (this.inMaintenance()) return new Response("Casino maintenance", { status: 503 });
    if (m[3] === "info") return new Response(JSON.stringify(this.room.info()), { headers: { "content-type": "application/json" } });
    if (request.headers.get("upgrade") !== "websocket") return new Response("WebSocket only", { status: 426 });
    const uid = Number(request.headers.get("x-uid"));
    const nick = String(request.headers.get("x-name") || "").slice(0, 32);
    if (!Number.isInteger(uid) || uid < 1) return new Response("bad user", { status: 400 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], ["u" + uid]);
    pair[1].serializeAttachment({ uid, name: nick });
    await this.run(async () => {
      await this.room.connect(uid, nick);
      await this.after();
    });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > (this.room?.cfg.unlimited ? 1_048_576 : 2048)) return;
    let m;
    try { m = JSON.parse(message); } catch { return; }
    if (!m || typeof m !== "object" || typeof m.t !== "string") return;
    const { uid, name } = this.info(ws);
    if (!uid || !this.room || this.inMaintenance()) return;
    await this.run(async () => {
      await this.room.message(uid, name, m, (msg) => { try { ws.send(JSON.stringify(msg)); } catch { /* closing */ } });
      await this.after();
    });
  }

  async closed(ws) {
    const { uid } = this.info(ws);
    if (!uid || !this.room || this.inMaintenance()) return;
    await this.run(async () => {
      // (this socket is already gone from getWebSockets once closed; another tab of theirs may remain)
      if (!this.ctx.getWebSockets("u" + uid).some((s) => s !== ws)) await this.room.disconnect(uid);
      await this.after();
    });
  }
  async webSocketClose(ws, code) { try { ws.close(code === 1005 ? 1000 : code, "bye"); } catch { /* closed */ } await this.closed(ws); }
  async webSocketError(ws) { await this.closed(ws); }

  async alarm() {
    if (!this.room || this.inMaintenance()) return;
    await this.run(async () => { await this.room.tick(Date.now()); await this.after(); });
  }
}
