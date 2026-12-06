// The Roblox page on its own address (Cloudflare Pages, advanced mode), like partylobby for
// Jackbox. Roblox's pages run here through Scramjet, so they never share an origin with the
// Launcher: they can't reach its storage or its API, and if this address is ever flagged
// or blocked, the Launcher's own address isn't.
//
//   /api/link?pass=…  the encrypted tunnel (server/wisp.js), for a pass the site signed
//                     (server/roblox-pass.js)
//   /api/exit         the sign-in relay's current address (tools/roblox-home-exit.mjs): GET for
//                     the page, POST (signed) from the relay; kept in KV (EXITS) for 10 minutes
//   /api/pass?pass=…  whether a pass is good, for the relay (which doesn't hold the pass key)
//   /api/home?pass=…  the sign-in relay, through here: players' browsers only ever reach this
//                     address, never the relay's own (which filters may block)
//   /play/            the Roblox page (no "roblox" in its addresses, for web filters to match)
//   /play/~/p/…       frame addresses its service worker couldn't answer (server/roblox-fallback.js)
//   /                 -> the Launcher (SITE), so its links (/#/library/roblox, ...) lead home:
//                        browsers keep the #fragment through the redirect
//   everything else   the page's files (tools/stage-roblox-lobby.mjs)
//
// Needs the ROBLOX_PASS_KEY secret, the same one the site holds, and SITE (wrangler.toml); for the
// sign-in relay, ROBLOX_RELAY_KEY (its own secret, so the pass key never leaves Cloudflare).
import { checkPass, checkExit } from "./roblox-pass-key.js";
import { wispSocket } from "./wisp.js";
import { frameFallback } from "./roblox-fallback.js";

const text = (body, status) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

function sameOrigin(request) {
  const own = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin && origin !== own) return false;
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

// A WebSocket to the relay, from here, joined to the player's: messages pass through as they are
// (Wisp, with the TLS to Roblox inside it, so this only sees encrypted bytes).
async function relaySocket(exit, pass, origin) {
  const res = await fetch(`${exit.replace(/^ws/, "http")}?pass=${encodeURIComponent(pass)}`, {
    headers: { upgrade: "websocket", origin },
  }).catch(() => null);
  const far = res?.webSocket;
  if (!far) return text("The relay didn't answer.", 502);
  const [player, near] = Object.values(new WebSocketPair());
  far.accept();
  near.accept();
  const join = (from, to) => {
    from.addEventListener("message", (e) => { try { to.send(e.data); } catch {} });
    from.addEventListener("close", (e) => { try { to.close(e.code === 1005 || e.code === 1006 ? 1000 : e.code, e.reason); } catch {} });
    from.addEventListener("error", () => { try { to.close(1011, "relay"); } catch {} });
  };
  join(near, far);
  join(far, near);
  return new Response(null, { status: 101, webSocket: player });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // (/api/wisp: the old page's name for it, for a tab still open from before)
    if (url.pathname === "/api/link" || url.pathname === "/api/wisp") {
      if (request.method !== "GET" || request.headers.get("upgrade") !== "websocket") return text("WebSocket only.", 426);
      if (!sameOrigin(request)) return text("Wrong origin.", 403);
      if (!(await checkPass(env.ROBLOX_PASS_KEY, url.searchParams.get("pass"), Date.now()))) return text("Open Roblox from the Launcher again.", 401);
      return wispSocket();
    }
    if (url.pathname === "/api/exit") {
      if (!env.EXITS) return text("No relay here.", 404);
      if (request.method === "GET") {
        const exit = sameOrigin(request) ? await env.EXITS.get("relay") : null;
        return new Response(JSON.stringify({ url: exit }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
      }
      if (request.method !== "POST") return text("GET or POST.", 405);
      // {url: "wss://…/" | null (going away), at, sig}
      const r = await request.json().catch(() => null);
      const exit = r?.url ?? "";
      if (exit && !/^wss:\/\/[a-z0-9.-]+\/$/.test(exit)) return text("Bad address.", 400);
      if (!(await checkExit(env.ROBLOX_RELAY_KEY, exit, r?.at, r?.sig, Date.now()))) return text("Bad signature.", 401);
      if (exit) await env.EXITS.put("relay", exit, { expirationTtl: 600 });
      else await env.EXITS.delete("relay");
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/home") {
      if (request.method !== "GET" || request.headers.get("upgrade") !== "websocket") return text("WebSocket only.", 426);
      if (!sameOrigin(request)) return text("Wrong origin.", 403);
      const pass = url.searchParams.get("pass");
      if (!(await checkPass(env.ROBLOX_PASS_KEY, pass, Date.now()))) return text("Open Roblox from the Launcher again.", 401);
      const exit = env.EXITS && (await env.EXITS.get("relay"));
      if (!exit) return text("No relay.", 503);
      return relaySocket(exit, pass, url.origin);
    }
    if (url.pathname === "/api/pass") {
      const ok = !!(await checkPass(env.ROBLOX_PASS_KEY, url.searchParams.get("pass"), Date.now()));
      return new Response(JSON.stringify({ ok }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    // The page's old address (a site not yet redeployed, an old tab or bookmark): to /play/.
    // (browsers keep the #fragment, and the pass in it, through the redirect)
    if (url.pathname === "/games/roblox" || url.pathname.startsWith("/games/roblox/")) return Response.redirect(`${url.origin}/play/${url.search}`, 302);
    // The page's presence beat ("Playing Roblox", Recently played): on to the site, which knows the pass.
    if (url.pathname === "/api/beat" && request.method === "POST" && env.SITE) {
      const sent = (await request.text()).slice(0, 2000);
      return fetch(`${env.SITE.replace(/\/$/, "")}/api/roblox_beat`, { method: "POST", headers: { "content-type": "application/json" }, body: sent })
        .then((r) => new Response(null, { status: r.status }), () => new Response(null, { status: 502 }));
    }
    // Frame addresses the page's service worker couldn't answer (server/roblox-fallback.js).
    const fallback = await frameFallback(request, url);
    if (fallback) return fallback;
    if (url.pathname === "/") return Response.redirect(env.SITE ? `${env.SITE.replace(/\/$/, "")}/` : `${url.origin}/play/`, 302);
    return env.ASSETS.fetch(request);
  },
};
