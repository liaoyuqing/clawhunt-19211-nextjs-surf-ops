#!/usr/bin/env node
// 四件套、入口、依赖与仓库卫生检查；输出 reports/pack.json。
// 卫生扫描只针对“会被提交的仓库内容”：git 仓库优先用 git ls-files 的跟踪清单（本地被忽略的平台元数据不参与），
// 非 git 目录回退为目录遍历。同时硬性检查平台/交付过程元数据不会进入仓库。
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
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
function git(args, input) {
  return spawnSync("git", args, { cwd: ROOT, encoding: "utf8", input });
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const toAbs = (rel) => path.join(ROOT, ...rel.split("/"));
const toRel = (abs) => path.relative(ROOT, abs).split(path.sep).join("/");

const checks = [];
const check = (name, ok, detail = null) => checks.push({ name, ok: Boolean(ok), detail });
const hasGit = exists(".git");
let tracked = [];
if (hasGit) {
  const r = git(["ls-files", "-z"]);
  if (r.status === 0 && typeof r.stdout === "string") tracked = r.stdout.split("\0").filter(Boolean);
}
const trackedSet = new Set(tracked);
function countFiles(rel) {
  if (hasGit && tracked.length) return tracked.filter((f) => f === rel || f.startsWith(rel + "/")).length;
  const dir = path.join(ROOT, rel);
  if (!fs.existsSync(dir)) return 0;
  return walk(dir).length;
}
function trackedOrWalk(prefix) {
  if (hasGit && tracked.length) return tracked.filter((f) => f.startsWith(prefix)).map(toAbs);
  return walk(path.join(ROOT, prefix));
}

// 0) 平台/交付过程元数据不得进入公开仓库
const INTERNAL_PATTERNS = [/^REQUIREMENT\.md$/, /^problem\.json$/, /^session-id\.txt$/, /^REVIEW\.md$/, /^HANDOFF\.md$/, /^BLOCKER\.md$/, /^assets\.json$/, /^.*-assets\.json$/, /^REVIEW-ROUND-.*\.md$/, /^rework-.*\.txt$/, /^precheck.*\.json$/, /^status.*\.json$/, /^submit.*\.json$/, /^pq-.*\.log$/, /^.*-server\.log$/];
const isInternalMeta = (rel) => !rel.includes("/") && INTERNAL_PATTERNS.some((re) => re.test(rel));
const REQUIRED_IGNORES = ["/REQUIREMENT.md", "/problem.json", "/session-id.txt", "/REVIEW.md", "/HANDOFF.md", "/BLOCKER.md", "/assets.json", "/*-assets.json"];
const ignoreLines = exists(".gitignore") ? read(".gitignore").split(/\r?\n/).map((s) => s.trim()) : [];
for (const pat of REQUIRED_IGNORES) check("gitignore:has:" + pat, ignoreLines.includes(pat));
if (hasGit && tracked.length) {
  const leakedTracked = tracked.filter(isInternalMeta);
  check("hygiene:internal_metadata_not_tracked", leakedTracked.length === 0, leakedTracked.length ? leakedTracked : null);
  const present = fs.readdirSync(ROOT).filter((n) => fs.statSync(path.join(ROOT, n)).isFile() && isInternalMeta(n));
  const notIgnored = present.filter((n) => git(["check-ignore", "-q", "--", n]).status !== 0);
  check("hygiene:internal_metadata_ignored_locally", notIgnored.length === 0, notIgnored.length ? notIgnored : (present.length ? "present & ignored: " + present.join(",") : "none present"));
} else {
  const present = fs.readdirSync(ROOT).filter((n) => fs.statSync(path.join(ROOT, n)).isFile() && isInternalMeta(n));
  check("hygiene:internal_metadata_not_in_tree", present.length === 0, present.length ? present : null);
}
const attrLines = exists(".gitattributes") ? read(".gitattributes").split(/\r?\n/).map((s) => s.trim()) : [];
check("hygiene:gitattributes_lf", attrLines.includes("* text=auto eol=lf"));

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
const solRoutes = trackedOrWalk("solution/app/api").filter((f) => f.endsWith("route.ts"));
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

// 3) 卫生扫描（保守）：密钥、本机地址、禁用词、长哈希；只扫会被提交的内容
const scanFiles = hasGit && tracked.length ? tracked.map(toAbs) : walk(ROOT).filter((f) => !isInternalMeta(toRel(f)));
const secretTerms = ["cph" + "_", "gh" + "p_", "gh" + "o_", "Author" + "ization: Bearer"];
const bannedTerms = ["local" + "host", "127." + "0.0.1", "place" + "holder", "TO" + "DO", "x" + "xx", "占" + "位"];
const longSha = new RegExp("\\b[0-9a-fA-F]{40}\\b");
let scanned = 0;
const hits = [];
for (const f of scanFiles) {
  const ext = path.extname(f).toLowerCase();
  if (!TEXT.has(ext) && !/^\.env/.test(path.basename(f))) continue;
  if (BINARY.has(ext)) continue;
  let txt;
  try { txt = fs.readFileSync(f, "utf8"); } catch { continue; }
  const rel = toRel(f);
  if (rel === "reports/pack.json") continue; // 本脚本自己的输出，避免自引用
  scanned += 1;
  for (const t of secretTerms) if (txt.includes(t)) hits.push({ file: rel, kind: "secret", term: t.slice(0, 4) + "…" });
  if (path.basename(f) !== "package-lock.json") {
    for (const t of bannedTerms) if (txt.includes(t)) hits.push({ file: rel, kind: "banned", term: t });
    const m = txt.match(longSha);
    if (m) hits.push({ file: rel, kind: "long_sha" });
  }
  if (txt.length > 2_000_000) hits.push({ file: rel, kind: "oversize" });
}
check("hygiene:no_hits", hits.length === 0, hits.length ? hits.slice(0, 20) : null);

// 3b) git 仓库若已初始化，检查 HEAD 未出现密钥形态
if (hasGit) {
  const secretRe = ["cph", "_", "|gh", "o_", "|gh", "p_", "|Author", "ization: Bearer"].join("");
  const r = git(["grep", "-i", "-E", secretRe, "HEAD"]);
  check("hygiene:git_head_secret_free", r.status === 1 || (r.status === 0 && !r.stdout.trim()), r.status === 1 ? "no matches" : r.status);
}

const entry = {
  workspace: countFiles("workspace"), solution: countFiles("solution"), grader: countFiles("grader"), scripts: countFiles("scripts"), rights: countFiles("rights"), reports: countFiles("reports"),
};
const ok = checks.every((c) => c.ok);
const report = {
  kind: "pack", schema: "19211.pack.v2", ok, generatedAt: new Date().toISOString(),
  bundle: { task: "TASK.md", workspace: "workspace/", solution: "solution/", verifier: "grader/", rights: "rights/" },
  suiteCases: 25, routeHandlers: solRoutes.length, fileCounts: entry, scannedTextFiles: scanned, nodeModulesInstalledAtCheck: nodeModulesPresent,
  scannedBy: hasGit && tracked.length ? "git-ls-files" : "directory-walk",
  internalMetadata: { tracked: null, policy: "excluded: REQUIREMENT/problem/session-id/REVIEW/HANDOFF/BLOCKER/assets/rework/precheck/status/submit/pq logs" },
  hygiene: { ok: hits.length === 0, hits: hits.slice(0, 50), longShaPattern: "absent", lockfileExcludedFromTermScan: true },
  checks,
};
report.internalMetadata.tracked = hasGit && tracked.length ? tracked.filter(isInternalMeta) : "n/a (non-git tree)";
writeReport("pack.json", report);
for (const c of checks) if (!c.ok) console.log("FAIL " + c.name + (c.detail !== null ? " :: " + JSON.stringify(c.detail) : ""));
console.log("PACK_OK=" + ok + " checks=" + checks.filter((c) => c.ok).length + "/" + checks.length + " files=" + JSON.stringify(entry) + " hygieneHits=" + hits.length + " scannedBy=" + report.scannedBy);
process.exit(ok ? 0 : 1);
