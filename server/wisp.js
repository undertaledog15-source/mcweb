// The Roblox page's tunnel: a Wisp v1 server (github.com/MercuryWorkshop/wisp-protocol)
// on one WebSocket. TLS runs in the player's browser (epoxy-tls, web/games/roblox/), so
// this only moves encrypted bytes: it never sees a Roblox password or cookie.
// It only connects to Roblox's own hosts, by name, on 443/80, so it isn't an open proxy.
// The game connection itself (WebTransport, UDP) doesn't come through here: it goes
// straight from the browser to the game server's address.

const CONNECT = 0x01, DATA = 0x02, CONTINUE = 0x03, CLOSE = 0x04;
const TCP = 0x01;
// Close reasons (Wisp v1): voluntary, network error, invalid info, unreachable, host blocked.
const VOLUNTARY = 0x02, NETWORK = 0x03, INVALID = 0x41, UNREACHABLE = 0x42, BLOCKED = 0x48;
// Packets a stream may have in flight before it waits for a CONTINUE.
const BUFFER = 128;
// Workers keep at most 6 outbound connections open per request (the whole tunnel is one), and
// a page opens far more. So the tunnel keeps its own count: past 6, a new stream waits, with
// what the browser sends it kept, until one closes. When streams are waiting, a connection
// that has sat idle between requests (browsers keep them open) is closed to make room: the
// browser opens a new one when it needs it. A stream still waiting is never the one closed,
// which would end its TLS handshake before it began.
const MAX_OPEN = 6;
const IDLE_MS = 1000;
const RETRY_MS = 250;

// Roblox's site, APIs and CDNs, and the bot checks its sign-in uses (Arkose, HUMAN/PerimeterX).
// Names only, never addresses. (Sentry, its error reports, stays out.)
const HOSTS = /^([a-z0-9-]+\.)*(roblox\.com|rbxcdn\.com|rbx\.com|robloxlabs\.com|arkoselabs\.com|funcaptcha\.com|px-cloud\.net|px-cdn\.net|px-client\.net|pxchk\.net|perimeterx\.net)$/;
export const allowedHost = (host, port) => (port === 443 || port === 80) && host.length <= 253 && HOSTS.test(host);

const u32 = (n) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};

export async function wispSocket() {
  // (loaded here, so tests can import this file in Node)
  const { connect } = await import("cloudflare:sockets");
  const [client, ws] = Object.values(new WebSocketPair());
  ws.accept();
  serveWisp(ws, connect);
  return new Response(null, { status: 101, webSocket: client });
}

/** Runs the Wisp server on an accepted WebSocket, opening streams with `connect` (cloudflare:sockets). */
export function serveWisp(ws, connect) {
  // id -> { host, port, socket, writer, waiting: [data], received, written, last, chain }
  const streams = new Map();
  const queue = []; // ids waiting for a connection
  let open = 0; // connections held right now
  let retry = 0, closed = false;

  const send = (type, id, payload) => {
    const b = new Uint8Array(5 + (payload ? payload.byteLength : 0));
    b[0] = type;
    new DataView(b.buffer).setUint32(1, id, true);
    if (payload) b.set(payload, 5);
    try { ws.send(b); } catch {}
  };
  const end = (id, s, reason, tell = true) => {
    if (streams.get(id) !== s) return;
    streams.delete(id);
    if (s.socket) {
      open--;
      try { s.socket.close(); } catch {}
    } else {
      const at = queue.indexOf(id);
      if (at >= 0) queue.splice(at, 1);
    }
    if (tell) send(CLOSE, id, new Uint8Array([reason]));
    pump();
  };

  // Starts waiting streams while there's room; makes room from idle connections if there isn't.
  function pump() {
    if (closed) return;
    while (queue.length && open < MAX_OPEN) start(queue.shift());
    if (!queue.length) return;
    const now = Date.now();
    let oldest = null;
    for (const [id, s] of streams) if (s.socket && now - s.last > IDLE_MS && (!oldest || s.last < oldest[1].last)) oldest = [id, s];
    if (oldest) return end(oldest[0], oldest[1], VOLUNTARY);
    if (!retry) retry = setTimeout(() => { retry = 0; pump(); }, RETRY_MS);
  }

  function start(id) {
    const s = streams.get(id);
    if (!s) return;
    let socket;
    try { socket = connect({ hostname: s.host, port: s.port }); } catch { return end(id, s, UNREACHABLE); }
    open++;
    s.socket = socket;
    s.writer = socket.writable.getWriter();
    s.last = Date.now();
    socket.opened.catch(() => end(id, s, UNREACHABLE));
    for (const data of s.waiting.splice(0)) put(id, s, data);
    (async () => {
      const reader = socket.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done || streams.get(id) !== s) break;
          s.last = Date.now();
          send(DATA, id, value);
        }
        end(id, s, VOLUNTARY);
      } catch {
        end(id, s, NETWORK);
      }
    })();
  }

  function begin(id, p) {
    if (streams.has(id) || p.length < 4 || p[0] !== TCP) return send(CLOSE, id, new Uint8Array([INVALID]));
    const port = p[1] | (p[2] << 8);
    const host = new TextDecoder().decode(p.subarray(3)).toLowerCase();
    if (!allowedHost(host, port)) {
      // (the host name only, so the list can grow when Roblox adds one)
      console.warn("wisp: blocked", JSON.stringify(host.slice(0, 80)), port);
      return send(CLOSE, id, new Uint8Array([BLOCKED]));
    }
    streams.set(id, { host, port, socket: null, writer: null, waiting: [], received: 0, written: 0, last: Date.now(), chain: Promise.resolve() });
    queue.push(id);
    pump();
  }

  function put(id, s, data) {
    s.chain = s.chain.then(() => s.writer.write(data)).then(() => {
      s.written++;
      // Every half buffer, tell the client how much room it has again.
      if (s.written % (BUFFER / 2) === 0 && streams.get(id) === s) send(CONTINUE, id, u32(BUFFER - (s.received - s.written)));
    }, () => end(id, s, NETWORK));
  }

  function write(id, data) {
    const s = streams.get(id);
    if (!s) return;
    s.received++;
    s.last = Date.now();
    // (while it waits, the client's buffer, BUFFER packets, bounds what's kept)
    if (s.socket) put(id, s, data); else s.waiting.push(data);
  }

  function packet(b) {
    if (b.length < 5) return;
    const type = b[0], id = new DataView(b.buffer, b.byteOffset).getUint32(1, true), p = b.subarray(5);
    if (id === 0) return;
    if (type === CONNECT) begin(id, p);
    else if (type === DATA) write(id, p.slice());
    else if (type === CLOSE) { const s = streams.get(id); if (s) end(id, s, 0, false); }
  }
  // Binary messages come as ArrayBuffer or (in local dev) Blob; a queue keeps them in order.
  let inbox = Promise.resolve();
  ws.addEventListener("message", (ev) => {
    if (typeof ev.data === "string") return;
    if (ev.data instanceof ArrayBuffer) inbox = inbox.then(() => packet(new Uint8Array(ev.data)));
    else inbox = inbox.then(() => ev.data.arrayBuffer()).then((buf) => packet(new Uint8Array(buf)));
    inbox = inbox.catch(() => {});
  });
  const closeAll = () => { closed = true; clearTimeout(retry); for (const [id, s] of [...streams]) end(id, s, 0, false); };
  ws.addEventListener("close", closeAll);
  ws.addEventListener("error", closeAll);

  // Stream 0's CONTINUE: the buffer every new stream starts with.
  send(CONTINUE, 0, u32(BUFFER));
}
