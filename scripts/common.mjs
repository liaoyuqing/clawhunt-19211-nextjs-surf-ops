import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LOOPBACK = ["127", "0", "0", "1"].join(".");
export const REPORTS = path.join(ROOT, "reports");
export const LOGS = path.join(REPORTS, "logs");

export function ensureDirs() {
  fs.mkdirSync(LOGS, { recursive: true });
}

export function ensureDeps(log = console.log) {
  const marker = path.join(ROOT, "workspace", "node_modules", "next", "package.json");
  if (fs.existsSync(marker)) return;
  log("workspace/node_modules 缺失：在 workspace 执行 npm ci（需要访问 npm 仓库一次）...");
  const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["ci", "--no-audit", "--no-fund"], {
    cwd: path.join(ROOT, "workspace"), stdio: "inherit", shell: process.platform === "win32", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  if (r.status !== 0) throw new Error("workspace npm ci 失败: " + r.status);
  if (!fs.existsSync(marker)) throw new Error("npm ci 后仍未找到 next 依赖");
}

export function copyTree(src, dest, skip = new Set()) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(ent.name)) continue;
    const s = path.join(src, ent.name), d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyTree(s, d, skip);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

export function safeName(name) {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "-");
}

export function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

export function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map((k) => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value);
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, LOOPBACK, () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

export function runNode(args, opts = {}) {
  return spawnSync(process.execPath, args, { encoding: "utf8", ...opts });
}

export function runNpm(args, cwd) {
  return spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", args, {
    cwd, encoding: "utf8", shell: process.platform === "win32", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
}

export function buildApp(appDir, logFile, timeoutMs = 420000) {
  const nextBin = path.join(appDir, "node_modules", "next", "dist", "bin", "next");
  const start = Date.now();
  const r = spawnSync(process.execPath, [nextBin, "build"], {
    cwd: appDir, encoding: "utf8", timeout: timeoutMs,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" },
  });
  const out = (r.stdout || "") + (r.stderr || "");
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, out, "utf8");
  if (r.error) fs.appendFileSync(logFile, "\nERROR: " + (r.error.message || String(r.error)) + "\n");
  return { ok: r.status === 0, status: r.status, durationMs: Date.now() - start, output: out };
}

export async function startApp(appDir, { dbPath, logFile, timeoutMs = 150000 }) {
  const port = await freePort();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const fd = fs.openSync(logFile, "w");
  const nextBin = path.join(appDir, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, "start", "-p", String(port), "-H", LOOPBACK], {
    cwd: appDir,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", HAIYAN_TEST_MODE: "1", HAIYAN_DB_PATH: dbPath, PORT: String(port) },
    stdio: ["ignore", fd, fd],
  });
  const base = "http://" + LOOPBACK + ":" + port;
  const t0 = Date.now();
  let ready = false;
  while (Date.now() - t0 < timeoutMs) {
    if (child.exitCode !== null) break;
    try {
      const r = await fetch(base + "/api/health", { signal: AbortSignal.timeout(2000) });
      if (r.ok) { ready = true; break; }
    } catch { /* 尚未就绪 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  try { fs.closeSync(fd); } catch { /* 已关闭 */ }
  if (!ready) {
    stopApp(child);
    throw new Error("服务器未在限定时间内就绪，日志: " + logFile);
  }
  return {
    child, port, base, readyMs: Date.now() - t0,
    stop() { stopApp(child); },
  };
}

export function stopApp(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  } catch { /* 已退出 */ }
}

export function removeTree(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 400 }); } catch { /* Windows 文件句柄延迟释放 */ }
}

export async function importSuite() {
  return import(pathToFileURL(path.join(ROOT, "grader", "suite.mjs")).href);
}

export function writeReport(name, data) {
  fs.mkdirSync(REPORTS, { recursive: true });
  fs.writeFileSync(path.join(REPORTS, name), JSON.stringify(data, null, 2) + "\n", "utf8");
}

export function linkNodeModules(appDir) {
  const target = path.join(ROOT, "workspace", "node_modules");
  const link = path.join(appDir, "node_modules");
  if (fs.existsSync(link)) return;
  fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
}
