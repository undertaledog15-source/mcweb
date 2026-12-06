// Signs and checks the Roblox lobby's passes (server/roblox-pass.js says what they're for).
// No imports: the lobby (roblox-lobby/worker.js) uses this file as it is.

const PASS_MS = 24 * 60 * 60 * 1000;
const enc = new TextEncoder();

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const key = (secret) => crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const sign = async (secret, text) => b64url(await crypto.subtle.sign("HMAC", await key(secret), enc.encode("roblox-pass:" + text)));

/** "<userId>.<expires>.<signature>" */
export async function makePass(secret, userId, now) {
  const body = `${userId}.${now + PASS_MS}`;
  return `${body}.${await sign(secret, body)}`;
}

/** The pass's user id, or null if it's forged, malformed or out of date. */
export async function checkPass(secret, pass, now) {
  const m = /^(\d{1,15})\.(\d{1,15})\.([A-Za-z0-9_-]{43})$/.exec(String(pass || ""));
  if (!secret || !m || Number(m[2]) < now) return null;
  const want = await sign(secret, `${m[1]}.${m[2]}`);
  // (compared in full every time, so the time taken says nothing about how close a guess was)
  let diff = want.length ^ m[3].length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ m[3].charCodeAt(i);
  return diff === 0 ? Number(m[1]) : null;
}

// The sign-in relay's address reports (tools/roblox-home-exit.mjs -> roblox-lobby/worker.js):
// the address and the time, signed with the relay's own secret (ROBLOX_RELAY_KEY).
const EXIT_MS = 5 * 60 * 1000;
export const signExit = (secret, url, at) => sign(secret, `exit:${url}:${at}`);
/** Whether a report is signed and from the last 5 minutes. */
export async function checkExit(secret, url, at, sig, now) {
  if (!secret || typeof url !== "string" || !Number.isSafeInteger(at) || Math.abs(now - at) > EXIT_MS || typeof sig !== "string") return false;
  const want = await signExit(secret, url, at);
  let diff = want.length ^ sig.length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
