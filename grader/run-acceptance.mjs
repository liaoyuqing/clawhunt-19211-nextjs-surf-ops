#!/usr/bin/env node
// 用法: node grader/run-acceptance.mjs --base http://<host>:<port> --db <sqlite 文件> --out <报告 json>
import fs from "node:fs";
import path from "node:path";
import { runAcceptance } from "./suite.mjs";

function arg(name, def = undefined) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}
const base = arg("base");
if (!base) { console.error("缺少 --base"); process.exit(2); }
const out = arg("out", path.join(process.cwd(), "acceptance-report.json"));
const dbPath = arg("db");

const startedAt = new Date().toISOString();
const t0 = Date.now();
const result = await runAcceptance(base, {
  dbPath,
  onProgress: (id, ok, msg) => console.log((ok ? "PASS " : "FAIL ") + id + (ok ? "" : " :: " + msg)),
});
const report = {
  kind: "acceptance",
  startedAt,
  finishedAt: new Date().toISOString(),
  durationMs: Date.now() - t0,
  base,
  dbPathProvided: Boolean(dbPath),
  ...result,
};
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n", "utf8");
console.log("TOTAL " + result.total + " PASSED " + result.passed + " FAILED " + result.failed + " OK=" + result.ok);
process.exit(result.ok ? 0 : 1);
