// The Roblox lobby's passes (server/roblox-pass-key.js): only the site's own, in date, pass.
import assert from "node:assert/strict";
import test from "node:test";
import { checkPass, makePass, signExit, checkExit } from "../server/roblox-pass-key.js";

test("a pass the site signed opens the lobby's tunnel for that player", async () => {
  const now = Date.now();
  const pass = await makePass("secret", 42, now);
  assert.equal(await checkPass("secret", pass, now), 42);
});

test("a forged, changed, out-of-date or missing pass doesn't", async () => {
  const now = Date.now();
  const pass = await makePass("secret", 42, now);
  assert.equal(await checkPass("other", pass, now), null);
  assert.equal(await checkPass("secret", pass.replace(/^42\./, "43."), now), null);
  assert.equal(await checkPass("secret", pass, now + 25 * 60 * 60 * 1000), null);
  assert.equal(await checkPass("secret", "", now), null);
  assert.equal(await checkPass("", pass, now), null);
});

test("the relay's address reports: only signed, recent ones, for that address", async () => {
  const now = Date.now(), url = "wss://a-b.trycloudflare.com/";
  const sig = await signExit("secret", url, now);
  assert.equal(await checkExit("secret", url, now, sig, now), true);
  assert.equal(await checkExit("secret", "wss://evil.example/", now, sig, now), false);
  assert.equal(await checkExit("other", url, now, sig, now), false);
  assert.equal(await checkExit("secret", url, now, sig, now + 6 * 60 * 1000), false);
  assert.equal(await checkExit("", url, now, sig, now), false);
  // (a report's signature isn't a pass's)
  assert.equal(await checkPass("secret", `1.${now + 1000}.${sig}`, now), null);
});
