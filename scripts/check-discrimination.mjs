#!/usr/bin/env node
// 区分度检查：reference 与 alt 必须全通过；initial 与每个单点缺陷副本必须被套件抓住。
import { writeReport } from "./common.mjs";
import { evaluateVariant, brief, failedIds } from "./run-variant.mjs";
import { MUTANTS } from "../grader/mutants.mjs";

const order = ["initial", "reference", "alt", ...MUTANTS.map((m) => "mutant:" + m.id)];
const results = {};
for (const v of order) {
  process.stdout.write("== " + v + " ... ");
  let r;
  try {
    r = await evaluateVariant(v);
  } catch (e) {
    r = { variant: v, label: v, buildOk: false, error: e instanceof Error ? e.message : String(e), suite: null };
  }
  results[v] = r;
  const b = brief(r);
  console.log("buildOk=" + b.buildOk + " PASSED=" + b.passed + "/" + b.total + " ok=" + b.ok + (b.error ? " error=" + b.error : "") + " failed=" + b.failedCases.join(","));
}
const ref = results["reference"];
const alt = results["alt"];
const initial = results["initial"];
const checks = {
  reference_all_pass: Boolean(ref.suite && ref.suite.ok && ref.suite.total > 0),
  alt_all_pass: Boolean(alt.suite && alt.suite.ok && alt.suite.total > 0),
  initial_rejected: Boolean(initial.suite && !initial.suite.ok),
  mutants_rejected: true,
};
const mutantRows = [];
for (const m of MUTANTS) {
  const r = results["mutant:" + m.id];
  const failed = failedIds(r);
  const expectedAllFailed = m.expectedFail.every((id) => failed.includes(id));
  const ok = Boolean(r.suite && !r.suite.ok && expectedAllFailed);
  if (!ok) checks.mutants_rejected = false;
  mutantRows.push({
    id: m.id, title: m.title, expectedFail: m.expectedFail, actualFailed: failed,
    expectedAllFailed, buildOk: r.buildOk, error: r.error || null,
    total: r.suite ? r.suite.total : 0, passed: r.suite ? r.suite.passed : 0, failed: r.suite ? r.suite.failed : 0, ok,
  });
}
const ok = Object.values(checks).every(Boolean);
const summary = (r) => brief(r);
const report = {
  kind: "discrimination", schema: "19211.discrimination.v1", generatedAt: new Date().toISOString(), ok, checks, mutants: mutantRows,
  variants: {
    initial: summary(initial),
    reference: summary(ref),
    alt: summary(alt),
    mutants: Object.fromEntries(MUTANTS.map((m) => [m.id, summary(results["mutant:" + m.id])])),
  },
};
writeReport("discrimination.json", report);
console.log("CHECKS " + JSON.stringify(checks));
console.log("DISCRIMINATION_OK=" + ok);
process.exit(ok ? 0 : 1);
