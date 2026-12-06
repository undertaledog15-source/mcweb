// The Roblox lobby's tunnel (server/wisp.js), run on a home computer, so Roblox sees a home
// connection instead of Cloudflare's. Roblox's sign-in check challenges Cloudflare's
// addresses; from home it doesn't. Only for signing in: once signed in, the page goes through
// the lobby's tunnel again (game.js, signInSplit and watchSignIn).
//
// For everyone (on an always-on computer; needs cloudflared, no port forwarding):
//   ROBLOX_RELAY_KEY=<the lobby's> node tools/roblox-home-exit.mjs --tunnel
// runs a Cloudflare tunnel to it and tells the lobby its address (POST /api/exit, signed with that
// key), again every 4 minutes and whenever it changes. Players who aren't signed in to Roblox then
// sign in through it by themselves. The tunnel is
//  - a named one with a fixed address, given TUNNEL_TOKEN (its cloudflared token) and
//    ROBLOX_RELAY_URL (its address, e.g. wss://link.learnacad.dev/; the tunnel sends that
//    hostname to http://127.0.0.1:4500);
//  - otherwise a quick tunnel: a new *.trycloudflare.com address each start.
//
// Just for you, on your own computer: node tools/roblox-home-exit.mjs, then open the lobby with
// ?exit=local, e.g. https://brickhall.pages.dev/play/?exit=local
//
// Listens on 127.0.0.1 only, reaches only the tunnel's hosts (allowedHost), only answers the
// lobby's pages (ORIGINS), and with --tunnel only players with a pass from the Launcher (the lobby
// checks it: /api/pass).
// Like the tunnel, it only moves encrypted bytes: TLS runs in the browser.
import { createServer } from "node:http";
import { connect as tcp } from "node:net";
import { Duplex } from "node:stream";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { serveWisp } from "../server/wisp.js";
import { signExit } from "../server/roblox-pass-key.js";

export const PORT = 4500;
const KEY = process.env.ROBLOX_RELAY_KEY || "";
// Passes are checked (by the lobby) when the relay is shared: with --tunnel, or a key.
const CHECK = !!KEY || process.argv.includes("--tunnel");
const LOBBY = (process.env.ROBLOX_LOBBY || "https://brickhall.pages.dev").replace(/\/$/, "");
const ORIGINS = /^(https:\/\/([a-z0-9-]+\.)?(brickhall\.pages\.dev|learnacad\.dev)|http:\/\/(localhost|127\.0\.0\.1):\d+)$/;
const TOKEN = process.env.TUNNEL_TOKEN || "";
const FIXED = process.env.ROBLOX_RELAY_URL || "";

// cloudflare:sockets' connect(), on Node's net.
function connect({ hostname, port }) {
  const socket = tcp({ host: hostname, port });
  const opened = new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
  opened.catch(() => {});
  const { readable, writable } = Duplex.toWeb(socket);
  return { readable, writable, opened, close: () => socket.destroy() };
}

// A WebSocket server connection, as much of one as serveWisp uses: binary messages, close.
function wsConnection(socket) {
  const on = { message: [], close: [], error: [] };
  const emit = (type, ev) => on[type].forEach((fn) => fn(ev));
  const frame = (op, payload = new Uint8Array(0)) => {
    const n = payload.length;
    const head = n < 126 ? Buffer.from([0x80 | op, n])
      : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255])
      : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
    if (!socket.destroyed) socket.write(Buffer.concat([head, payload]));
  };
  let buf = Buffer.alloc(0), parts = [], closed = false;
  const shut = () => { if (closed) return; closed = true; socket.destroy(); emit("close", {}); };
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80;
      let len = buf[1] & 127, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (!masked || len > 16 << 20) return shut(); // (clients must mask; nothing here is that big)
      if (buf.length < at + 4 + len) return;
      const mask = buf.subarray(at, at + 4);
      const data = Buffer.from(buf.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + len);
      if (op === 8) { frame(8); return shut(); }
      if (op === 9) { frame(10, data); continue; }
      if (op === 10) continue;
      parts.push(data);
      if (!fin) continue;
      const whole = Buffer.concat(parts);
      parts = [];
      const ab = whole.buffer.slice(whole.byteOffset, whole.byteOffset + whole.length);
      emit("message", { data: op === 1 ? whole.toString() : ab });
    }
  });
  socket.on("close", shut);
  socket.on("error", (e) => { emit("error", e); shut(); });
  return {
    addEventListener: (type, fn) => on[type]?.push(fn),
    send: (bytes) => frame(2, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
    close: () => { frame(8); shut(); },
  };
}

// Whether the lobby says a pass is good; remembered for 10 minutes (or until it runs out).
const passes = new Map(); // pass -> good until
async function passOk(pass) {
  if (!pass || pass.length > 200) return false;
  const now = Date.now();
  if (passes.get(pass) > now) return true;
  const r = await fetch(`${LOBBY}/api/pass?pass=${encodeURIComponent(pass)}`).then((r) => r.json()).catch(() => null);
  if (!r?.ok) return false;
  for (const [p, until] of passes) if (until <= now) passes.delete(p);
  passes.set(pass, Math.min(now + 10 * 60 * 1000, Number(pass.split(".")[1]) || 0));
  return true;
}

const server = createServer((req, res) => { res.writeHead(426).end("WebSocket only.\n"); });
server.on("upgrade", async (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  const pass = new URL(req.url, "http://relay").searchParams.get("pass");
  if (!key || req.headers.upgrade?.toLowerCase() !== "websocket" || !ORIGINS.test(req.headers.origin || "") || (CHECK && !(await passOk(pass)))) {
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    return;
  }
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  serveWisp(wsConnection(socket), connect);
});

// Tells the lobby where the relay is now (null: gone).
async function report(url) {
  const at = Date.now();
  const r = await fetch(`${LOBBY}/api/exit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url, at, sig: await signExit(KEY, url || "", at) }) }).catch((e) => e);
  if (!(r instanceof Response) || !r.ok) console.warn("Couldn't tell the lobby:", r instanceof Response ? `${r.status} ${await r.text()}` : r.message);
}

// The tunnel to the relay (named, or quick), restarted if it stops.
function tunnel() {
  let url = null, timer = 0, cf;
  const run = () => {
    // (the token as an environment variable, not an argument, so other users can't read it)
    const args = TOKEN ? ["tunnel", "--no-autoupdate", "run"] : ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${PORT}`];
    cf = spawn("cloudflared", args, { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, TUNNEL_TOKEN: TOKEN } });
    const read = (chunk) => {
      // A named tunnel's address is fixed: it's up once it has a connection to Cloudflare.
      const text = String(chunk), quick = text.match(/https:\/\/([a-z0-9-]+\.trycloudflare\.com)/);
      const found = TOKEN ? (/Registered tunnel connection/.test(text) ? FIXED : null) : quick && `wss://${quick[1]}/`;
      if (!found || url === found) return;
      url = found;
      console.log(`Relay at ${url}`);
      clearInterval(timer);
      report(url);
      timer = setInterval(() => report(url), 4 * 60 * 1000);
    };
    cf.stdout.on("data", read);
    cf.stderr.on("data", read);
    cf.on("error", (e) => console.error("cloudflared:", e.message, "(is it installed?)"));
    cf.on("exit", (code) => {
      clearInterval(timer);
      url = null;
      console.warn(`cloudflared stopped (${code}); starting it again in 5 s`);
      setTimeout(run, 5000);
    });
  };
  run();
  const stop = async () => { cf.removeAllListeners("exit"); cf.kill(); await report(null); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

// (pathToFileURL: on Windows, argv[1] is C:\…, not a file:// address)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const share = process.argv.includes("--tunnel");
  if (share && !KEY) throw new Error("--tunnel needs ROBLOX_RELAY_KEY (the lobby's), to sign its address reports.");
  if (share && TOKEN && !/^wss:\/\/[a-z0-9.-]+\/$/.test(FIXED)) throw new Error("TUNNEL_TOKEN needs ROBLOX_RELAY_URL too: the named tunnel's address, like wss://link.learnacad.dev/");
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Roblox home exit on ws://127.0.0.1:${PORT}/.${share ? "" : " Open the lobby with ?exit=local."} Ctrl+C to stop.`);
    if (share) tunnel();
  });
}
export { server };
