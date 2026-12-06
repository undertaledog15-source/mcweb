import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedHost } from "../server/wisp.js";

test("the Roblox tunnel only reaches Roblox's hosts, by name, on web ports", () => {
  for (const host of ["www.roblox.com", "apis.roblox.com", "setup.rbxcdn.com", "client.px-cloud.net", "collector-pxbf8propw.pxchk.net", "pxbf8propw.px-client.net", "roblox-api.arkoselabs.com"]) {
    assert.equal(allowedHost(host, 443), true, host);
  }
  assert.equal(allowedHost("www.roblox.com", 80), true);
  for (const [host, port] of [["www.roblox.com", 22], ["example.com", 443], ["roblox.com.evil.net", 443], ["evilroblox.com", 443],
    ["10.0.0.1", 443], ["127.0.0.1", 443], ["o1.ingest.us.sentry.io", 443], ["", 443]]) {
    assert.equal(allowedHost(host, port), false, `${host}:${port}`);
  }
});

// ---- the tunnel itself, with stand-ins for the WebSocket and cloudflare:sockets ----
import { serveWisp } from "../server/wisp.js";

const CONNECT = 1, DATA = 2, CLOSE = 4;
const packet = (type, id, payload = new Uint8Array()) => {
  const b = new Uint8Array(5 + payload.length);
  b[0] = type;
  new DataView(b.buffer).setUint32(1, id, true);
  b.set(payload, 5);
  return b.buffer;
};
const connectTo = (host) => { const h = new TextEncoder().encode(host); return new Uint8Array([1, 443 & 255, 443 >> 8, ...h]); };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function tunnel() {
  const sent = [], listeners = {};
  const ws = { send: (b) => sent.push(b), addEventListener: (t, f) => { listeners[t] = f; } };
  const sockets = [];
  let live = 0, most = 0;
  const connect = ({ hostname }) => {
    live++; most = Math.max(most, live);
    let push, finish;
    const readable = new ReadableStream({ start(c) { push = (d) => c.enqueue(d); finish = () => c.close(); } });
    const got = [];
    const writable = new WritableStream({ write(d) { got.push(new TextDecoder().decode(d)); } });
    const sock = { hostname, got, push, readable, writable, opened: Promise.resolve(), closed: false,
      close() { if (!sock.closed) { sock.closed = true; live--; try { finish(); } catch {} } } };
    sockets.push(sock);
    return sock;
  };
  serveWisp(ws, connect);
  const msg = async (b) => { listeners.message({ data: b }); await tick(); };
  const closes = () => sent.map((b) => new Uint8Array(b)).filter((b) => b[0] === CLOSE).map((b) => new DataView(b.buffer).getUint32(1, true));
  return { msg, sockets, closes, most: () => most, live: () => live, end: () => listeners.close() };
}

test("the tunnel never holds more than 6 connections, and a waiting stream's data goes once it starts", async () => {
  const t = tunnel();
  for (let id = 1; id <= 8; id++) await t.msg(packet(CONNECT, id, connectTo("www.roblox.com")));
  assert.equal(t.sockets.length, 6);
  // Stream 8 waits; what the browser sends it (its TLS hello) is kept for it.
  await t.msg(packet(DATA, 8, new TextEncoder().encode("hello")));
  // Stream 1 finishes: stream 7 starts in its place, then stream 8 when 2 does.
  await t.msg(packet(CLOSE, 1));
  assert.equal(t.sockets.length, 7);
  await t.msg(packet(CLOSE, 2));
  assert.equal(t.sockets.length, 8);
  assert.deepEqual(t.sockets[7].got, ["hello"]);
  assert.equal(t.most(), 6);
  assert.deepEqual(t.closes(), []); // no stream was ended by the tunnel
  t.end();
  assert.equal(t.live(), 0);
});

test("when streams wait, a connection idle between requests makes room, never a waiting one", async () => {
  const t = tunnel();
  for (let id = 1; id <= 6; id++) await t.msg(packet(CONNECT, id, connectTo("apis.roblox.com")));
  await t.msg(packet(CONNECT, 7, connectTo("css.rbxcdn.com")));
  assert.equal(t.sockets.length, 6);
  // Streams 2-6 stay busy; stream 1 goes quiet. Past the idle time, it's closed for stream 7.
  for (let i = 0; i < 6; i++) {
    await tick(250);
    for (let id = 2; id <= 6; id++) await t.msg(packet(DATA, id, new TextEncoder().encode("x")));
  }
  assert.equal(t.sockets.length, 7);
  assert.equal(t.sockets[6].hostname, "css.rbxcdn.com");
  assert.deepEqual(t.closes(), [1]);
  assert.equal(t.most(), 6);
  t.end();
});
