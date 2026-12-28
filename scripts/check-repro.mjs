#!/usr/bin/env node
// 稳定复现：在干净临时目录复制初始 workspace，构建并以独立数据库启动两次（固定逻辑时钟与种子），
// 核对旧功能可用、新功能未补齐（501）且两次初态指纹完全一致。
import fs from "node:fs";
import path from "node:path";
import { LOGS, canonical, sha256, buildApp, startApp, importSuite, writeReport, ensureDirs } from "./common.mjs";
import { withVariant } from "./variants.mjs";

ensureDirs();
const FIXED_NOW = "2026-03-10T00:00:00.000Z";

async function probeRun(label) {
  return await withVariant("initial", async ({ appDir, tmp }) => {
    const build = buildApp(appDir, path.join(LOGS, "repro-" + label + "-build.log"));
    if (!build.ok) return { label, ok: false, error: "next build 失败", checks: [] };
    let srv = null;
    const checks = [];
    const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? null : detail });
    try {
      const dbPath = path.join(tmp, "data", "repro.db");
      srv = await startApp(appDir, { dbPath, logFile: path.join(tmp, "server.log") });
      const base = srv.base;
      const loginRes = await fetch(base + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "manager" }) });
      const cookie = loginRes.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
      check("manager_login", loginRes.status === 200, loginRes.status);
      const api = async (method, p, body, auth = true) => {
        const headers = {};
        if (body !== undefined) headers["Content-Type"] = "application/json";
        if (auth) headers.Cookie = cookie;
        const r = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
        const text = await r.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* 非 JSON */ }
        return { status: r.status, json, text };
      };
      const rst = await api("POST", "/api/test/reset", { now: FIXED_NOW }, false);
      check("test_reset_fixed_clock", rst.status === 200 && rst.json && rst.json.ok === true, rst.status);
      const health = await api("GET", "/api/health", undefined, false);
      check("health_ok", health.status === 200 && health.json && health.json.ok === true, health.status);
      const sessions = await api("GET", "/api/sessions", undefined, false);
      check("old_sessions_api", sessions.status === 200 && sessions.json && sessions.json.sessions.length === 54, sessions.json ? sessions.json.sessions.length : sessions.status);
      const gear = await api("GET", "/api/gear", undefined, false);
      check("old_gear_api", gear.status === 200 && gear.json && gear.json.gear.length === 22, gear.json ? gear.json.gear.length : gear.status);
      const students = await api("GET", "/api/students", undefined, false);
      check("old_students_api", students.status === 200 && students.json && students.json.students.length === 24, students.json ? students.json.students.length : students.status);
      const audit = await api("GET", "/api/audit?limit=500");
      check("old_audit_api", audit.status === 200 && audit.json && Array.isArray(audit.json.entries) && audit.json.entries.length >= 1, audit.status);
      const pages = [
        ["/", "海盐冲浪"], ["/login", "登录合成账号"], ["/calendar", "课程周历"], ["/gear", "装备库存与租赁"],
        ["/students", "学员档案"], ["/students/101", "student01"], ["/sessions/1", "月牙湾"], ["/audit", "仅店长"],
      ];
      for (const [p, text] of pages) {
        const r = await api("GET", p, undefined, false);
        check("old_page:" + p, r.status === 200 && r.text.includes(text), r.status);
      }
      const auditPage = await api("GET", "/audit");
      check("old_page:/audit manager", auditPage.status === 200 && auditPage.text.includes("seed.init"), auditPage.status);

      const newProbes = [
        ["POST", "/api/sessions", { courseTypeId: 1, coachId: 1, beachId: 1, startsAt: "2026-03-16T06:00:00.000Z", endsAt: "2026-03-16T08:00:00.000Z", capacity: 2, requestId: "repro-session" }],
        ["POST", "/api/templates", { courseTypeId: 1, coachId: 1, beachId: 1, weekday: 1, startTime: "06:00", durationMin: 120, capacity: 2, requestId: "repro-template" }],
        ["PATCH", "/api/templates/1", { capacity: 3, requestId: "repro-template-update" }],
        ["POST", "/api/schedule/generate", { weekStart: "2026-03-16T00:00:00.000Z", requestId: "repro-generate" }],
        ["PATCH", "/api/sessions/1/capacity", { capacity: 5, requestId: "repro-capacity" }],
        ["POST", "/api/sessions/1/reassign", { coachId: 2, requestId: "repro-reassign" }],
        ["POST", "/api/sessions/1/cancel", { basis: "复现探测", observedAt: "2026-03-09T23:00:00.000Z", requestId: "repro-cancel" }],
        ["POST", "/api/sessions/1/enroll", { requestId: "repro-enroll" }],
        ["POST", "/api/sessions/1/invite", { requestId: "repro-invite" }],
        ["POST", "/api/enrollments/1/confirm", { requestId: "repro-confirm" }],
        ["POST", "/api/enrollments/1/decline", { requestId: "repro-decline" }],
        ["POST", "/api/enrollments/1/cancel", { requestId: "repro-cancel-enr" }],
        ["POST", "/api/gear/1/status", { status: "maintenance", requestId: "repro-gear-status" }],
        ["POST", "/api/rentals", { sessionId: 1, studentUserId: 101, gearItemId: 1, conditionOut: "完好", requestId: "repro-checkout" }],
        ["POST", "/api/rentals/1/return", { conditionIn: "intact", requestId: "repro-return" }],
        ["POST", "/api/users/2/role", { role: "gear_staff", requestId: "repro-role" }],
      ];
      for (const [m, p, b] of newProbes) {
        const r = await api(m, p, b);
        check("new_not_implemented:" + m + " " + p, r.status === 501 && r.json && r.json.error === "not_implemented", r.status);
      }
      const state = {
        sessions: sessions.json ? sessions.json.sessions : null,
        gear: gear.json ? gear.json.gear : null,
        students: students.json ? students.json.students : null,
        audit: audit.json ? audit.json.entries : null,
      };
      const fingerprint = sha256(canonical(state));
      const ok = checks.every((c) => c.ok);
      return { label, ok, buildMs: build.durationMs, readyMs: srv.readyMs, fingerprint, counts: { sessions: 54, gear: 22, students: 24, audit: state.audit ? state.audit.length : 0 }, checks };
    } catch (e) {
      return { label, ok: false, error: e instanceof Error ? e.message : String(e), checks };
    } finally {
      if (srv) srv.stop();
    }
  });
}

const runs = [];
for (const label of ["run1", "run2"]) {
  const r = await probeRun(label);
  runs.push(r);
  console.log(label + ": ok=" + r.ok + " fingerprint=" + (r.fingerprint || "-").slice(0, 16) + " checks=" + r.checks.filter((c) => c.ok).length + "/" + r.checks.length + (r.error ? " error=" + r.error : ""));
}
const sameFingerprint = Boolean(runs[0].fingerprint && runs[1].fingerprint && runs[0].fingerprint === runs[1].fingerprint);
const ok = runs.every((r) => r.ok) && sameFingerprint;
const report = {
  kind: "repro", schema: "19211.repro.v1", generatedAt: new Date().toISOString(), ok, fixedNow: FIXED_NOW,
  comparedFingerprint: sameFingerprint, fingerprint: runs[0].fingerprint || null,
  runs: runs.map((r) => ({ label: r.label, ok: r.ok, buildMs: r.buildMs || null, readyMs: r.readyMs || null, fingerprint: r.fingerprint || null, counts: r.counts || null, error: r.error || null, checks: r.checks })),
};
writeReport("repro.json", report);
console.log("REPRO_OK=" + ok + " sameFingerprint=" + sameFingerprint);
process.exit(ok ? 0 : 1);
