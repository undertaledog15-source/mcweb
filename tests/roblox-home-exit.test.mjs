import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "node:http";
import { once } from "node:events";
import { createServer } from "node:http";
import { checkPass, makePass } from "../server/roblox-pass-key.js";

// A stand-in lobby that checks passes (/api/pass), as roblox-lobby/worker.js does.
const lobby = createServer(async (req, res) => {
  const pass = new URL(req.url, "http://lobby").searchParams.get("pass");
  res.end(JSON.stringify({ ok: !!(await checkPass("secret", pass, Date.now())) }));
}).listen(0, "127.0.0.1");
await once(lobby, "listening");
process.env.ROBLOX_RELAY_KEY = "relay-key";
process.env.ROBLOX_LOBBY = `http://127.0.0.1:${lobby.address().port}`;
const { server } = await import("../tools/roblox-home-exit.mjs");

// Opens a WebSocket to the relay with a given Origin: [status, socket].
async function open(port, origin, path = "/") {
  const req = request({ port, host: "127.0.0.1", path, headers: { connection: "Upgrade", upgrade: "websocket", origin, "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" } });
  req.end();
  return Promise.race([once(req, "upgrade").then(([r, s, head]) => [r.statusCode, frames(s, head)]), once(req, "response").then(([r]) => [r.statusCode, null])]);
}
// A client frame (clients mask), and the next whole server frame's payload.
const masked = (payload) => Buffer.concat([Buffer.from([0x82, 0x80 | payload.length, 1, 2, 3, 4]), Buffer.from(payload.map((b, i) => b ^ [1, 2, 3, 4][i & 3]))]);
// The server's frames, in order (the first may come with the 101, in head): next() gives a payload.
function frames(socket, head) {
  let buf = head, wake = null;
  socket.on("data", (d) => { buf = Buffer.concat([buf, d]); wake?.(); });
  return {
    socket,
    async next() {
      while (buf.length < 2 || buf.length < 2 + (buf[1] & 127)) await new Promise((r) => (wake = r));
      const n = buf[1] & 127, out = buf.subarray(2, 2 + n);
      buf = buf.subarray(2 + n);
      return out;
    },
  };
}

test("the home exit answers the lobby's pages only, with a pass, and reaches only the tunnel's hosts", async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  try {
    assert.equal((await open(port, "https://evil.example"))[0], 403);
    assert.equal((await open(port, "https://brickhall.pages.dev"))[0], 403); // no pass
    assert.equal((await open(port, "https://brickhall.pages.dev", "/?pass=1.2.x"))[0], 403);
    const pass = await makePass("secret", 7, Date.now());
    const [status, ws] = await open(port, "https://brickhall.pages.dev", `/?pass=${encodeURIComponent(pass)}`);
    assert.equal(status, 101);
    assert.equal((await ws.next())[0], 0x03); // CONTINUE: the stream buffer
    const host = Buffer.from("example.com");
    ws.socket.write(masked(Buffer.concat([Buffer.from([0x01, 7, 0, 0, 0, 0x01, 443 & 255, 443 >> 8]), host])));
    const close = await ws.next();
    assert.deepEqual([close[0], close[5]], [0x04, 0x48]); // CLOSE, BLOCKED
    ws.socket.destroy();
  } finally {
    server.close();
    lobby.close();
  }
});
