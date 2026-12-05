// Stages the Roblox lobby (roblox-lobby/: the Roblox page on its own address) into
// dist/roblox-lobby, from the site tools/stage-site.mjs staged into dist/site.
//
//   node tools/stage-site.mjs && node tools/stage-roblox-lobby.mjs
//
// It's the site's own Roblox page and what it loads (/_v/<version>/...), moved from
// games/roblox/ to play/ and retitled, so "roblox" isn't in any address or the tab's title
// for a web filter to match; plus:
//  - roblox-lobby/pass.js, first in <head>: keeps the pass the site sent;
//  - _worker.js/: roblox-lobby/worker.js with the tunnel (server/wisp.js) and the pass check.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const site = join(root, "dist/site");
const out = join(root, "dist/roblox-lobby");

const page = join(site, "games/roblox/index.html");
if (!existsSync(page)) throw new Error("Stage the site first: node tools/stage-site.mjs");
const html = readFileSync(page, "utf8");
const used = [...html.matchAll(/(?:src|href)="(\/_v\/[0-9a-f]+\/[^"#?]+)"/g)].map((m) => m[1]);
if (!used.length) throw new Error("The staged Roblox page loads nothing from /_v/: has stage-site changed?");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const PAGE = "games/roblox/", HERE = "play/";
const copy = (path) => cpSync(join(site, path), join(out, path.replace(PAGE, HERE)), { recursive: true });
copy(PAGE); // the page, its service worker and vendor/ (the worker imports from there)
for (const path of used) copy(path.slice(1));
copy("mcweb-icon.svg");
if (existsSync(join(site, "fonts"))) copy("fonts"); // (the Launcher's fonts, which its pages preload)

cpSync(join(root, "roblox-lobby/pass.js"), join(out, HERE, "pass.js"));
let lobby = html.replaceAll("/" + PAGE, "/" + HERE)
  .replace(' data-game="roblox"', "")
  .replace(/<title>[^<]*<\/title>/, "<title>Brickhall</title>")
  .replace(/<h1>Roblox<\/h1>/, "<h1>Brickhall</h1>")
  .replace('title="Roblox"', 'title="Game"');
const head = lobby.indexOf("<head>") + "<head>".length;
lobby = lobby.slice(0, head) + `\n  <script src="/${HERE}pass.js"></script>` + lobby.slice(head);
writeFileSync(join(out, HERE, "index.html"), lobby);

mkdirSync(join(out, "_worker.js"));
cpSync(join(root, "roblox-lobby/worker.js"), join(out, "_worker.js/index.js"));
cpSync(join(root, "server/wisp.js"), join(out, "_worker.js/wisp.js"));
cpSync(join(root, "server/roblox-pass-key.js"), join(out, "_worker.js/roblox-pass-key.js"));
cpSync(join(root, "server/roblox-fallback.js"), join(out, "_worker.js/roblox-fallback.js"));

writeFileSync(join(out, "_headers"), "/_v/*\n  Cache-Control: public, max-age=31536000, immutable\n");
console.log(`Staged the Roblox lobby in dist/roblox-lobby (${used.length} versioned files).`);
