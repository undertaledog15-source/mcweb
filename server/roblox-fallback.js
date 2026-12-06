// The lobby's fallback for Roblox's frame addresses (/play/~/p/<controller>/<frame>/<encoded>)
// that reach the server. The page's service worker normally answers these, through the
// encrypted tunnel, but Chrome doesn't put it in charge of blank (about:blank) iframes or of
// sandboxed ones, and Roblox's "Press and hold" check loads its stylesheet and posts its data
// from such frames. So the server fetches those itself: only from the tunnel's hosts
// (allowedHost), and unlike the tunnel it sees what it carries (the check's data and public
// files; Roblox's sign-in cookies stay in the page's own storage and never come here).
// shortcut: no pass check (these frames can't send one), so anyone can reach the tunnel's hosts
// this way; add a signed cookie if that's ever abused.
import { allowedHost } from "./wisp.js";

const PATH = /^\/play\/~\/p\/[a-z0-9]+\/[a-z0-9]+\/([A-Za-z0-9_-]+)$/;
const FORWARD = ["content-type", "accept", "accept-language"];
const PASS_BACK = ["content-type", "cache-control", "last-modified", "etag"];

// The frame address's encoding (web/games/roblox/game.js): XOR 0x5a, then base64url.
function decode(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0) ^ 0x5a));
}

function cors(request, headers = new Headers()) {
  const origin = request.headers.get("origin");
  headers.set("access-control-allow-origin", origin || "*");
  if (origin) headers.set("access-control-allow-credentials", "true");
  headers.set("cross-origin-resource-policy", "cross-origin");
  headers.set("vary", "origin");
  return headers;
}

/** A Response for a frame address, or null if the path isn't one. */
export async function frameFallback(request, url = new URL(request.url)) {
  const m = url.pathname.match(PATH);
  if (!m) return null;
  let target;
  try { target = new URL(decode(m[1])); } catch { return new Response("Bad address.", { status: 400 }); }
  const port = Number(target.port) || (target.protocol === "https:" ? 443 : 80);
  if (!/^https?:$/.test(target.protocol) || !allowedHost(target.hostname, port)) return new Response("Not allowed.", { status: 403 });
  if (request.method === "OPTIONS") {
    const headers = cors(request);
    headers.set("access-control-allow-methods", "GET, HEAD, POST");
    headers.set("access-control-allow-headers", request.headers.get("access-control-request-headers") || "content-type");
    return new Response(null, { status: 204, headers });
  }
  if (!["GET", "HEAD", "POST"].includes(request.method)) return new Response("Method not allowed.", { status: 405 });
  const headers = new Headers();
  for (const k of FORWARD) if (request.headers.has(k)) headers.set(k, request.headers.get(k));
  const res = await fetch(target, { method: request.method, headers, body: request.method === "POST" ? request.body : undefined });
  const out = cors(request);
  for (const k of PASS_BACK) if (res.headers.has(k)) out.set(k, res.headers.get(k));
  return new Response(res.body, { status: res.status, headers: out });
}
