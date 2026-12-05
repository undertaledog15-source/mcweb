import assert from "node:assert/strict";
import { test } from "node:test";
import { frameFallback } from "../server/roblox-fallback.js";

// The frame address's encoding (web/games/roblox/game.js): XOR 0x5a, then base64url.
const enc = (u) => Buffer.from(Buffer.from(u).map((c) => c ^ 0x5a)).toString("base64url");
const at = (u, init) => new Request(`https://lobby.test/play/~/p/abc12345/def67890/${enc(u)}?%24io=x`, init);

test("frame fallback: only frame addresses, only the tunnel's hosts", async () => {
  assert.equal(await frameFallback(new Request("https://lobby.test/play/")), null);
  assert.equal((await frameFallback(at("https://example.com/x.css"))).status, 403);
  assert.equal((await frameFallback(at("https://www.roblox.com:8443/"))).status, 403);
  assert.equal((await frameFallback(at("https://www.roblox.com/", { method: "PUT" }))).status, 405);
  const pre = await frameFallback(at("https://ic.px-cloud.net/b", { method: "OPTIONS", headers: { origin: "null" } }));
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "null");
});

test("frame fallback: fetches the real address and lets the frame read it", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    seen.push([String(url), init.method, init.headers.get("cookie")]);
    return new Response("body{}", { status: 200, headers: { "content-type": "text/css", "set-cookie": "a=1" } });
  });
  const res = await frameFallback(at("https://cdn.foundation.roblox.com/current/human-captcha/challenge.css", { headers: { cookie: "x=1" } }));
  assert.deepEqual(seen, [["https://cdn.foundation.roblox.com/current/human-captcha/challenge.css", "GET", null]]);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "body{}");
  assert.equal(res.headers.get("content-type"), "text/css");
  assert.equal(res.headers.get("set-cookie"), null);
  assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin");
});
