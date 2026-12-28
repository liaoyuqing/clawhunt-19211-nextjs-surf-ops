#!/usr/bin/env node
// 来源与授权检查；输出 reports/rights.json。
import fs from "node:fs";
import path from "node:path";
import { ROOT, writeReport } from "./common.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const checks = [];
const check = (name, ok, detail = null) => checks.push({ name, ok: Boolean(ok), detail });

const prov = exists("rights/PROVENANCE.md") ? read("rights/PROVENANCE.md") : "";
const mit = exists("rights/LICENSE-MIT.txt") ? read("rights/LICENSE-MIT.txt") : "";
const cc = exists("rights/LICENSE-CC-BY-4.0.txt") ? read("rights/LICENSE-CC-BY-4.0.txt") : "";
const task = read("TASK.md");
const readme = read("README.md");
check("rights:provenance_exists", prov.length > 800, prov.length);
for (const kw of ["合成", "MIT", "CC BY 4.0", "AI 模型训练", "评测", "改写", "node:sqlite", "独立性", "修改记录"]) {
  const found = kw === "独立性" ? /独立复核/.test(prov) : kw === "AI 模型训练" ? (prov.includes("AI 训练") || prov.includes("AI 模型训练") || prov.includes("AI 训练/评测")) : prov.includes(kw);
  check("rights:provenance:" + kw, found);
}
check("rights:mit_text", mit.includes("MIT License") && mit.includes("Permission is hereby granted"));
check("rights:cc_text", cc.includes("CC BY 4.0") || cc.includes("Creative Commons Attribution 4.0"));
check("rights:cc_training_permission", /training|训练/i.test(cc));
check("rights:task_mentions_license", task.includes("MIT") && task.includes("CC BY 4.0") && task.includes("AI 模型训练"));
check("rights:readme_mentions_license", readme.includes("MIT") && readme.includes("CC BY 4.0"));
check("rights:no_prisma_playwright_vitest", !fs.existsSync(path.join(ROOT, "workspace", "prisma")) && !JSON.stringify(read("workspace/package.json")).match(/prisma|playwright|vitest/i));
const wsPkg = JSON.parse(read("workspace/package.json"));
const depLicenses = { next: "MIT", react: "MIT", "react-dom": "MIT", typescript: "Apache-2.0", "@types/node": "MIT", "@types/react": "MIT", "@types/react-dom": "MIT" };
const allDeps = { ...wsPkg.dependencies, ...wsPkg.devDependencies };
check("rights:deps_documented", Object.keys(allDeps).every((d) => prov.toLowerCase().includes(d.toLowerCase().split("/").pop())), Object.keys(allDeps));
const ok = checks.every((c) => c.ok);
const report = {
  kind: "rights", schema: "19211.rights.v1", ok, generatedAt: new Date().toISOString(),
  licenses: { code: "MIT", task_data_docs: "CC BY 4.0" },
  ai_training_allowed: true, third_party_assets: "none", synthetic_only: true,
  dependencies: Object.fromEntries(Object.entries(allDeps).map(([k, v]) => [k, { version: v, license: depLicenses[k] || "see package" }])),
  checks,
};
writeReport("rights.json", report);
for (const c of checks) if (!c.ok) console.log("FAIL " + c.name);
console.log("RIGHTS_OK=" + ok + " checks=" + checks.filter((c) => c.ok).length + "/" + checks.length);
process.exit(ok ? 0 : 1);
