#!/usr/bin/env node
// 参考解黑盒验收：node scripts/check-acceptance.mjs [--variant reference|alt|initial|mutant:<id>]
import { writeReport } from "./common.mjs";
import { evaluateVariant, brief } from "./run-variant.mjs";

function arg(name, def) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}
const variant = arg("variant", "reference");
const outName = arg("out", "acceptance.json");
const raw = await evaluateVariant(variant);
const report = { kind: "acceptance", schema: "19211.acceptance.v1", generatedAt: new Date().toISOString(), ...brief(raw) };
writeReport(outName, report);
for (const c of report.cases) console.log((c.ok ? "PASS " : "FAIL ") + c.id + (c.ok ? "" : " :: " + c.error));
console.log("VARIANT=" + variant + " TOTAL=" + report.total + " PASSED=" + report.passed + " FAILED=" + report.failed + " OK=" + report.ok + (report.error ? " ERROR=" + report.error : ""));
process.exit(report.ok ? 0 : 1);
