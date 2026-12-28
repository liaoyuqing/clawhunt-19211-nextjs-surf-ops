import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ROOT, LOGS, copyTree, ensureDirs, safeName, ensureDeps, linkNodeModules } from "./common.mjs";
import { MUTANTS } from "../grader/mutants.mjs";

export { MUTANTS };

const SKIP = new Set(["node_modules", ".next", "data", ".git"]);

export function variantSpec(name) {
  if (name === "initial") return { name, label: "初始 workspace（业务规则未补齐）", overlays: [] };
  if (name === "reference") return { name, label: "参考解（solution overlay）", overlays: ["solution"] };
  if (name === "alt") return { name, label: "等价正确实现（alt overlay）", overlays: ["solution", "grader/alt"] };
  if (name.startsWith("mutant:")) {
    const id = name.slice("mutant:".length);
    const def = MUTANTS.find((m) => m.id === id);
    if (!def) throw new Error("未知缺陷副本: " + id);
    return { name, label: def.title, overlays: ["solution"], mutant: def };
  }
  throw new Error("未知变体: " + name);
}

export function materializeVariant(name, appDir) {
  ensureDeps();
  ensureDirs();
  const spec = variantSpec(name);
  copyTree(path.join(ROOT, "workspace"), appDir, SKIP);
  for (const rel of spec.overlays) copyTree(path.join(ROOT, rel), appDir);
  if (spec.mutant) {
    const m = spec.mutant;
    const target = path.join(appDir, m.file);
    // 防御 Windows core.autocrlf=true 的 CRLF 检出：统一为 LF 后再做缺陷注入，再写回 LF。
    const src = fs.readFileSync(target, "utf8").replace(/\r\n/g, "\n");
    if (!src.includes(m.find)) throw new Error("缺陷替换串未命中: " + m.id);
    fs.writeFileSync(target, src.replace(m.find, m.replace), "utf8");
  }
  linkNodeModules(appDir);
  return spec;
}

export async function withVariant(name, fn, { keep = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "haiyan-19211-"));
  const appDir = path.join(tmp, "app");
  try {
    const spec = materializeVariant(name, appDir);
    return await fn({ appDir, tmp, spec });
  } finally {
    if (!keep) {
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 }); } catch { /* 保留临时目录不影响报告 */ }
    }
  }
}

export function variantLogBase(name) {
  return path.join(LOGS, safeName(name));
}
