import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

// web/games/roblox/sw.js with a stand-in for Scramjet that answers from `answers`.
function worker(answers, { open = true } = {}) {
  const seen = [];
  const waits = [];
  // (Cache Storage, in memory: real URL -> Response)
  const kept = new Map();
  const store = {
    match: async (u) => kept.get(u)?.clone(),
    put: async (u, res) => { kept.set(u, res); },
    keys: async () => [...kept.keys()].map((url) => ({ url })),
    delete: async (k) => kept.delete(k.url),
  };
  let onFetch;
  const ctx = {
    URL, Response, Headers, setTimeout, Math, Date, Number, Promise, Map, String, Uint8Array, TextDecoder, atob,
    importScripts() {
      ctx.$scramjetController = {
        shouldRoute: () => ctx.revived,
        route: async (e) => { seen.push(e.request); return answers.shift() || new Response("ok"); },
      };
    },
    clients: { get: async () => (open ? {} : undefined) },
    revived: true,
    fetch: async () => new Response("from the server"),
    caches: { open: async () => store },
  };
  ctx.self = { location: { origin: "http://site", href: "http://site/games/roblox/sw.js" }, addEventListener: (type, fn) => { if (type === "fetch") onFetch = fn; }, clients: ctx.clients };
  runInNewContext(readFileSync(new URL("../web/games/roblox/sw.js", import.meta.url), "utf8"), ctx);
  const fetch = (request) => new Promise((resolve) => onFetch({ request, clientId: "c1", respondWith: resolve, waitUntil: (p) => waits.push(p) }));
  return { fetch, seen, ctx, kept, settled: () => Promise.all(waits) };
}
const limited = () => new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
// (encoded as game.js's codec does: XOR 0x5a, base64url)
const encode = (url) => Buffer.from([...Buffer.from(url)].map((c) => c ^ 0x5a)).toString("base64url");
const proxied = "http://site/games/roblox/~/p/a/b/" + encode("https://apis.roblox.com/x");

test("a rate-limited request goes again until it gets a real answer", async () => {
  const w = worker([limited(), limited(), new Response("done", { status: 200 })]);
  const res = await w.fetch(new Request(proxied));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "done");
  assert.equal(w.seen.length, 3);
});

test("a POST body is sent again in full on every try", async () => {
  const w = worker([limited(), new Response("done")]);
  await w.fetch(new Request(proxied, { method: "POST", body: "hello" }));
  assert.equal(w.seen.length, 2);
  for (const r of w.seen) assert.equal(new TextDecoder().decode(r.body), "hello");
});

test("other errors come straight back, and a closed page stops the retries", async () => {
  const w = worker([new Response("broken", { status: 500 })]);
  assert.equal((await w.fetch(new Request(proxied))).status, 500);
  const gone = worker([limited(), limited()], { open: false });
  assert.equal((await gone.fetch(new Request(proxied))).status, 429);
  assert.equal(gone.seen.length, 1);
});

test("the worker reads which Roblox host a frame address is for", () => {
  const { ctx } = worker([]);
  assert.equal(ctx.realHost(proxied), "apis.roblox.com");
  assert.equal(ctx.realHost("http://site/games/roblox/vendor/core.js"), "");
});

test("after a restart, a frame address waits for its page instead of going to the server", async () => {
  const w = worker([new Response("through the tunnel")]);
  w.ctx.revived = false;
  setTimeout(() => { w.ctx.revived = true; }, 150);
  const res = await w.fetch(new Request(proxied, { method: "POST", body: "hello" }));
  assert.equal(await res.text(), "through the tunnel");
  assert.equal(new TextDecoder().decode(w.seen[0].body), "hello");
});

test("a frame's error page carries COEP, so Chrome shows it instead of 'refused to connect'", async () => {
  const w = worker([new Response("Internal Service Worker Error: boom", { status: 500 })]);
  const nav = { url: proxied, mode: "navigate", method: "GET", headers: new Headers(), referrer: "", destination: "iframe", cache: "default" };
  const res = await w.fetch(nav);
  assert.equal(res.status, 500);
  assert.equal(res.headers.get("cross-origin-embedder-policy"), "credentialless");
  assert.match(await res.text(), /boom/);
});

test("the web player's versioned files are kept, and a new version clears the old", async () => {
  const file = (v, name) => "http://site/games/roblox/~/p/a/b/" + encode(`https://setup.rbxcdn.com/webclient/version-${v}-RobloxWebClient/${name}`);
  const w = worker([new Response("engine v1"), new Response("engine v2"), new Response("script")]);
  assert.equal(await (await w.fetch(new Request(file("aa", "WebClient.wasm.br")))).text(), "engine v1");
  await w.settled();
  assert.equal(await (await w.fetch(new Request(file("aa", "WebClient.wasm.br")))).text(), "engine v1");
  assert.equal(w.seen.length, 1); // the second came from the store, not the tunnel
  await w.fetch(new Request(file("bb", "WebClient.wasm.br")));
  await w.settled();
  assert.deepEqual([...w.kept.keys()], ["https://setup.rbxcdn.com/webclient/version-bb-RobloxWebClient/WebClient.wasm.br"]);
  // Scripts (rewritten by Scramjet) and other hosts aren't kept.
  const script = { url: file("bb", "WasmPlayer.js"), mode: "no-cors", method: "GET", headers: new Headers(), referrer: "", destination: "script", cache: "default" };
  await w.fetch(script);
  await w.fetch(new Request(proxied));
  await w.settled();
  assert.equal(w.kept.size, 1);
});
