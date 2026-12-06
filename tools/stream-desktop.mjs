import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import os from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const origin = process.argv[2] || "https://mcweb-8ek.pages.dev";
const monitor = process.argv[3] || "0";
const site = new URL(origin);
if (site.protocol !== "https:" || site.origin !== origin || !/^(?:[0-9]|[12][0-9]|3[0-2])$/.test(monitor)) {
  throw new Error("Usage: node tools/stream-desktop.mjs [exact HTTPS launcher origin] [monitor index, 0 for primary]");
}
if (process.platform !== "win32") throw new Error("Desktop input requires a Windows host.");

const host = "127.0.0.1";
const port = 47981;
const token = randomBytes(32);
const validKey = (key) => typeof key === "string" && /^[a-f0-9]{64}$/.test(key)
  && timingSafeEqual(token, Buffer.from(key, "hex"));

const worker = spawn("powershell.exe", [
  "-NoLogo", "-NoProfile", "-NonInteractive", "-File",
  fileURLToPath(new URL("./stream-desktop.ps1", import.meta.url)), "-Monitor", monitor,
], { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
try { os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch { /* keep the default */ }
let lastKeep = 0;
const release = "R\n";
// One short line per event. The Windows side parses it in compiled code.
const unit = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const padLimits = [65535, 255, 255, 32767, 32767, 32767, 32767];
function line(e) {
  const down = typeof e.down === "boolean" ? +e.down : -1;
  switch (e.t) {
    case "release": return "R";
    case "keep": return "K";
    case "key": return typeof e.code === "string" && /^[A-Za-z0-9]{1,20}$/.test(e.code) && down >= 0 ? `k ${e.code} ${down}` : null;
    case "button":
      if (!int(e.b, 0, 2) || down < 0) return null;
      return unit(e.x) && unit(e.y) ? `b ${e.b} ${down} ${e.x} ${e.y}` : `b ${e.b} ${down}`;
    case "move": return unit(e.x) && unit(e.y) ? `m ${e.x} ${e.y}` : null;
    case "relative": return int(e.x, -2048, 2048) && int(e.y, -2048, 2048) ? `r ${e.x} ${e.y}` : null;
    case "wheel": return int(e.y, -480, 480) ? `w ${e.y}` : null;
    case "pad":
      return Array.isArray(e.s) && e.s.length === 7 && e.s.every((v, i) => int(v, i < 3 ? 0 : -padLimits[i], padLimits[i]))
        ? `p ${e.s.join(" ")}` : null;
    default: return null;
  }
}
const send = (line) => !worker.stdin.destroyed && worker.stdin.write(line);
const watchdog = setInterval(() => {
  if (lastKeep && Date.now() - lastKeep > 8000) {
    lastKeep = 0;
    send(release);
  }
}, 250);

const server = createServer({ requestTimeout: 3000, headersTimeout: 2500 }, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const finish = (status) => { res.writeHead(status); res.end(); };
  if (req.headers.host !== `${host}:${port}` || req.headers.origin !== origin || req.url !== "/input") {
    return finish(403);
  }
  res.setHeader("Access-Control-Allow-Origin", origin);
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "POST");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Stream-Key");
    res.setHeader("Access-Control-Max-Age", "600");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
    return finish(204);
  }
  if (req.method !== "POST" || !validKey(req.headers["x-stream-key"])) return finish(403);
  if (req.headers["content-type"] !== "application/json") return finish(400);
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 8192) return finish(413);
      chunks.push(chunk);
    }
    const events = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!Array.isArray(events) || events.length > 64 || events.some((e) => !e || typeof e.t !== "string")) return finish(400);
    if (worker.stdin.destroyed || worker.stdin.writableLength > 8192) return finish(503);
    for (const e of events) {
      if (e.t === "keep") lastKeep = Date.now();
      else if (e.t === "release") lastKeep = 0;
    }
    const lines = events.map(line).filter(Boolean);
    if (lines.length) send(lines.join("\n") + "\n");
    finish(204);
  } catch {
    if (!res.destroyed) finish(400);
  }
});
server.setTimeout(2500, (socket) => socket.destroy());
server.on("connection", (socket) => socket.setNoDelay(true));

let stopping = false;
function stop(error) {
  if (stopping) return;
  stopping = true;
  if (error) { console.error(error); process.exitCode = 1; }
  clearInterval(watchdog);
  server.close();
  server.closeAllConnections();
  if (!worker.stdin.destroyed) worker.stdin.end(release);
}
worker.stdin.on("error", (e) => stop(e.message));
worker.on("error", (e) => stop(e.message));
worker.on("exit", (code) => stop(`Windows input process exited (${code}).`));
server.on("error", (e) => stop(e.message));
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

const output = createInterface({ input: worker.stdout });
output.once("line", (screen) => {
  if (stopping) return;
  server.listen(port, host, () => {
    console.log(`Launcher: ${origin}\nSelect this same screen in the browser: ${screen}\nPairing key: ${token.toString("hex")}`);
    console.log("Keep this terminal open. Press Ctrl+C to stop remote input.");
    if (process.argv.includes("--open")) {
      const url = new URL("/", origin);
      url.hash = `/streaming/pair/${token.toString("hex")}`;
      const browser = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url.href], { stdio: "ignore" });
      browser.on("error", () => console.log("Open Streaming in your browser to pair manually."));
    }
  });
});
