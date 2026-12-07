// Stages the public page shell into dist/site: the launcher page, the social
// scripts, the Minecraft page (/games/minecraft/), the Gardendless page
// (/games/gardendless/), the Terraria page (/games/terraria/), the Getting
// Over It page (/games/gettingoverit/), the Among Us page (/games/amongus/), the Stick Fight page
// (/games/stickfight/), the Bloons TD 6 page (/games/btd6/), the Stardew Valley page
// (/games/stardew/) and their scripts only. It is an allowlist, and it
// refuses any file type that could carry a game (images, Wasm, audio,
// archives, game files), so the staged folder can be put on a static HTTPS host.
//
//   node tools/stage-site.mjs [--out dist/site] [--no-minify]
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FNAF_GAMES } from "./fnaf/games.mjs";
import { AB_GAMES } from "./angrybirds/games.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ALLOWED = [
  ["web/index.html", "index.html"],
  // Web Push (Settings > Notifications): at the root, no fetch handler.
  ["web/push-sw.js", "push-sw.js"],
  ["tools/stream-desktop.mjs", "streaming/stream-desktop.mjs.txt"],
  ["tools/stream-desktop.ps1", "streaming/stream-desktop.ps1.txt"],
  // (the fresh build, not the copy beside the source: that one is often open and locked;
  // the copy beside the source only when there's no build here, e.g. on a new PC)
  [existsSync(new URL("../tools/stream-app/target/x86_64-pc-windows-msvc/release/launcher-streaming.exe", import.meta.url))
    ? "tools/stream-app/target/x86_64-pc-windows-msvc/release/launcher-streaming.exe" : "tools/stream-app/LauncherStreaming.exe", "streaming/LauncherStreaming.exe"],
  // Balatro's mod loader: the Lua it puts in the game (web/games/balatro/mods.js fetches these).
  ...["runtime", "nativefs", "balalib"].map((n) => [`web/games/balatro/lovely-web/${n}.lua`, `games/balatro/lovely-web/${n}.lua.txt`]),
  ["web/games/minecraft/index.html", "games/minecraft/index.html"],
  ["web/games/gardendless/index.html", "games/gardendless/index.html"],
  ["web/games/gardendless/play/index.html", "games/gardendless/play/index.html"],
  ["web/games/terraria/index.html", "games/terraria/index.html"],
  ["web/games/terraria/play/index.html", "games/terraria/play/index.html"],
  ["web/games/terraria/play/server.html", "games/terraria/play/server.html"],
  ["web/games/gettingoverit/index.html", "games/gettingoverit/index.html"],
  ["web/games/gettingoverit/play/index.html", "games/gettingoverit/play/index.html"],
  ["web/games/amongus/index.html", "games/amongus/index.html"],
  ["web/games/amongus/play/index.html", "games/amongus/play/index.html"],
  ["web/games/stickfight/index.html", "games/stickfight/index.html"],
  ["web/games/stickfight/play/index.html", "games/stickfight/play/index.html"],
  ["web/games/btd6/index.html", "games/btd6/index.html"],
  ["web/games/btd6/play/index.html", "games/btd6/play/index.html"],
  ["web/games/stardew/index.html", "games/stardew/index.html"],
  ["web/games/stardew/play/index.html", "games/stardew/play/index.html"],
  ["web/games/brotato/index.html", "games/brotato/index.html"],
  ["web/games/brotato/play/index.html", "games/brotato/play/index.html"],
  ["web/games/balatro/index.html", "games/balatro/index.html"],
  ["web/games/balatro/play/index.html", "games/balatro/play/index.html"],
	["web/games/landlord/index.html", "games/landlord/index.html"],
	["web/games/blackjack/index.html", "games/blackjack/index.html"],
	["web/games/holdem/index.html", "games/holdem/index.html"],
	["web/games/roulette/index.html", "games/roulette/index.html"],
	["web/games/landlord/play/index.html", "games/landlord/play/index.html"],
	["web/games/badpiggies/index.html", "games/badpiggies/index.html"],
	["web/games/badpiggies/play/index.html", "games/badpiggies/play/index.html"],
	["web/games/guitarhero/index.html", "games/guitarhero/index.html"],
	["web/games/guitarhero/play/index.html", "games/guitarhero/play/index.html"],
	["web/games/guitarhero/source/README.txt", "games/guitarhero/source/README.txt"],
	["web/games/guitarhero/source/LICENSE.txt", "games/guitarhero/source/LICENSE.txt"],
	["web/games/guitarhero/source/game-changes.txt", "games/guitarhero/source/game-changes.txt"],
	["web/games/guitarhero/source/core-changes.txt", "games/guitarhero/source/core-changes.txt"],
	["web/games/guitarhero/source/first-edits.txt", "games/guitarhero/source/first-edits.txt"],
	["web/games/domekeeper/index.html", "games/domekeeper/index.html"],
	["web/games/domekeeper/play/index.html", "games/domekeeper/play/index.html"],
	["web/games/cookieclicker/index.html", "games/cookieclicker/index.html"],
	["web/games/cookieclicker/play/index.html", "games/cookieclicker/play/index.html"],
	["web/games/henrystickmin/index.html", "games/henrystickmin/index.html"],
	["web/games/henrystickmin/play/index.html", "games/henrystickmin/play/index.html"],
  ["web/games/escapists2/index.html", "games/escapists2/index.html"],
  ["web/games/escapists2/play/index.html", "games/escapists2/play/index.html"],
  ["web/games/peak/index.html", "games/peak/index.html"],
  ["web/games/peak/play/index.html", "games/peak/play/index.html"],
  ["web/games/roblox/index.html", "games/roblox/index.html"],
  // Scramjet's URL rewriter (third-party, AGPL-3.0: web/games/roblox/game.js), not a game.
  ["web/games/roblox/vendor/core.wasm", "games/roblox/vendor/core.wasm"],
  // The FNAF Collection: each game's own page and play page (tools/fnaf/pages.mjs makes them).
  ...FNAF_GAMES.flatMap(({ id }) => [[`web/games/${id}/index.html`, `games/${id}/index.html`], [`web/games/${id}/play/index.html`, `games/${id}/play/index.html`]]),
  // The Angry Birds Collection: each game's own page and play page (tools/angrybirds/pages.mjs makes them),
  // plus our own open-source ARM emulator wasm (abemu.wasm, zero game bytes).
  ...AB_GAMES.flatMap(({ id }) => [[`web/games/${id}/index.html`, `games/${id}/index.html`], [`web/games/${id}/play/index.html`, `games/${id}/play/index.html`]]),
  ["web/games/angrybirds/emu/abemu.wasm", "games/angrybirds/emu/abemu.wasm"],
  ["web/games/space.js", "games/space.js"],
  // The player-hosted server kit (the Servers page zips these in the browser).
  ...["host.mjs.txt", "bridge.mjs.txt", "bootstrap.ps1.txt", "start.cmd.txt", "readme.txt"].map((n) => [`web/launcher/hostkit/${n}`, `launcher/hostkit/${n}`]),
  ["web/games/horizon/index.html", "games/horizon/index.html"],
  // Horizon's game frame: the page and its own runtime scripts only. The game
  // (horizon_web.js, horizon_web_bg.wasm) comes from each player's game file.
  ["web/games/horizon/play/index.html", "games/horizon/play/index.html"],
  ["web/games/horizon/play/page.js", "games/horizon/play/page.js"],
  ["web/games/horizon/play/game-worker.js", "games/horizon/play/game-worker.js"],
  ["web/games/horizon/play/thread-worker.js", "games/horizon/play/thread-worker.js"],
  ["web/games/horizon/play/io-worker.js", "games/horizon/play/io-worker.js"],
  ["web/games/horizon/play/hzweb-imports.js", "games/horizon/play/hzweb-imports.js"],
  ["web/games/horizon/play/fastfs.js", "games/horizon/play/fastfs.js"],
  ["web/games/horizon/play/friends.js", "games/horizon/play/friends.js"],
  ["web/games/horizon/play/waypoints.js", "games/horizon/play/waypoints.js"],
  ["web/games/horizon/play/packzip.js", "games/horizon/play/packzip.js"],
  ["web/games/horizon/play/audio-worklet.js", "games/horizon/play/audio-worklet.js"],
  ["web/site.css", "site.css"],
  ["web/mcweb-icon.svg", "mcweb-icon.svg"],
  // The official game logos and app icons. The user chose to host these
  // (2026-10-22); nothing else from any of the games is published. Each is
  // also a lossless WebP (same pixels, smaller), which the pages use; the PNGs
  // stay for anything that still links them.
  ["web/launcher/logos/minecraft.png", "launcher/logos/minecraft.png"],
  ["web/launcher/logos/minecraft.webp", "launcher/logos/minecraft.webp"],
  ["web/launcher/logos/minecraft-icon.png", "launcher/logos/minecraft-icon.png"],
  ["web/launcher/logos/minecraft-icon.webp", "launcher/logos/minecraft-icon.webp"],
  ["web/launcher/logos/gardendless.png", "launcher/logos/gardendless.png"],
  ["web/launcher/logos/gardendless.webp", "launcher/logos/gardendless.webp"],
  ["web/launcher/logos/gardendless-icon.png", "launcher/logos/gardendless-icon.png"],
  ["web/launcher/logos/gardendless-icon.webp", "launcher/logos/gardendless-icon.webp"],
  ["web/launcher/logos/terraria.png", "launcher/logos/terraria.png"],
  ["web/launcher/logos/terraria.webp", "launcher/logos/terraria.webp"],
  ["web/launcher/logos/terraria-icon.png", "launcher/logos/terraria-icon.png"],
  ["web/launcher/logos/terraria-icon.webp", "launcher/logos/terraria-icon.webp"],
  ["web/launcher/logos/gettingoverit.png", "launcher/logos/gettingoverit.png"],
  ["web/launcher/logos/gettingoverit.webp", "launcher/logos/gettingoverit.webp"],
  ["web/launcher/logos/gettingoverit-icon.png", "launcher/logos/gettingoverit-icon.png"],
  ["web/launcher/logos/gettingoverit-icon.webp", "launcher/logos/gettingoverit-icon.webp"],
  ["web/launcher/logos/amongus.png", "launcher/logos/amongus.png"],
  ["web/launcher/logos/amongus.webp", "launcher/logos/amongus.webp"],
  ["web/launcher/logos/amongus-icon.png", "launcher/logos/amongus-icon.png"],
  ["web/launcher/logos/amongus-icon.webp", "launcher/logos/amongus-icon.webp"],
  ["web/launcher/logos/btd6.png", "launcher/logos/btd6.png"],
  ["web/launcher/logos/btd6.webp", "launcher/logos/btd6.webp"],
  ["web/launcher/logos/btd6-icon.png", "launcher/logos/btd6-icon.png"],
  ["web/launcher/logos/btd6-icon.webp", "launcher/logos/btd6-icon.webp"],
  ["web/launcher/logos/stickfight-icon.png", "launcher/logos/stickfight-icon.png"],
  ["web/launcher/logos/stickfight-icon.webp", "launcher/logos/stickfight-icon.webp"],
  ["web/launcher/logos/stardew.png", "launcher/logos/stardew.png"],
  ["web/launcher/logos/stardew.webp", "launcher/logos/stardew.webp"],
  ["web/launcher/logos/stardew-icon.png", "launcher/logos/stardew-icon.png"],
  ["web/launcher/logos/stardew-icon.webp", "launcher/logos/stardew-icon.webp"],
  ["web/launcher/logos/brotato.png", "launcher/logos/brotato.png"],
  ["web/launcher/logos/brotato.webp", "launcher/logos/brotato.webp"],
  ["web/launcher/logos/brotato-icon.png", "launcher/logos/brotato-icon.png"],
  ["web/launcher/logos/brotato-icon.webp", "launcher/logos/brotato-icon.webp"],
  ["web/launcher/logos/balatro.png", "launcher/logos/balatro.png"],
  ["web/launcher/logos/balatro.webp", "launcher/logos/balatro.webp"],
  ["web/launcher/logos/balatro-icon.png", "launcher/logos/balatro-icon.png"],
  ["web/launcher/logos/balatro-icon.webp", "launcher/logos/balatro-icon.webp"],
  // the casino games: icons only (no title logo)
  ...["blackjack", "holdem", "roulette", "casinocollection"].flatMap((id) => [`${id}-icon.png`, `${id}-icon.webp`]).map((n) => [`web/launcher/logos/${n}`, `launcher/logos/${n}`]),
	["web/launcher/logos/landlord.png", "launcher/logos/landlord.png"],
	["web/launcher/logos/landlord.webp", "launcher/logos/landlord.webp"],
	["web/launcher/logos/landlord-icon.png", "launcher/logos/landlord-icon.png"],
	["web/launcher/logos/landlord-icon.webp", "launcher/logos/landlord-icon.webp"],
	["web/launcher/logos/badpiggies.png", "launcher/logos/badpiggies.png"],
	["web/launcher/logos/badpiggies.webp", "launcher/logos/badpiggies.webp"],
	["web/launcher/logos/badpiggies-icon.png", "launcher/logos/badpiggies-icon.png"],
	["web/launcher/logos/badpiggies-icon.webp", "launcher/logos/badpiggies-icon.webp"],
	["web/launcher/logos/guitarhero.png", "launcher/logos/guitarhero.png"],
	["web/launcher/logos/guitarhero.webp", "launcher/logos/guitarhero.webp"],
	["web/launcher/logos/guitarhero-icon.png", "launcher/logos/guitarhero-icon.png"],
	["web/launcher/logos/guitarhero-icon.webp", "launcher/logos/guitarhero-icon.webp"],
	["web/launcher/logos/domekeeper.png", "launcher/logos/domekeeper.png"],
	["web/launcher/logos/domekeeper.webp", "launcher/logos/domekeeper.webp"],
	["web/launcher/logos/domekeeper-icon.png", "launcher/logos/domekeeper-icon.png"],
	["web/launcher/logos/domekeeper-icon.webp", "launcher/logos/domekeeper-icon.webp"],
	["web/launcher/logos/cookieclicker.png", "launcher/logos/cookieclicker.png"],
	["web/launcher/logos/cookieclicker.webp", "launcher/logos/cookieclicker.webp"],
	["web/launcher/logos/cookieclicker-icon.png", "launcher/logos/cookieclicker-icon.png"],
	["web/launcher/logos/cookieclicker-icon.webp", "launcher/logos/cookieclicker-icon.webp"],
	["web/launcher/logos/henrystickmin.png", "launcher/logos/henrystickmin.png"],
	["web/launcher/logos/henrystickmin.webp", "launcher/logos/henrystickmin.webp"],
	["web/launcher/logos/henrystickmin-icon.png", "launcher/logos/henrystickmin-icon.png"],
	["web/launcher/logos/henrystickmin-icon.webp", "launcher/logos/henrystickmin-icon.webp"],
  ["web/launcher/logos/escapists2.png", "launcher/logos/escapists2.png"],
  ["web/launcher/logos/escapists2.webp", "launcher/logos/escapists2.webp"],
  ["web/launcher/logos/escapists2-icon.png", "launcher/logos/escapists2-icon.png"],
  ["web/launcher/logos/escapists2-icon.webp", "launcher/logos/escapists2-icon.webp"],
  ["web/launcher/logos/peak.png", "launcher/logos/peak.png"],
  ["web/launcher/logos/peak.webp", "launcher/logos/peak.webp"],
  ["web/launcher/logos/peak-icon.png", "launcher/logos/peak-icon.png"],
  ["web/launcher/logos/peak-icon.webp", "launcher/logos/peak-icon.webp"],
  ["web/launcher/logos/roblox.png", "launcher/logos/roblox.png"],
  ["web/launcher/logos/roblox.webp", "launcher/logos/roblox.webp"],
  ["web/launcher/logos/roblox-icon.png", "launcher/logos/roblox-icon.png"],
  ["web/launcher/logos/roblox-icon.webp", "launcher/logos/roblox-icon.webp"],
  // FNAF Collection: each game's logo and icon (SteamGridDB), and the collection's icon.
  ...[...FNAF_GAMES.map(({ id }) => id), "fnafcollection"].flatMap((id) => [`${id}-icon.png`, `${id}-icon.webp`])
    .concat(FNAF_GAMES.flatMap(({ id }) => [`${id}.png`, `${id}.webp`])).map((n) => [`web/launcher/logos/${n}`, `launcher/logos/${n}`]),
  // Angry Birds Collection: each game's logo and icon (SteamGridDB), and the collection's icon.
  ...[...AB_GAMES.map(({ id }) => id), "angrybirdscollection"].flatMap((id) => [`${id}-icon.png`, `${id}-icon.webp`])
    .concat(AB_GAMES.flatMap(({ id }) => [`${id}.png`, `${id}.webp`])).map((n) => [`web/launcher/logos/${n}`, `launcher/logos/${n}`]),
  // Inter, the site's typeface (SIL Open Font License), served from here
  // instead of a font CDN that school networks may block.
  ["web/fonts/inter-latin-wght-normal.woff2", "fonts/inter-latin-wght-normal.woff2"],
  ["web/fonts/inter-latin-ext-wght-normal.woff2", "fonts/inter-latin-ext-wght-normal.woff2"],
  ["web/fonts/Inter-LICENSE.txt", "fonts/Inter-LICENSE.txt"],
  ["web/fonts/launcher-sans-latin-wght-normal.woff2", "fonts/launcher-sans-latin-wght-normal.woff2"],
  ["web/fonts/launcher-sans-latin-ext-wght-normal.woff2", "fonts/launcher-sans-latin-ext-wght-normal.woff2"],
  ["web/fonts/LauncherSans-LICENSE.txt", "fonts/LauncherSans-LICENSE.txt"],
  ["LICENSE", "LICENSE.txt"],
  ["NOTICE.md", "NOTICE.md"],
];
const ALLOWED_EXTENSIONS = new Set([".exe", ".html", ".css", ".js", ".svg", ".txt", ".md", ".png", ".webp", ".woff2", ".wasm"]);
// Screenshots of this site's own pages for the launcher's Tutorial tab: every
// .webp in that one folder, each small (no game screens in them).
const TUTORIAL_DIR = "launcher/tutorial";
const TUTORIAL_MAX_BYTES = 250 * 1024;
// The library's banner (hero) and cover (capsule) pictures: the games' official
// store art, which the user asked for (2026-10-23), one of each per game.
const ART_DIR = "launcher/art";
const ART_FILE = /^[a-z0-9]+-(hero|capsule).webp$/;
const ART_MAX_BYTES = 200 * 1024;
// Script folders published whole (.js and .css only). friends.js is the old
// friends panel, replaced by /social/ and dev/mc-social.js.
// games/gardendless holds only the page's own code: the game comes from each
// player's download and is unpacked in their browser. games/terraria the same:
// the game comes from each player's own game file, built on their PC, and
// games/gettingoverit, games/stickfight and games/stardew too. games/amongus holds
// MC-Web's own rebuild of Among Us; its art, maps and sounds come from each
// player's own game file the same way.
const FOLDERS = ["dev", "launcher", "social", "casino", "games/blackjack", "games/holdem", "games/roulette", "games/gardendless", "games/terraria", "games/terraria/play", "games/gettingoverit", "games/gettingoverit/play", "games/amongus", "games/amongus/play", "games/amongus/play/minigames", "games/stickfight", "games/stickfight/play", "games/btd6", "games/btd6/play", "games/btd6/play/js", "games/stardew", "games/stardew/play", "games/brotato", "games/brotato/play", "games/balatro", "games/balatro/play", "games/landlord", "games/landlord/play", "games/badpiggies", "games/badpiggies/play", "games/guitarhero", "games/guitarhero/play", "games/domekeeper", "games/domekeeper/play", "games/cookieclicker", "games/cookieclicker/play", "games/henrystickmin", "games/henrystickmin/play", "games/escapists2", "games/escapists2/play", "games/peak", "games/peak/play", "games/roblox", "games/roblox/vendor", "games/horizon", "games/fnaf", "games/fnaf/play", ...FNAF_GAMES.map(({ id }) => `games/${id}`), "games/angrybirds/play", "games/angrybirds/emu", "games/angrybirds/runtime", ...AB_GAMES.map(({ id }) => `games/${id}`)];
const RETIRED = new Set(["dev/friends.js"]);
// Folders whose scripts get no _routes.json exclude rule of their own (see cacheFiles).
// (each FNAF / Angry Birds Collection game folder holds only its one-line sw.js besides its pages;
// games/peak and games/balatro came after the list was full)
const ROUTES_UNLISTED = ["games/blackjack", "games/holdem", "games/roulette", "games/horizon", "games/fnaf", ...FNAF_GAMES.map(({ id }) => `games/${id}`), ...AB_GAMES.map(({ id }) => `games/${id}`), "games/peak", "games/roblox", "games/balatro", "games/landlord", "games/badpiggies", "games/guitarhero", "games/domekeeper", "games/cookieclicker", "games/henrystickmin"];

export function siteFiles(root = ROOT) {
  const files = ALLOWED.map(([from, to]) => ({ from: join(root, from), to }));
  const advancementDir = "social/minecraft-achievements";
  const advancementArt = join(root, "web", advancementDir);
  for (const name of existsSync(advancementArt) ? readdirSync(advancementArt).sort() : []) {
    if (/^(story|nether|end|adventure|husbandry)-[a-z0-9_]+\.webp$/.test(name)) {
      files.push({ from: join(advancementArt, name), to: `${advancementDir}/${name}` });
    }
  }
  const shots = join(root, "web", TUTORIAL_DIR);
  for (const name of existsSync(shots) ? readdirSync(shots).sort() : []) {
    if (!/^[a-z0-9-]+\.webp$/.test(name)) continue;
    const from = join(shots, name);
    if (statSync(from).size > TUTORIAL_MAX_BYTES) throw new Error(`${TUTORIAL_DIR}/${name} is over ${TUTORIAL_MAX_BYTES / 1024} KB`);
    files.push({ from, to: `${TUTORIAL_DIR}/${name}` });
  }
  const art = join(root, "web", ART_DIR);
  for (const name of existsSync(art) ? readdirSync(art).sort() : []) {
    if (!ART_FILE.test(name)) continue;
    const from = join(art, name);
    if (statSync(from).size > ART_MAX_BYTES) throw new Error(`${ART_DIR}/${name} is over ${ART_MAX_BYTES / 1024} KB`);
    files.push({ from, to: `${ART_DIR}/${name}` });
  }
  // The casino's card faces (public domain, web/casino/ART-LICENSES.md).
  const cards = join(root, "web", "casino", "cards");
  for (const name of existsSync(cards) ? readdirSync(cards).sort() : []) {
    if (/^[2-9TJQKA][cdhs]\.svg$/.test(name)) files.push({ from: join(cards, name), to: `casino/cards/${name}` });
  }
  for (const folder of FOLDERS) {
    for (const name of readdirSync(join(root, "web", folder)).sort()) {
      const to = `${folder}/${name}`;
      if (/.(js|css)$/.test(name) && !RETIRED.has(to)) files.push({ from: join(root, "web", folder, name), to });
    }
  }
  for (const file of files) {
    if (!ALLOWED_EXTENSIONS.has(extname(file.to))) throw new Error(`refusing to publish ${file.to}`);
    if (!statSync(file.from).isFile()) throw new Error(`missing ${file.from}`);
  }
  const payload = Object.fromEntries(["mjs", "ps1"].map((ext) =>
    [`stream-desktop.${ext}`, readFileSync(join(root, "tools", `stream-desktop.${ext}`)).toString("base64")]));
  const bootstrap = [
    "const fs=require('node:fs'),os=require('node:os'),p=require('node:path'),cp=require('node:child_process');",
    "const lines=fs.readFileSync(process.argv[1],'utf8').trimEnd().split(/\\r?\\n/);",
    "const payload=JSON.parse(lines.pop()),origin=lines.pop();",
    "const dir=fs.mkdtempSync(p.join(os.tmpdir(),'launcher-stream-'));",
    "try{for(const [name,bytes] of Object.entries(payload))fs.writeFileSync(p.join(dir,name),Buffer.from(bytes,'base64'));",
    "const run=cp.spawnSync(process.execPath,[p.join(dir,'stream-desktop.mjs'),origin,'0','--open'],{stdio:'inherit'});",
    "process.exitCode=run.status??1;}finally{fs.rmSync(dir,{recursive:true,force:true});}",
  ].join("");
  files.push({ to: "streaming/start-streaming.cmd.txt", text: [
    "@echo off", "setlocal", "where node >nul 2>&1", "if errorlevel 1 (echo Install Node.js, then open this file again. & pause & exit /b 1)",
    `node -e "${bootstrap}" "%~f0"`, "if errorlevel 1 pause", "exit /b", "https://mcweb-8ek.pages.dev", JSON.stringify(payload), "",
  ].join("\r\n") });
  return files;
}

// Ready-made worlds are the one payload the site carries besides the shell:
// worlds/worlds.json and the zips it lists, nothing else from that folder.
// Each zip is opened: it must hold a level.dat and nothing that could be game
// code, textures or sounds (a world is block data only).
// The site carries them as .bin, not .zip: Cloudflare Pages' drag-and-drop
// upload takes "a zip file or a folder", and a folder with .zip files inside
// failed to upload. The staged worlds.json names the .bin files and keeps the
// .zip name for the download link.
const WORLD_FILE = /^[a-z0-9][a-z0-9-]{0,62}\.zip$/;
const WORLD_FORBIDDEN = /\.(class|jar|wasm|js|mjs|html?|png|jpe?g|ogg|mp3|mcweb|exe|dll|so|dylib)$/i;

/** Entry names from a zip's central directory. */
export function zipNames(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let at = bytes.byteLength - 22; at >= Math.max(0, bytes.byteLength - 0xffff - 22); at--) {
    if (view.getUint32(at, true) === 0x06054b50) { eocd = at; break; }
  }
  if (eocd < 0) throw new Error("not a zip archive");
  const names = [];
  let at = view.getUint32(eocd + 16, true);
  while (at + 46 <= bytes.byteLength && view.getUint32(at, true) === 0x02014b50) {
    const length = view.getUint16(at + 28, true);
    names.push(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + length)));
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return names;
}

export function worldFiles(root = ROOT) {
  const dir = join(root, "worlds");
  const manifestPath = join(dir, "worlds.json");
  if (!existsSync(manifestPath)) return [];
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const files = [];
  const hosted = [];
  for (const world of manifest.worlds || []) {
    if (!WORLD_FILE.test(String(world.file))) throw new Error(`refusing to publish world file ${world.file}`);
    const from = join(dir, world.file);
    const names = zipNames(readFileSync(from));
    if (!names.some((name) => name === "level.dat" || name.endsWith("/level.dat"))) {
      throw new Error(`${world.file} has no level.dat, so it is not a world`);
    }
    const forbidden = names.find((name) => WORLD_FORBIDDEN.test(name));
    if (forbidden) throw new Error(`refusing to publish ${world.file}: it contains ${forbidden}`);
    if (statSync(from).size !== world.bytes) throw new Error(`worlds.json has a stale size for ${world.file}`);
    const file = world.file.replace(/.zip$/, ".bin");
    files.push({ from, to: `worlds/${file}` });
    hosted.push({ ...world, file, download: world.file });
  }
  const text = `${JSON.stringify({ ...manifest, worlds: hosted }, null, 1)}
`;
  return [{ text, to: "worlds/worlds.json" }, ...files];
}

// ---- caching ----
// Pages are checked with the server on every visit. The scripts and styles
// they load by tag are published a second time under /_v/<build>/ (the build
// id hashes all of them), and the pages point there. Those copies never
// change, so browsers keep them for a year and use them without asking the
// server; the next deploy brings a new build id. Module scripts keep their
// address: their imports (Terraria's game runtime) resolve next to them.
const VERSIONED = /\.(js|css)$/;
const TAG_REF = /<(script|link)\b[^>]*>/gi;

/** A page with its classic scripts and stylesheets pointed at /_v/<build>/. */
export function versionRefs(html, page, published, build) {
  const dir = page.includes("/") ? page.slice(0, page.lastIndexOf("/") + 1) : "";
  return html.replace(TAG_REF, (tag, name) => {
    if (/\stype=["']?module/i.test(tag)) return tag;
    if (name.toLowerCase() === "link" && !/\srel=["']?stylesheet/i.test(tag) &&
        !(/\srel=["']?preload/i.test(tag) && /\sas=["']?style/i.test(tag))) return tag;
    return tag.replace(/(\s(?:src|href)=")([^"]+)(")/i, (m, before, ref, after) => {
      if (/^[a-z][a-z0-9+.-]*:|^\/\/|[?#]/i.test(ref)) return m;
      const path = ref.startsWith("/") ? ref.slice(1) : posix.normalize(dir + ref);
      return published.has(path) ? `${before}/_v/${build}/${path}${after}` : m;
    });
  });
}

const HEADERS = `/_v/*
  Cache-Control: public, max-age=31536000, immutable
/launcher/logos/*
  Cache-Control: public, max-age=86400, stale-while-revalidate=604800
/launcher/tutorial/*
  Cache-Control: public, max-age=86400, stale-while-revalidate=604800
/launcher/art/*
  Cache-Control: public, max-age=86400, stale-while-revalidate=604800
/mcweb-icon.svg
  Cache-Control: public, max-age=86400, stale-while-revalidate=604800
/fonts/*
  Cache-Control: public, max-age=2592000, stale-while-revalidate=31536000
/streaming/ffmpeg/parts/*
  Cache-Control: public, max-age=31536000, immutable
`;

/**
 * Adds the versioned copies, _headers, and _routes.json. The routes keep the
 * games' published scripts and styles away from the game-page sign-in check
 * (functions/games/_middleware.js), which only pages need.
 */
export function cacheFiles(files) {
  const assets = files.filter((f) => f.text === undefined && VERSIONED.test(f.to));
  const hash = createHash("sha256");
  for (const f of assets) hash.update(f.to).update("\0").update(readFileSync(f.from)).update("\0");
  const build = hash.digest("hex").slice(0, 12);
  const published = new Set(assets.map((f) => f.to));
  const out = files.map((f) => (f.text === undefined && f.to.endsWith(".html")
    ? { ...f, text: versionRefs(readFileSync(f.from, "utf8"), f.to, published, build) } : f));
  for (const f of assets) out.push({ from: f.from, to: `_v/${build}/${f.to}` });
  // A games folder with no page in or under it (only scripts) is one wildcard
  // rule, which keeps the list under Cloudflare's 100.
  const pages = files.filter((f) => f.to.endsWith(".html")).map((f) => f.to);
  const unlisted = (to) => ROUTES_UNLISTED.some((d) => to.startsWith(d + "/"));
  const whole = FOLDERS.filter((d) => d.startsWith("games/") && !pages.some((p) => p.startsWith(d + "/")) && !unlisted(d + "/"));
  const inWhole = (to) => whole.some((d) => to.startsWith(d + "/"));
  // Games whose scripts aren't listed (the list was full): their scripts still
  // reach the sign-in check, which passes anything that isn't a page straight
  // through, without a database lookup.
  const exclude = [
    ...whole.map((d) => `/${d}/*`),
    ...files.filter((f) => f.to.startsWith("games/") && !f.to.endsWith(".html") && !inWhole(f.to) && !unlisted(f.to)).map((f) => "/" + f.to),
  ];
  // /mcweb/* is the MC-Web server's game socket and the laptop's address check-in;
  // /horizon/* the Horizon server's (functions/horizon/).
  const routes = { version: 1, include: ["/api/*", "/games/*", "/mcweb/*", "/horizon/*"], exclude };
  if (routes.include.length + exclude.length > 100) throw new Error(`_routes.json takes at most 100 rules (this would be ${routes.include.length + exclude.length}: ${exclude.join(" ")})`);
  out.push({ text: HEADERS, to: "_headers" }, { text: `${JSON.stringify(routes, null, 1)}\n`, to: "_routes.json" });
  return { files: out, build };
}

// The site shell (the social layer, the launcher and site.css, which every page
// loads) is published minified: about 40% less script for a Chromebook to
// download and parse. Only the published copies: web/ stays as written, and the
// games' own scripts are published as written.
const MINIFY = /^(?:_v\/[0-9a-f]{12}\/)?(?:(?:social|launcher)\/[^/]+\.(?:js|css)|site\.css)$/;
const ESBUILD = "esbuild@0.28.2";

/** Minifies the staged shell files in place (esbuild, no bundling: each file stays one file). */
export function minifyShell(out, files) {
  const targets = files.filter((f) => MINIFY.test(f.to)).map((f) => f.to);
  if (!targets.length) return 0;
  const run = spawnSync("npx", ["--yes", ESBUILD, ...targets, "--minify", "--charset=utf8", "--outdir=.", "--outbase=.", "--allow-overwrite", "--log-level=warning"],
    { cwd: out, shell: process.platform === "win32", stdio: "inherit" });
  if (run.status !== 0) throw new Error("minifying the site shell failed");
  return targets.length;
}

// FFmpeg for the Windows streaming app's graphics-card capture
// (tools/stream-app/pack-ffmpeg.mjs): manifest.json, its gzip parts (each under
// Pages' 25 MiB limit, named by content, checked here against the manifest), and the
// GPL license + source pointer that must travel with it. Nothing else from that folder.
const FFMPEG_PART = /^ffmpeg-[0-9a-f]{12}\.gz\.\d{1,2}\.bin$/;
const FFMPEG_PART_MAX = 24 * 1024 * 1024;

export function ffmpegFiles(root = ROOT) {
  const dir = join(root, "tools", "stream-app", "ffmpeg");
  const manifestPath = join(dir, "manifest.json");
  if (!existsSync(manifestPath)) return [];
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const files = [{ from: manifestPath, to: "streaming/ffmpeg/manifest.json" }];
  let total = 0;
  for (const part of manifest.parts || []) {
    if (!FFMPEG_PART.test(String(part.file))) throw new Error(`refusing to publish FFmpeg part ${part.file}`);
    const from = join(dir, part.file);
    const bytes = readFileSync(from);
    if (bytes.length !== part.size || bytes.length > FFMPEG_PART_MAX) throw new Error(`${part.file} has the wrong size`);
    if (createHash("sha256").update(bytes).digest("hex") !== part.sha256) throw new Error(`${part.file} doesn't match manifest.json`);
    total += bytes.length;
    files.push({ from, to: `streaming/ffmpeg/parts/${part.file}` });
  }
  if (!files[1] || total !== manifest.packedSize) throw new Error("tools/stream-app/ffmpeg/manifest.json is stale; run pack-ffmpeg.mjs");
  for (const name of ["LICENSE.txt", "SOURCE.txt"]) {
    if (!existsSync(join(dir, name))) throw new Error(`FFmpeg ships without ${name}`);
    files.push({ from: join(dir, name), to: `streaming/ffmpeg/${name}` });
  }
  return files;
}

export function stageSite(out, root = ROOT) {
  // Ready-made worlds were dropped from the site (2026-10-19).
  const files = [...cacheFiles(siteFiles(root)).files, ...ffmpegFiles(root)];
  if (existsSync(out)) rmSync(out, { recursive: true, force: true });
  for (const file of files) {
    const target = join(out, file.to);
    mkdirSync(dirname(target), { recursive: true });
    if (file.text !== undefined) writeFileSync(target, file.text);
    else copyFileSync(file.from, target);
  }
  return files;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outIndex = process.argv.indexOf("--out");
  const out = resolve(outIndex >= 0 ? process.argv[outIndex + 1] : join(ROOT, "dist", "site"));
  const files = stageSite(out);
  if (!process.argv.includes("--no-minify")) console.log(`minified ${minifyShell(out, files)} shell files`);
  const bytes = files.reduce((sum, file) => sum + (file.text !== undefined ? Buffer.byteLength(file.text) : statSync(file.from).size), 0);
  console.log(`staged ${files.length} files (${(bytes / 1024).toFixed(0)} KB) in ${out}`);
  for (const file of files) console.log(`  ${file.to}`);
}
