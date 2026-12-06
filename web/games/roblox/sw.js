// The Roblox page's worker. Two jobs:
// - Roblox's own pages, in the page's frame, go through Scramjet (vendor/worker.js):
//   the page rewrites them in this browser and fetches them over its encrypted tunnel.
// - Every page and script of our own in this folder gets the headers that make it
//   "cross-origin isolated" (COOP, COEP, CORP): Roblox's engine runs on several threads,
//   and browsers only allow that in an isolated page. (Scramjet does the same for the frame.)
importScripts("vendor/worker.js");

// This worker's folder: /games/roblox/ on the site, /play/ on the Roblox lobby.
const OWN = new URL("./", self.location.href).pathname;
const PREFIX = OWN + "~/p/";

function isolated(res) {
	// Redirects and opaque responses can't be rebuilt; the browser follows them.
	if (res.status === 0 || res.type === "opaqueredirect") return res;
	const headers = new Headers(res.headers);
	headers.set("Cross-Origin-Opener-Policy", "same-origin");
	headers.set("Cross-Origin-Embedder-Policy", "credentialless");
	headers.set("Cross-Origin-Resource-Policy", "same-origin");
	return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// A page for the frame must say it's fine in an isolated page (COEP), or Chrome refuses it and
// shows only "refused to connect". Roblox's pages through Scramjet do; its error pages ("Internal
// Service Worker Error: …") and the server's fallback don't, and those are the ones worth reading.
function framed(res) {
	if (res.status === 0 || res.type === "opaqueredirect" || res.headers.has("Cross-Origin-Embedder-Policy")) return res;
	const headers = new Headers(res.headers);
	headers.set("Cross-Origin-Embedder-Policy", "credentialless");
	headers.set("Cross-Origin-Resource-Policy", "same-origin");
	return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// Roblox answers bursts with 429 (Too Many Requests), and every player here reaches it from the
// tunnel's few addresses, so it happens. A rate-limited request waits and goes again, for as long
// as the page that asked is open: the game sees a slow answer, never an error. Meanwhile that
// host is paused for every request (no hammering), and no host has more than PER_HOST requests
// starting at once, which spreads out the bursts that get limited in the first place.
const PER_HOST = 8;
const MAX_WAIT = 30_000;
const gates = new Map(); // Roblox host -> { busy, until, waiting: [resolve] }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function gate(host) {
	let g = gates.get(host);
	if (!g) gates.set(host, (g = { busy: 0, until: 0, waiting: [] }));
	return g;
}
async function take(g) {
	for (;;) {
		const wait = g.until - Date.now();
		if (wait > 0) await sleep(wait);
		else if (g.busy < PER_HOST) { g.busy++; return; }
		else await new Promise((r) => g.waiting.push(r));
	}
}
function give(g) {
	g.busy--;
	g.waiting.shift()?.();
}
// The Roblox address a proxied one is for (PREFIX<controller>/<frame>/<encoded URL>, encoded
// as game.js's codec does: XOR 0x5a, base64url).
function realUrl(url) {
	try {
		const path = new URL(url).pathname;
		const m = path.startsWith(PREFIX) && path.slice(PREFIX.length).match(/^[^/]+\/[^/]+\/([^/]+)/);
		if (!m) return null;
		const s = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
		const b = new Uint8Array(s.length);
		for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) ^ 0x5a;
		return new URL(new TextDecoder().decode(b));
	} catch { return null; }
}
function realHost(url) { return realUrl(url)?.hostname || ""; }
// How long to wait: the answer's Retry-After (seconds), or a doubling wait with jitter.
function backoff(res, attempt) {
	const after = Number(res.headers.get("retry-after"));
	const ms = Number.isFinite(after) && after >= 0 && res.headers.has("retry-after") ? after * 1000 : 500 * 2 ** Math.min(attempt, 6);
	return Math.min(MAX_WAIT, ms) * (0.75 + Math.random() / 2);
}
const limited = (res) => res.status === 429 || (res.status === 503 && res.headers.has("retry-after"));
// Resolves when the page that asked is gone. Scramjet answers through that page, so its request
// would otherwise wait forever, and an unfinished request keeps an updated worker from taking over.
// (`answered` stops the watch once the request has its answer.)
async function gone(clientId, answered) {
	if (!clientId) return new Promise(() => {});
	while (!answered.v && (await self.clients.get(clientId))) await sleep(5000);
	return new Response(null, { status: 504, statusText: "Page closed" });
}

async function routeRetrying(event) {
	const r = event.request;
	// Scramjet hands an ArrayBuffer body over (transferred), so each try gets its own copy.
	const body = r.method === "GET" || r.method === "HEAD" ? null : await r.arrayBuffer();
	const g = gate(realHost(r.url));
	for (let attempt = 0; ; attempt++) {
		await take(g);
		let res;
		const answered = { v: false };
		try {
			res = await Promise.race([gone(event.clientId, answered), $scramjetController.route({
				clientId: event.clientId, resultingClientId: event.resultingClientId,
				request: { url: r.url, referrer: r.referrer, destination: r.destination, mode: r.mode, method: r.method, cache: r.cache, headers: r.headers, body: body && body.slice(0) },
			})]);
		} finally { answered.v = true; give(g); }
		if (!limited(res) || res.status === 504) return res;
		const wait = backoff(res, attempt);
		g.until = Math.max(g.until, Date.now() + wait);
		// Nobody left to answer (the page closed): stop.
		if (event.clientId && !(await self.clients.get(event.clientId))) return res;
		await sleep(wait);
	}
}

// The browser stops an idle worker (about 30 seconds) and starts it again for the next request.
// The new one has forgotten which pages Scramjet runs in until they answer its "revive"
// (vendor/worker.js, 100 ms or more), and a frame address asked for meanwhile would go to the
// server as it is: the wrong answer, or the real one but not rewritten and without the page's
// cookies. So such a request waits here for its page to answer, and only then goes on.
const REVIVE_WAIT = 5000;
async function routeRevived(event) {
	for (const end = Date.now() + REVIVE_WAIT; !$scramjetController.shouldRoute(event) && Date.now() < end;) await sleep(20);
	if ($scramjetController.shouldRoute(event)) return routeRetrying(event);
	// No page answered: it's gone. A frame gets a note (a Roblox page from the server would come
	// unrewritten); anything else, the server's fallback.
	if (event.request.mode === "navigate") return new Response("The page stopped answering. Reload it (Quit, then open Roblox again).", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
	return fetch(event.request);
}

// The web player's files (setup.rbxcdn.com/webclient/version-<hash>-RobloxWebClient/...) never change: a new
// version gets new addresses. They're big (the engine about 100 MB, its shaders 30 MB), and through
// the tunnel the browser's own cache never sees them, so every visit fetched and decrypted them
// all again. They're kept here instead, and a new version's first file clears the old version's.
// (Not scripts: Scramjet rewrites those, and its rewriting can change with an update.)
const KEEP = /^https:\/\/setup\.rbxcdn\.com\/(?:webclient\/)?(version-[0-9a-f]+)-RobloxWebClient\//;
const KEPT = "roblox-web-player";
async function routeKept(event, real, version) {
	const store = await caches.open(KEPT);
	const hit = await store.match(real);
	if (hit) return hit;
	const res = await routeRevived(event);
	if (res.status === 200) {
		event.waitUntil(store.put(real, res.clone())
			.then(async () => { for (const k of await store.keys()) if (!k.url.includes(`/${version}-`)) await store.delete(k); })
			.catch(() => {})); // (out of space: it just isn't kept)
	}
	return res;
}

self.addEventListener("fetch", (event) => {
	const request = event.request;
	const url = new URL(request.url);
	if ($scramjetController.shouldRoute(event) || url.pathname.startsWith(PREFIX)) {
		const real = request.method === "GET" && !request.headers.has("range") && !["script", "worker", "sharedworker", "document", "iframe"].includes(request.destination) && realUrl(request.url);
		const version = real && real.href.match(KEEP)?.[1];
		if (version) return event.respondWith(routeKept(event, real.href, version));
		event.respondWith(request.mode === "navigate" ? routeRevived(event).then(framed) : routeRevived(event));
		return;
	}
	if (request.method !== "GET" || url.origin !== self.location.origin || !url.pathname.startsWith(OWN) || url.pathname === OWN + "sw.js") return;
	event.respondWith(fetch(request).then(isolated));
});
