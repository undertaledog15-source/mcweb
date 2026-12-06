// The Roblox page can live on its own address (roblox-lobby/), apart from the site, so the
// Roblox pages it carries never share an origin with the Launcher's own pages and storage.
// That address can't see the site's sign-in cookie, so the site hands out a pass: the player's
// id and an expiry, signed with ROBLOX_PASS_KEY, which both deploys hold. The lobby checks it
// before opening the tunnel (server/wisp.js). The pass reaches the lobby in its address's
// #fragment, which browsers don't send, and from then on only goes to the lobby's tunnel.
//
// Site settings: ROBLOX_LOBBY (the lobby's address, e.g. https://brickhall.pages.dev) and
// ROBLOX_PASS_KEY (a secret). Without both, the Roblox page stays on the site, as before.
import { gameGate } from "./games.js";
import { fail, json } from "./util.js";
import { makePass, checkPass } from "./roblox-pass-key.js";
import { accountBlock } from "./auth.js";
import { socialRoutes } from "./social.js";

/**
 * The lobby can't run the site's own presence heartbeat (no sign-in there), so it sends this: the pass
 * says who, and it's the same sync a game page sends ("Playing Roblox" and play time, so Roblox shows in
 * Recently played). { pass, stop: true } clears the game. The lobby's worker forwards it (roblox-lobby/worker.js).
 */
export async function robloxBeat(c, body) {
  const id = await checkPass(c.env.ROBLOX_PASS_KEY, body.pass, c.now);
  if (!id) return fail("Open Roblox from the Launcher again.", 401);
  const user = await c.db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!user || accountBlock(user, c.now)) return fail("Signed out.", 401);
  if (!(await gameGate(c.db, user, "/games/roblox/")).ok) return fail("Not allowed.", 403);
  c.user = user;
  return socialRoutes.sync(c, body.stop === true ? { game: "", beat: true } : { game: "roblox", activity: "", beat: true });
}

export const robloxPassRoutes = {
  /** Where to play Roblox: { url: null } to stay on this site, or the lobby's address with a pass. */
  async roblox_pass(c) {
    // (the lobby's address is built in, so a project without the setting still sends the player there)
    const lobby = c.env.ROBLOX_LOBBY || "https://brickhall.pages.dev", secret = c.env.ROBLOX_PASS_KEY;
    if (!lobby || !secret) return json({ url: null });
    if (!(await gameGate(c.db, c.user, "/games/roblox/")).ok) return fail("Not allowed.", 403);
    const pass = await makePass(secret, c.user.id, c.now);
    return json({ url: `${lobby.replace(/\/$/, "")}/play/`, hash: new URLSearchParams({ pass }).toString() });
  },
};
