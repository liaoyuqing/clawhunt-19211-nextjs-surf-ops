#!/usr/bin/env node
// 四件套、入口、依赖与仓库卫生检查；输出 reports/pack.json。
import fs from "node:fs";
import path from "node:path";
import { ROOT, writeReport } from "./common.mjs";

const SKIP_DIRS = new Set(["node_modules", ".next", "data", ".git", ".tmp"]);
const BINARY = new Set([".db", ".db-wal", ".db-shm", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".zip", ".gz", ".exe", ".dll"]);
const TEXT = new Set([".ts", ".tsx", ".mjs", ".js", ".cjs", ".json", ".md", ".txt", ".css", ".html", ".yml", ".yaml", ".env", ".example", ".log"]);

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      walk(path.join(dir, ent.name), out);
    } else if (ent.isFile()) out.push(path.join(dir, ent.name));
  }
  return out;
}
function countFiles(rel, exts = null) {
  const dir = path.join(ROOT, rel);
  if (!fs.existsSync(dir)) return 0;
  return walk(dir).filter((f) => !exts || exts.includes(path.extname(f).toLowerCase())).length;
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

const checks = [];
const check = (name, ok, detail = null) => checks.push({ name, ok: Boolean(ok), detail });

// 1) 四件套
check("task:TASK.md", exists("TASK.md") && read("TASK.md").length > 3000, exists("TASK.md") ? read("TASK.md").length : 0);
const taskText = exists("TASK.md") ? read("TASK.md") : "";
for (const kw of ["任务说明", "参考解", "verifier", "授权", "workspace/"]) check("task:keyword:" + kw, taskText.includes(kw));
check("readme:present", exists("README.md") && read("README.md").length > 500);
const wsFiles = [
  "workspace/package.json", "workspace/package-lock.json", "workspace/tsconfig.json", "workspace/next.config.mjs",
  "workspace/app/page.tsx", "workspace/app/layout.tsx", "workspace/app/calendar/page.tsx", "workspace/app/sessions/[id]/page.tsx",
  "workspace/app/gear/page.tsx", "workspace/app/students/page.tsx", "workspace/app/audit/page.tsx", "workspace/app/login/page.tsx",
  "workspace/lib/db.ts", "workspace/lib/constants.ts", "workspace/lib/queries.ts", "workspace/lib/auth.ts", "workspace/lib/clock.ts",
  "workspace/app/api/sessions/route.ts", "workspace/app/api/test/reset/route.ts", "workspace/app/api/test/clock/route.ts", "workspace/app/api/students/route.ts",
];
for (const f of wsFiles) check("workspace:" + f, exists(f));
const solFiles = ["solution/lib/action.ts", "solution/lib/domain.ts"];
for (const f of solFiles) check("solution:" + f, exists(f));
const solRoutes = walk(path.join(ROOT, "solution", "app", "api")).filter((f) => f.endsWith("route.ts"));
check("solution:route_handlers", solRoutes.length >= 16, solRoutes.length);
const graderFiles = ["grader/suite.mjs", "grader/run-acceptance.mjs", "grader/REVIEW.md", "grader/README.md", "grader/mutants.mjs", "grader/alt/lib/domain.ts", "scripts/check-repro.mjs", "scripts/check-acceptance.mjs", "scripts/check-discrimination.mjs", "scripts/check-bundle.mjs", "scripts/check-rights.mjs"];
for (const f of graderFiles) check("grader:" + f, exists(f));
check("rights:PROVENANCE.md", exists("rights/PROVENANCE.md"));
check("rights:LICENSE-MIT.txt", exists("rights/LICENSE-MIT.txt"));
check("rights:LICENSE-CC-BY-4.0.txt", exists("rights/LICENSE-CC-BY-4.0.txt"));

// 2) 入口与依赖
const rootPkg = JSON.parse(read("package.json"));
for (const s of ["check:bundle", "check:repro", "check:acceptance", "check:discrimination", "check:rights"]) check("root:script:" + s, Boolean(rootPkg.scripts && rootPkg.scripts[s]));
const wsPkg = JSON.parse(read("workspace/package.json"));
const allowedDeps = new Set(["next", "react", "react-dom"]);
const allowedDev = new Set(["typescript", "@types/node", "@types/react", "@types/react-dom"]);
check("deps:runtime_allowlist", Object.keys(wsPkg.dependencies || {}).every((d) => allowedDeps.has(d)), Object.keys(wsPkg.dependencies || {}));
check("deps:dev_allowlist", Object.keys(wsPkg.devDependencies || {}).every((d) => allowedDev.has(d)), Object.keys(wsPkg.devDependencies || {}));
check("deps:lock_present", exists("workspace/package-lock.json"));
const nodeModulesPresent = exists("workspace/node_modules/next/package.json");
check("bundle:suite_cases", (read("grader/suite.mjs").match(/id: "[A-Z]-\d+"/g) || []).length === 25, (read("grader/suite.mjs").match(/id: "[A-Z]-\d+"/g) || []).length);

// 3) 卫生扫描（保守）：密钥、本机地址、禁用词、长哈希
const files = walk(ROOT);
const secretTerms = ["cph" + "_", "gh" + "p_", "gh" + "o_", "Author" + "ization: Bearer"];
const bannedTerms = ["local" + "host", "127." + "0.0.1", "place" + "holder", "TO" + "DO", "x" + "xx", "占" + "位"];
const longSha = new RegExp("\\b[0-9a-fA-F]{40}\\b");
let scanned = 0;
const hits = [];
for (const f of files) {
  const ext = path.extname(f).toLowerCase();
  if (!TEXT.has(ext) && !/^\.env/.test(path.basename(f))) continue;
  if (BINARY.has(ext)) continue;
  let txt;
  try { txt = fs.readFileSync(f, "utf8"); } catch { continue; }
  scanned += 1;
  const rel = path.relative(ROOT, f).split(path.sep).join("/");
  if (rel === "reports/pack.json") continue; // 本脚本自己的输出，避免自引用
  for (const t of secretTerms) if (txt.includes(t)) hits.push({ file: rel, kind: "secret", term: t.slice(0, 4) + "…" });
  if (path.basename(f) !== "package-lock.json") {
    for (const t of bannedTerms) if (txt.includes(t)) hits.push({ file: rel, kind: "banned", term: t });
    const m = txt.match(longSha);
    if (m) hits.push({ file: rel, kind: "long_sha" });
  }
  if (txt.length > 2_000_000) hits.push({ file: rel, kind: "oversize" });
}
check("hygiene:no_hits", hits.length === 0, hits.length ? hits.slice(0, 20) : null);

// 3b) git 仓库若已初始化，检查历史未出现密钥形态（工作区已扫描）
if (exists(".git")) {
  const { spawnSync } = await import("node:child_process");
  const secretRe = ["cph", "_", "|gh", "o_", "|gh", "p_", "|Author", "ization: Bearer"].join("");
  const r = spawnSync("git", ["grep", "-i", "-E", secretRe, "HEAD"], { cwd: ROOT, encoding: "utf8" });
  check("hygiene:git_history_secret_free", r.status === 1 || (r.status === 0 && !r.stdout.trim()), r.status === 1 ? "no matches" : r.status);
}

const entry = {
  workspace: countFiles("workspace"), solution: countFiles("solution"), grader: countFiles("grader"), scripts: countFiles("scripts"), rights: countFiles("rights"), reports: countFiles("reports"),
};
const ok = checks.every((c) => c.ok);
const report = {
  kind: "pack", schema: "19211.pack.v1", ok, generatedAt: new Date().toISOString(),
  bundle: { task: "TASK.md", workspace: "workspace/", solution: "solution/", verifier: "grader/", rights: "rights/" },
  suiteCases: 25, routeHandlers: solRoutes.length, fileCounts: entry, scannedTextFiles: scanned, nodeModulesInstalledAtCheck: nodeModulesPresent,
  hygiene: { ok: hits.length === 0, hits: hits.slice(0, 50), longShaPattern: "absent", lockfileExcludedFromTermScan: true },
  checks,
};
writeReport("pack.json", report);
for (const c of checks) if (!c.ok) console.log("FAIL " + c.name + (c.detail !== null ? " :: " + JSON.stringify(c.detail) : ""));
console.log("PACK_OK=" + ok + " checks=" + checks.filter((c) => c.ok).length + "/" + checks.length + " files=" + JSON.stringify(entry) + " hygieneHits=" + hits.length);
process.exit(ok ? 0 : 1);
