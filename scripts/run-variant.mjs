import path from "node:path";
import { buildApp, startApp, importSuite, ensureDirs } from "./common.mjs";
import { withVariant, variantLogBase } from "./variants.mjs";

/** 对一个变体：复制 workspace → 叠加 overlay → next build → 启动 → 黑盒套件 → 关闭。 */
export async function evaluateVariant(name) {
  ensureDirs();
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  return await withVariant(name, async ({ appDir, tmp, spec }) => {
    const buildLog = variantLogBase(name) + "-build.log";
    const build = buildApp(appDir, buildLog);
    const base = { variant: name, label: spec.label, startedAt, buildOk: build.ok, buildStatus: build.status, buildMs: build.durationMs, buildLog: path.relative(path.dirname(buildLog), buildLog).split(path.sep).join("/") };
    if (!build.ok) {
      return { ...base, finishedAt: new Date().toISOString(), durationMs: Date.now() - t0, suite: null, error: "next build 失败" };
    }
    let srv = null;
    try {
      const dbPath = path.join(tmp, "data", "test.db");
      try {
        srv = await startApp(appDir, { dbPath, logFile: path.join(tmp, "server-1.log") });
      } catch (firstErr) {
        await new Promise((r) => setTimeout(r, 1500));
        srv = await startApp(appDir, { dbPath, logFile: path.join(tmp, "server-2.log") });
      }
      const { runAcceptance } = await importSuite();
      const suite = await runAcceptance(srv.base, { dbPath });
      return { ...base, finishedAt: new Date().toISOString(), durationMs: Date.now() - t0, readyMs: srv.readyMs, suite };
    } catch (e) {
      return { ...base, finishedAt: new Date().toISOString(), durationMs: Date.now() - t0, suite: null, error: e instanceof Error ? e.message : String(e) };
    } finally {
      if (srv) srv.stop();
    }
  });
}

export function failedIds(r) {
  return (r && r.suite && Array.isArray(r.suite.cases) ? r.suite.cases : []).filter((c) => !c.ok).map((c) => c.id);
}

export function brief(r) {
  if (!r) return null;
  return {
    variant: r.variant, label: r.label, buildOk: r.buildOk, buildStatus: r.buildStatus, buildMs: r.buildMs, readyMs: r.readyMs,
    durationMs: r.durationMs, error: r.error || null,
    total: r.suite ? r.suite.total : 0, passed: r.suite ? r.suite.passed : 0, failed: r.suite ? r.suite.failed : 0,
    ok: Boolean(r.suite && r.suite.ok), failedCases: failedIds(r),
    cases: r.suite ? r.suite.cases.map((c) => ({ id: c.id, ac: c.ac, title: c.title, ok: c.ok, error: c.error || null })) : [],
  };
}
