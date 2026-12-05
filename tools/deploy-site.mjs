#!/usr/bin/env node
// Deploys the launcher site to BOTH Cloudflare Pages projects:
//   mcweb          -> https://learnacad.dev (main address; its custom domain) and https://mcweb-8ek.pages.dev
//   backuplauncher -> https://backuplauncher.pages.dev  (backup for networks that block the main one)
// Both use the same database (D1 mcweb-friends) and realtime worker (mcweb-rt) through wrangler.toml,
// so accounts, friends, chat, servers and the Horizon server are shared; only the address differs.
//
// Run from the mcweb folder:  node tools/deploy-site.mjs            (check, stage, deploy both)
//                             node tools/deploy-site.mjs --no-stage (deploy the dist/site already staged)
import { execSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
process.chdir(root); // deploy from the mcweb root, or the functions/ folder is left out and the API goes down
const PROJECTS = ["mcweb", "backuplauncher", "gamelauncher", "studyportal", "mathworksheets", "readinghub", "classarchive"];
const run = (cmd) => execSync(cmd, { stdio: "inherit", cwd: root });

// node --check every API and site script first.
const files = [];
const walk = (dir) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(m?js)$/.test(f)) files.push(p); } };
for (const d of ["server", "functions", "web/launcher", "web/social"]) walk(join(root, d));
for (const f of files) execSync(`node --check "${f}"`, { stdio: "inherit" });
console.log(`Checked ${files.length} scripts.`);

if (!process.argv.includes("--no-stage")) run("node tools/stage-site.mjs");
for (const p of PROJECTS) {
  console.log(`\n== Deploying to ${p}`);
  run(`npx wrangler pages deploy dist/site --project-name ${p} --branch main --commit-dirty=true`);
}
console.log("\nDeployed to: https://learnacad.dev, https://mcweb-8ek.pages.dev, https://backuplauncher.pages.dev, https://gamelauncher.pages.dev, https://studyportal-ay5.pages.dev, https://mathworksheets-bz8.pages.dev, https://readinghub.pages.dev, https://classarchive.pages.dev");
