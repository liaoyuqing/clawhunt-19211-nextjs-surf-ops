// 海盐冲浪 #19211 黑盒验收套件（由 TASK.md 的黑盒契约编写，不导入被测工程的任何业务代码）
import { DatabaseSync } from "node:sqlite";

const T0 = "2026-06-07T00:00:00.000Z";
const T = (s) => "2026-06-07T" + s + ".000Z";
const T09 = (s) => "2026-06-01T" + s + ".000Z";
let ridSeq = 0;
const rid = (p = "r") => p + "-" + (++ridSeq).toString(36) + "-" + Math.random().toString(36).slice(2, 8);

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function eq(actual, expected, label) {
  if (actual !== expected) throw new Error(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}
function eqC(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}

export async function runAcceptance(baseUrl, opts = {}) {
  const base = baseUrl.replace(/\/$/, "");
  const cookies = new Map();
  const users = ["manager", "frontdesk", "gear", "coach1", "coach2", "coach3", "coach4",
    "student01", "student02", "student03", "student04", "student05", "student06", "student07"];

  async function login(username) {
    const res = await fetch(base + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username }) });
    if (!res.ok) throw new Error("login failed for " + username + ": " + res.status);
    const sc = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") || ""];
    cookies.set(username, sc.map((x) => x.split(";")[0]).filter(Boolean).join("; "));
  }

  async function call(user, method, path, body, options = {}) {
    const headers = {};
    if (body !== undefined && method !== "GET") headers["Content-Type"] = "application/json";
    const cookie = user ? cookies.get(user) : null;
    if (cookie && !options.anon) headers.Cookie = cookie;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非 JSON 响应 */ }
    return { status: res.status, json, text };
  }

  async function reset(now = T0, blank = false) {
    const r = await call(null, "POST", "/api/test/reset", { now, ...(blank ? { blank: true } : {}) }, { anon: true });
    assert(r.status === 200, "reset failed: " + r.status + " " + r.text.slice(0, 200));
  }
  async function setClock(now) {
    const r = await call(null, "POST", "/api/test/clock", { now }, { anon: true });
    assert(r.status === 200, "setClock failed: " + r.status + " " + r.text.slice(0, 200));
  }
  const get = (user, path) => call(user, "GET", path);
  const mk = (o = {}) => ({ courseTypeId: 1, coachId: 1, beachId: 1, startsAt: T("06:00:00"), endsAt: T("08:00:00"), capacity: 1, ...o });
  async function createSession(o = {}, requestId) {
    return call("manager", "POST", "/api/sessions", { ...mk(o), requestId: requestId ?? rid("sess") });
  }
  async function enroll(student, sessionId, extra = {}) {
    return call(student, "POST", "/api/sessions/" + sessionId + "/enroll", { ...extra, requestId: rid("enr") });
  }
  async function enrollOk(student, sessionId, expected = "confirmed") {
    const r = await enroll(student, sessionId);
    assert(r.status === 201, "enroll " + student + " failed: " + r.status + " " + r.text.slice(0, 160));
    eq(r.json.enrollment.status, expected, "enroll status " + student);
    return r.json.enrollment;
  }
  async function invite(sessionId) {
    return call("frontdesk", "POST", "/api/sessions/" + sessionId + "/invite", { requestId: rid("inv") });
  }
  async function confirm(student, enrollmentId) {
    return call(student, "POST", "/api/enrollments/" + enrollmentId + "/confirm", { requestId: rid("cfm") });
  }
  async function decline(student, enrollmentId) {
    return call(student, "POST", "/api/enrollments/" + enrollmentId + "/decline", { requestId: rid("dcn") });
  }
  async function cancelEn(student, enrollmentId) {
    return call(student, "POST", "/api/enrollments/" + enrollmentId + "/cancel", { requestId: rid("can") });
  }
  async function checkout(sessionId, studentUserId, gearItemId, extra = {}) {
    return call("gear", "POST", "/api/rentals", { sessionId, studentUserId, gearItemId, conditionOut: "板面无明显损伤", ...extra, requestId: rid("chk") });
  }
  async function ret(rentalId, conditionIn, extra = {}) {
    return call("gear", "POST", "/api/rentals/" + rentalId + "/return", { conditionIn, ...extra, requestId: rid("ret") });
  }
  async function cancelSession(user, sessionId, body = {}) {
    const { requestId, ...rest } = body;
    return call(user, "POST", "/api/sessions/" + sessionId + "/cancel", { basis: "近岸浪况超出教学安全范围", observedAt: T("00:00:00"), ...rest, requestId: requestId ?? rid("cnl") });
  }
  async function audit(query = "") {
    const r = await get("manager", "/api/audit?limit=500" + query);
    assert(r.status === 200, "audit GET failed: " + r.status + " " + r.text.slice(0, 160));
    return r.json;
  }

  await Promise.all(users.map(login));

  const cases = [
    {
      id: "R-01", ac: "AC2", title: "种子旧功能：54 课次、筛选、24 学员、22 件装备、健康检查",
      run: async () => {
        await reset("2026-03-10T00:00:00.000Z");
        const all = await get(null, "/api/sessions");
        eq(all.status, 200, "sessions GET");
        eq(all.json.sessions.length, 54, "seeded session count");
        const l1 = await get(null, "/api/sessions?level=1");
        assert(l1.json.sessions.length > 0 && l1.json.sessions.every((s) => s.courseLevel === 1), "level=1 filter");
        const wk = await get(null, "/api/sessions?weekStart=2026-03-09T00:00:00.000Z");
        eq(wk.json.sessions.length, 14, "week 2026-03-09 count");
        const coaches = await get(null, "/api/sessions?coachId=2");
        assert(coaches.json.sessions.length > 0 && coaches.json.sessions.every((s) => s.coachId === 2), "coach filter");
        const gear = await get(null, "/api/gear");
        eq(gear.json.gear.length, 22, "gear count");
        eq(gear.json.gear.filter((g) => g.kind === "board").length, 12, "board count");
        eq(gear.json.gear.filter((g) => g.kind === "wetsuit").length, 10, "wetsuit count");
        eq(gear.json.gear.filter((g) => g.status === "maintenance").length, 1, "maintenance gear count");
        eq(gear.json.gear.filter((g) => g.status === "retired").length, 1, "retired gear count");
        const stu = await get(null, "/api/students");
        eq(stu.status, 200, "students GET");
        eq(stu.json.students.length, 24, "student count");
        const health = await get(null, "/api/health");
        eq(health.status, 200, "health");
        eq(health.json.ok, true, "health ok");
      },
    },
    {
      id: "R-02", ac: "AC2", title: "页面渲染：登录、周历、学员档案、装备、课次详情、审计页",
      run: async () => {
        await reset("2026-03-10T00:00:00.000Z");
        const login = await get(null, "/login");
        eq(login.status, 200, "login page"); assert(login.text.includes("登录合成账号"), "login page text");
        const cal = await get(null, "/calendar");
        eq(cal.status, 200, "calendar page");
        assert(cal.text.includes("课程周历") && cal.text.includes("月牙湾") && cal.text.includes("课次"), "calendar content");
        const stu = await get(null, "/students");
        assert(stu.text.includes("学员档案") && stu.text.includes("student01"), "students page content");
        const one = await get(null, "/students/101");
        assert(one.status === 200 && one.text.includes("student01"), "student detail page");
        const gear = await get(null, "/gear");
        assert(gear.status === 200 && gear.text.includes("装备库存与租赁") && gear.text.includes("BRD-001") && gear.text.includes("WET-001"), "gear page content");
        const sess = await get(null, "/sessions/1");
        assert(sess.status === 200 && sess.text.includes("入门冲浪体验") && sess.text.includes("月牙湾") && sess.text.includes("沈川"), "session detail page");
        const auditAnon = await get(null, "/audit");
        assert(auditAnon.status === 200 && auditAnon.text.includes("仅店长"), "audit page restricted message for anonymous");
        const auditMgr = await get("manager", "/audit");
        assert(auditMgr.status === 200 && auditMgr.text.includes("操作审计") && auditMgr.text.includes("seed.init"), "audit page for manager");
        const home = await get(null, "/");
        assert(home.status === 200 && home.text.includes("海盐冲浪"), "home page");
        const bad = await get(null, "/sessions/99999");
        eq(bad.status, 404, "missing session page");
      },
    },
    {
      id: "R-03", ac: "AC2", title: "合成登录与鉴权：错误账号 401，未登录 401，退出登录",
      run: async () => {
        await reset();
        const bad = await call(null, "POST", "/api/auth/login", { username: "no-such-user" }, { anon: true });
        eq(bad.status, 401, "bad login");
        const meAnon = await get(null, "/api/me");
        eq(meAnon.status, 401, "me anon");
        const me = await get("student01", "/api/me");
        eq(me.status, 200, "me logged in"); eq(me.json.user.role, "student", "me role");
        const unauthEnroll = await call(null, "POST", "/api/sessions/1/enroll", { requestId: rid() }, { anon: true });
        eq(unauthEnroll.status, 401, "enroll anon");
        const logout = await call("student01", "POST", "/api/auth/logout", {});
        eq(logout.status, 200, "logout");
        await login("student01");
      },
    },
    {
      id: "S-01", ac: "AC1-AC4", title: "课次创建：教练/沙滩半开区间冲突 409、相邻可衔接、学员越权 403",
      run: async () => {
        await reset();
        const a = await createSession({ capacity: 2 });
        eq(a.status, 201, "create A"); const sid = a.json.session.id;
        const overlapCoach = await createSession({ coachId: 1, beachId: 2, startsAt: T("07:00:00"), endsAt: T("09:00:00") });
        eq(overlapCoach.status, 409, "coach overlap"); eq(overlapCoach.json.error, "coach_conflict", "coach overlap code");
        const adjCoach = await createSession({ coachId: 1, beachId: 2, startsAt: T("08:00:00"), endsAt: T("10:00:00") });
        eq(adjCoach.status, 201, "coach adjacent allowed");
        const overlapBeach = await createSession({ coachId: 2, beachId: 1, startsAt: T("07:00:00"), endsAt: T("09:00:00") });
        eq(overlapBeach.status, 409, "beach overlap"); eq(overlapBeach.json.error, "beach_conflict", "beach overlap code");
        const adjBeach = await createSession({ coachId: 2, beachId: 1, startsAt: T("08:00:00"), endsAt: T("10:00:00") });
        eq(adjBeach.status, 201, "beach adjacent allowed");
        const stu = await call("student01", "POST", "/api/sessions", { ...mk({ startsAt: T("12:00:00"), endsAt: T("14:00:00") }), requestId: rid() });
        eq(stu.status, 403, "student create forbidden");
        const coachTry = await call("coach1", "POST", "/api/sessions", { ...mk({ coachId: 3, beachId: 2, startsAt: T("12:00:00"), endsAt: T("14:00:00") }), requestId: rid() });
        eq(coachTry.status, 403, "coach create forbidden");
        const listed = await get(null, "/api/sessions?weekStart=" + encodeURIComponent(T("00:00:00")));
        const created = listed.json.sessions.filter((s) => ["06:00:00", "08:00:00"].some((h) => s.startsAt === T(h)));
        eq(created.length, 3, "only 3 sessions persisted (A + two adjacent, conflicts rolled back)");
        eq(sid > 0, true, "A id");
      },
    },
    {
      id: "S-02", ac: "AC4", title: "排期输入校验、过去禁建与 requestId 幂等",
      run: async () => {
        await reset();
        const badRange = await createSession({ startsAt: T("08:00:00"), endsAt: T("06:00:00") });
        eq(badRange.status, 400, "reversed range"); eq(badRange.json.error, "invalid_time_range", "reversed code");
        const badCap = await createSession({ capacity: 0 });
        eq(badCap.status, 400, "zero capacity");
        const past = await createSession({ startsAt: "2026-05-31T22:00:00.000Z", endsAt: "2026-05-31T23:00:00.000Z" });
        eq(past.status, 400, "past session"); eq(past.json.error, "session_in_past", "past code");
        const badRef = await createSession({ coachId: 999 });
        eq(badRef.status, 400, "bad coach ref");
        const body = { ...mk({ coachId: 3, beachId: 2, startsAt: T("10:00:00"), endsAt: T("12:00:00"), capacity: 2 }), requestId: "sess-idem-01" };
        const first = await call("manager", "POST", "/api/sessions", body);
        eq(first.status, 201, "first create");
        const second = await call("manager", "POST", "/api/sessions", body);
        eq(second.status, 201, "repeat create idempotent");
        eq(second.json.session.id, first.json.session.id, "same session id on replay");
        const dupSlot = await createSession({ coachId: 3, beachId: 2, startsAt: T("10:00:00"), endsAt: T("12:00:00"), capacity: 2 });
        eq(dupSlot.status, 409, "duplicate slot after replay is a conflict");
        const list = await get(null, "/api/sessions?weekStart=" + encodeURIComponent(T("00:00:00")));
        const slotCount = list.json.sessions.filter((s) => s.startsAt === T("10:00:00") && s.coachId === 3).length;
        eq(slotCount, 1, "idempotent replay persisted one row");
      },
    },
    {
      id: "S-03", ac: "AC1-AC4", title: "容量调整边界与改派教练：冲突 409、已报名保留、开课后禁改",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 2 });
        const sid = s.json.session.id;
        await enrollOk("student01", sid); await enrollOk("student02", sid);
        const patch = (user, capacity, rq = rid("cap")) => call(user, "PATCH", "/api/sessions/" + sid + "/capacity", { capacity, requestId: rq });
        const tooSmall = await patch("manager", 1);
        eq(tooSmall.status, 409, "capacity below confirmed"); eq(tooSmall.json.error, "capacity_below_confirmed", "capacity code");
        const byStu = await patch("student01", 3);
        eq(byStu.status, 403, "student capacity forbidden");
        const bigger = await patch("manager", 3);
        eq(bigger.status, 200, "capacity increase"); eq(bigger.json.session.capacity, 3, "capacity value");
        const t = await createSession({ coachId: 2, beachId: 2, startsAt: T("07:00:00"), endsAt: T("09:00:00") });
        eq(t.status, 201, "other coach session");
        const re = (user, coachId, rq = rid("rea")) => call(user, "POST", "/api/sessions/" + sid + "/reassign", { coachId, requestId: rq });
        const conflict = await re("manager", 2);
        eq(conflict.status, 409, "reassign conflict"); eq(conflict.json.error, "coach_conflict", "reassign code");
        const byCoach = await re("coach1", 3);
        eq(byCoach.status, 403, "coach reassign forbidden");
        const ok = await re("manager", 3);
        eq(ok.status, 200, "reassign ok"); eq(ok.json.session.coachId, 3, "new coach"); eq(ok.json.session.confirmedCount, 2, "enrollments preserved");
        await setClock(T("06:00:00"));
        const late = await re("manager", 4);
        eq(late.status, 409, "reassign after start"); eq(late.json.error, "session_started", "started code");
        const lateEnroll = await enroll("student05", sid);
        eq(lateEnroll.status, 409, "enroll after start");
        eq(lateEnroll.json.error, "session_started", "enroll started code");
        const lateCancel = await cancelSession("manager", sid, { basis: "浪况警戒说明", observedAt: T("00:00:00") });
        eq(lateCancel.status, 409, "cancel after start");
      },
    },
    {
      id: "S-04", ac: "AC1-AC4", title: "周模板：修改不回溯已生成周；已生成周不重复加课；下一周用新模板",
      run: async () => {
        await reset();
        const tpl = await call("manager", "POST", "/api/templates", { courseTypeId: 1, coachId: 4, beachId: 2, weekday: 6, startTime: "06:00", durationMin: 120, capacity: 4, requestId: rid("tpl") });
        eq(tpl.status, 201, "create template"); const tid = tpl.json.template.id;
        const gen1 = await call("manager", "POST", "/api/schedule/generate", { weekStart: "2026-06-15T00:00:00.000Z", requestId: rid("gen") });
        eq(gen1.status, 200, "generate week1"); eq(gen1.json.createdCount, 1, "week1 created"); const createdId = gen1.json.created[0];
        const sess1 = await get(null, "/api/sessions/" + createdId);
        eq(sess1.json.session.startsAt, "2026-06-21T06:00:00.000Z", "generated start (Sunday, template weekday)");
        eq(sess1.json.session.capacity, 4, "generated capacity");
        eq(sess1.json.session.templateId, tid, "templateId");
        const upd = await call("manager", "PATCH", "/api/templates/" + tid, { startTime: "08:00", capacity: 5, requestId: rid("tplu") });
        eq(upd.status, 200, "update template"); eq(upd.json.template.startTime, "08:00", "template startTime updated"); eq(upd.json.template.capacity, 5, "template capacity updated");
        const sess1After = await get(null, "/api/sessions/" + createdId);
        eq(sess1After.json.session.startsAt, "2026-06-21T06:00:00.000Z", "existing session not retroactively changed");
        eq(sess1After.json.session.capacity, 4, "existing capacity not retroactively changed");
        const genAgain = await call("manager", "POST", "/api/schedule/generate", { weekStart: "2026-06-15T00:00:00.000Z", requestId: rid("gen") });
        eq(genAgain.status, 200, "regenerate week1"); eq(genAgain.json.createdCount, 0, "no new sessions in already generated week");
        const wk1 = await get(null, "/api/sessions?weekStart=2026-06-15T00:00:00.000Z");
        const wk1Tpl = wk1.json.sessions.filter((s) => s.templateId === tid);
        eq(wk1Tpl.length, 1, "week1 still exactly one session from this template");
        eq(wk1Tpl[0].startsAt, "2026-06-21T06:00:00.000Z", "no extra session at updated 08:00 in generated week");
        const gen2 = await call("manager", "POST", "/api/schedule/generate", { weekStart: "2026-06-22T00:00:00.000Z", requestId: rid("gen") });
        eq(gen2.status, 200, "generate week2"); eq(gen2.json.createdCount, 1, "week2 created");
        const sess2 = await get(null, "/api/sessions/" + gen2.json.created[0]);
        eq(sess2.json.session.startsAt, "2026-06-28T08:00:00.000Z", "week2 uses updated startTime");
        eq(sess2.json.session.capacity, 5, "week2 uses updated capacity");
        const stu = await call("student01", "POST", "/api/templates", { courseTypeId: 1, coachId: 1, beachId: 1, weekday: 1, startTime: "06:00", durationMin: 120, capacity: 2, requestId: rid() });
        eq(stu.status, 403, "student template forbidden");
        const coachTry = await call("coach1", "POST", "/api/schedule/generate", { weekStart: "2026-06-15T00:00:00.000Z", requestId: rid() });
        eq(coachTry.status, 403, "coach generate forbidden");
      },
    },
    {
      id: "E-01", ac: "AC1-AC4", title: "报名规则：等级门槛、容量自动候补、重复 409、只能本人报名、取消课次不可报",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 1 });
        const sid = s.json.session.id;
        const e1 = await enroll("student01", sid);
        eq(e1.status, 201, "student01 enroll"); eq(e1.json.enrollment.status, "confirmed", "seat free -> confirmed");
        const e2 = await enroll("student03", sid);
        eq(e2.status, 201, "student03 enroll"); eq(e2.json.enrollment.status, "waitlist", "full -> waitlist");
        const dup = await enroll("student01", sid);
        eq(dup.status, 409, "duplicate active"); eq(dup.json.error, "already_enrolled", "duplicate code");
        const forged = await enroll("student01", sid, { studentId: 102 });
        eq(forged.status, 403, "enroll for another student forbidden");
        const l3 = await createSession({ courseTypeId: 5, coachId: 2, beachId: 2, startsAt: T("10:00:00"), endsAt: T("12:00:00"), capacity: 2 });
        const l3id = l3.json.session.id;
        const low1 = await enroll("student01", l3id);
        eq(low1.status, 400, "level1 to level3 rejected"); eq(low1.json.error, "level_too_low", "level code");
        const low2 = await enroll("student03", l3id);
        eq(low2.status, 400, "level2 to level3 rejected");
        const high = await enroll("student05", l3id);
        eq(high.status, 201, "level3 enroll"); eq(high.json.enrollment.status, "confirmed", "level3 confirmed");
        const u = await createSession({ coachId: 3, beachId: 1, startsAt: T("12:00:00"), endsAt: T("14:00:00"), capacity: 1 });
        const uid = u.json.session.id;
        const cn = await cancelSession("manager", uid, { basis: "浪况临时关闭", observedAt: T("00:00:00") });
        eq(cn.status, 200, "cancel empty session");
        const closed = await enroll("student01", uid);
        eq(closed.status, 409, "enroll into cancelled session"); eq(closed.json.error, "session_closed", "closed code");
        const coffee = await call("coach1", "POST", "/api/sessions/" + sid + "/enroll", { requestId: rid() });
        eq(coffee.status, 403, "coach cannot enroll");
      },
    },
    {
      id: "E-02", ac: "AC4", title: "并发报名：不超容量、不超卖候补，重复请求只成一单",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 2 });
        const sid = s.json.session.id;
        const students = ["student01", "student02", "student03", "student04", "student05", "student06"];
        const results = await Promise.all(students.map((u) => enroll(u, sid)));
        assert(results.every((r) => r.status === 201), "parallel enroll statuses: " + results.map((r) => r.status).join(","));
        const confirmed = results.filter((r) => r.json.enrollment.status === "confirmed").length;
        const waitlist = results.filter((r) => r.json.enrollment.status === "waitlist").length;
        eq(confirmed, 2, "exactly capacity confirmed"); eq(waitlist, 4, "rest waitlisted");
        const detail = await get(null, "/api/sessions/" + sid);
        eq(detail.json.session.confirmedCount, 2, "confirmedCount <= capacity"); eq(detail.json.session.waitlistCount, 4, "waitlistCount");
        const dupResults = await Promise.all(Array.from({ length: 5 }, () => enroll("student07", sid)));
        eq(dupResults.filter((r) => r.status === 201).length, 1, "only one duplicate enroll succeeds");
        eq(dupResults.filter((r) => r.status === 409).length, 4, "other duplicates 409");
        const detail2 = await get(null, "/api/sessions/" + sid);
        const rowsFor7 = detail2.json.enrollments.filter((e) => e.studentUserId === 107);
        eq(rowsFor7.length, 1, "one active row for concurrent duplicate student");
      },
    },
    {
      id: "E-03", ac: "AC4", title: "候补邀约：先确认先得、满座确认 409、邀约不锁座、仅前台邀约、非本人不可确认",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 2 });
        const sid = s.json.session.id;
        const a = await enrollOk("student01", sid); const b = await enrollOk("student02", sid);
        const c = await enrollOk("student03", sid, "waitlist"); const d = await enrollOk("student04", sid, "waitlist");
        const ca = await cancelEn("student01", a.id);
        eq(ca.status, 200, "confirmed cancel frees seat");
        const noRole = await call("student02", "POST", "/api/sessions/" + sid + "/invite", { requestId: rid() });
        eq(noRole.status, 403, "student invite forbidden");
        const inv1 = await invite(sid);
        eq(inv1.status, 200, "invite #1"); eq(inv1.json.invited.studentUserId, 103, "first waitlist (student03) invited");
        const inv2 = await invite(sid);
        eq(inv2.status, 200, "invite #2"); eq(inv2.json.invited.studentUserId, 104, "second waitlist (student04) invited; invitations do not lock seats");
        const fdConfirm = await call("frontdesk", "POST", "/api/enrollments/" + c.id + "/confirm", { requestId: rid() });
        eq(fdConfirm.status, 403, "front desk cannot confirm for student");
        const otherConfirm = await confirm("student04", c.id);
        eq(otherConfirm.status, 403, "cannot confirm another student's invitation");
        const okC = await confirm("student03", c.id);
        eq(okC.status, 200, "student03 first-come confirm"); eq(okC.json.enrollment.status, "confirmed", "C confirmed");
        const lateD = await confirm("student04", d.id);
        eq(lateD.status, 409, "student04 no seat"); eq(lateD.json.error, "no_seat", "no_seat code");
        const detail = await get(null, "/api/sessions/" + sid);
        eq(detail.json.session.confirmedCount, 2, "confirmed count stays capacity");
        eq(detail.json.session.confirmedCount <= detail.json.session.capacity, true, "never over capacity");

        await reset();
        const s2 = await createSession({ capacity: 2 });
        const sid2 = s2.json.session.id;
        const a2 = await enrollOk("student01", sid2); await enrollOk("student02", sid2);
        const c2 = await enrollOk("student03", sid2, "waitlist"); await enrollOk("student04", sid2, "waitlist");
        await cancelEn("student01", a2.id);
        const inv = await invite(sid2);
        eq(inv.json.invited.studentUserId, 103, "invite C in scenario B");
        const e5 = await enroll("student05", sid2);
        eq(e5.status, 201, "new enrollment allowed while invite outstanding"); eq(e5.json.enrollment.status, "confirmed", "invite does not hold a seat");
        const late = await confirm("student03", c2.id);
        eq(late.status, 409, "invited student loses seat to later confirmed enrollment"); eq(late.json.error, "no_seat", "no_seat after unlocked invite");
        const d2 = await get(null, "/api/sessions/" + sid2);
        eq(d2.json.session.confirmedCount, 2, "scenario B confirmed count");
      },
    },
    {
      id: "E-04", ac: "AC4", title: "邀约过期自动递补；有效期不晚于开课；过期确认 409",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 1 });
        const sid = s.json.session.id;
        const a = await enrollOk("student01", sid);
        const b = await enrollOk("student02", sid, "waitlist");
        const c = await enrollOk("student03", sid, "waitlist");
        await enrollOk("student04", sid, "waitlist");
        await cancelEn("student01", a.id);
        const inv = await invite(sid);
        eq(inv.status, 200, "invite B"); eq(inv.json.invited.studentUserId, 102, "B invited");
        eq(inv.json.invited.inviteExpiresAt, T("00:30:00"), "expiry = now + 30min");
        await setClock(T("00:31:00"));
        const expired = await confirm("student02", b.id);
        eq(expired.status, 409, "expired invite confirm rejected"); eq(expired.json.error, "invite_expired", "expired code");
        const d = await get("frontdesk", "/api/sessions/" + sid);
        const rowB = d.json.enrollments.find((e) => e.id === b.id);
        const rowC = d.json.enrollments.find((e) => e.id === c.id);
        eq(rowB.status, "expired", "B marked expired");
        eq(rowC.status, "invited", "C auto-invited after expiry");
        const okC = await confirm("student03", c.id);
        eq(okC.status, 200, "C confirms after taking over");

        await reset();
        await setClock(T("05:50:00"));
        const s2 = await createSession({ capacity: 1 });
        const sid2 = s2.json.session.id;
        const a2 = await enrollOk("student01", sid2);
        const b2 = await enrollOk("student02", sid2, "waitlist");
        await cancelEn("student01", a2.id);
        const inv2 = await invite(sid2);
        eq(inv2.status, 200, "invite at 05:50");
        eq(inv2.json.invited.inviteExpiresAt, T("06:00:00"), "expiry capped at session start");
        await setClock(T("06:00:00"));
        const late = await confirm("student02", b2.id);
        eq(late.status, 409, "confirm at start rejected"); eq(late.json.error, "invite_expired", "expired at class start");
      },
    },
    {
      id: "E-05", ac: "AC4", title: "拒约递补、退课释放席次、前台可代操作、非本人取消 403",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 1 });
        const sid = s.json.session.id;
        const a = await enrollOk("student01", sid);
        const b = await enrollOk("student02", sid, "waitlist");
        const c = await enrollOk("student03", sid, "waitlist");
        await cancelEn("student01", a.id);
        await invite(sid);
        const dc = await decline("student02", b.id);
        eq(dc.status, 200, "decline B"); eq(dc.json.enrollment.status, "declined", "B declined");
        eq(dc.json.nextInvited.studentUserId, 103, "C auto invited after decline");
        const okC = await confirm("student03", c.id);
        eq(okC.status, 200, "C confirms");
        const cancelOther = await cancelEn("student04", c.id);
        eq(cancelOther.status, 403, "other student cannot cancel");
        const fdCancel = await call("frontdesk", "POST", "/api/enrollments/" + c.id + "/cancel", { requestId: rid() });
        eq(fdCancel.status, 200, "front desk can cancel confirmed enrollment");
        const d = await get(null, "/api/sessions/" + sid);
        eq(d.json.session.confirmedCount, 0, "seat released by front desk cancel");
        const late = await call("student01", "POST", "/api/sessions/" + sid + "/invite", { requestId: rid() });
        eq(late.status, 403, "student cannot invite");
      },
    },
    {
      id: "G-01", ac: "AC1-AC4", title: "装备发放：仅装备员、仅已确认课次、待修/报废拦截、在租禁改状态、修复后可发",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 1 });
        const sid = s.json.session.id;
        const e1 = await enrollOk("student01", sid);
        const e2 = await enrollOk("student02", sid, "waitlist");
        const byManager = await call("manager", "POST", "/api/rentals", { sessionId: sid, studentUserId: 101, gearItemId: 1, conditionOut: "完好", requestId: rid() });
        eq(byManager.status, 403, "manager checkout forbidden");
        const waitlisted = await checkout(sid, 102, 1);
        eq(waitlisted.status, 409, "waitlisted student cannot checkout"); eq(waitlisted.json.error, "not_enrolled", "not_enrolled code");
        const ok = await checkout(sid, 101, 1);
        eq(ok.status, 201, "checkout ok"); const rental = ok.json.rental;
        eq(rental.status, "checked_out", "rental status"); eq(rental.depositCents, 2000, "board deposit"); eq(rental.depositStatus, "frozen", "deposit frozen");
        eq(rental.dueAt, T("08:00:00"), "due at session end"); eq(rental.feeExempt, false, "not fee exempt");
        const maint = await checkout(sid, 101, 12);
        eq(maint.status, 409, "maintenance gear blocked"); eq(maint.json.error, "gear_unavailable", "maintenance code");
        const retired = await checkout(sid, 101, 110);
        eq(retired.status, 409, "retired gear blocked");
        const st = (user, gearId, status) => call(user, "POST", "/api/gear/" + gearId + "/status", { status, requestId: rid("gs") });
        const badSt = await st("student01", 2, "maintenance"); eq(badSt.status, 403, "student gear status forbidden");
        eq((await st("gear", 2, "maintenance")).status, 200, "gear 2 -> maintenance");
        const blocked2 = await checkout(sid, 101, 2); eq(blocked2.status, 409, "maintenance gear blocked after transition");
        eq((await st("gear", 2, "available")).status, 200, "gear 2 repaired");
        const ok2 = await checkout(sid, 101, 2); eq(ok2.status, 201, "repaired gear checkout ok");
        const inUse = await st("gear", 2, "maintenance"); eq(inUse.status, 409, "cannot change status while rented"); eq(inUse.json.error, "gear_in_use", "in use code");
        const doubleSameGear = await checkout(sid, 101, 1); eq(doubleSameGear.status, 409, "same gear already out on loan"); eq(doubleSameGear.json.error, "gear_conflict", "conflict code");
        eq(e1.id > 0 && e2.id > 0, true, "enrollment ids");
      },
    },
    {
      id: "G-02", ac: "AC1-AC4", title: "装备占用半开区间：重叠 409，相邻课次可衔接",
      run: async () => {
        await reset();
        const s1 = await createSession({ capacity: 1 }); await enrollOk("student01", s1.json.session.id);
        const s2 = await createSession({ coachId: 2, beachId: 2, startsAt: T("07:00:00"), endsAt: T("09:00:00"), capacity: 1 }); await enrollOk("student03", s2.json.session.id);
        const s3 = await createSession({ coachId: 3, beachId: 1, startsAt: T("08:00:00"), endsAt: T("10:00:00"), capacity: 1 }); await enrollOk("student04", s3.json.session.id);
        const r1 = await checkout(s1.json.session.id, 101, 1);
        eq(r1.status, 201, "first checkout");
        const overlap = await checkout(s2.json.session.id, 103, 1);
        eq(overlap.status, 409, "overlapping rental blocked"); eq(overlap.json.error, "gear_conflict", "overlap code");
        const adj = await checkout(s3.json.session.id, 104, 1);
        eq(adj.status, 201, "adjacent session gear checkout allowed"); eq(adj.json.rental.status, "checked_out", "adjacent rental active");
      },
    },
    {
      id: "G-03", ac: "AC4", title: "并发领用同一装备：仅一笔成功，其余 409，租约恰好一条",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 3 });
        const sid = s.json.session.id;
        await enrollOk("student01", sid); await enrollOk("student02", sid); await enrollOk("student03", sid);
        const results = await Promise.all([checkout(sid, 101, 5), checkout(sid, 102, 5), checkout(sid, 103, 5)]);
        eq(results.filter((r) => r.status === 201).length, 1, "exactly one checkout succeeds");
        eq(results.filter((r) => r.status === 409).length, 2, "others conflict");
        const rentals = await get("gear", "/api/rentals?status=checked_out&gearItemId=5");
        eq(rentals.status, 200, "rentals GET as gear staff");
        eq(rentals.json.rentals.length, 1, "one active rental for gear 5");
        const gear = await get(null, "/api/gear");
        eq(gear.json.gear.find((g) => g.id === 5).activeRentals, 1, "activeRentals reflects one lease");
      },
    },
    {
      id: "G-04", ac: "AC1-AC4", title: "归还验收：损坏转待修并拦截再发，遗失转赔偿待结算；仅装备员可操作",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 2 });
        const sid = s.json.session.id;
        await enrollOk("student01", sid); await enrollOk("student02", sid);
        const r1 = await checkout(sid, 101, 3);
        eq(r1.status, 201, "checkout gear 3");
        await setClock(T("08:10:00"));
        const badCond = await ret(r1.json.rental.id, "broken");
        eq(badCond.status, 400, "invalid condition rejected");
        const byManager = await call("manager", "POST", "/api/rentals/" + r1.json.rental.id + "/return", { conditionIn: "damaged", requestId: rid() });
        eq(byManager.status, 403, "manager return forbidden");
        const dmg = await ret(r1.json.rental.id, "damaged");
        eq(dmg.status, 200, "damaged return");
        eq(dmg.json.rental.overtimeFeeCents, 0, "within grace no overtime"); eq(dmg.json.rental.damageChargeCents, 1000, "50% damage charge");
        eq(dmg.json.rental.refundCents, 1000, "refund after damage"); eq(dmg.json.rental.depositStatus, "settled", "deposit settled");
        eq(dmg.json.gear.status, "maintenance", "damaged gear -> maintenance");
        await setClock(T("07:30:00"));
        const blocked = await checkout(sid, 102, 3);
        eq(blocked.status, 409, "damaged gear cannot be reissued"); eq(blocked.json.error, "gear_unavailable", "maintenance code");
        const repaired = await call("gear", "POST", "/api/gear/3/status", { status: "available", requestId: rid() });
        eq(repaired.status, 200, "repair clears maintenance");
        const r2 = await checkout(sid, 102, 3);
        eq(r2.status, 201, "repaired gear can be issued");
        await setClock(T("08:05:00"));
        const lost = await ret(r2.json.rental.id, "lost");
        eq(lost.status, 200, "lost return");
        eq(lost.json.rental.depositStatus, "compensation_pending", "lost -> compensation_pending"); eq(lost.json.rental.refundCents, 0, "lost refund zero");
        eq(lost.json.gear.status, "lost", "lost gear -> lost");
        const revive = await call("gear", "POST", "/api/gear/3/status", { status: "available", requestId: rid() });
        eq(revive.status, 409, "lost gear cannot return to stock"); eq(revive.json.error, "gear_lost", "lost code");
        await setClock(T("07:40:00"));
        const lostAgain = await checkout(sid, 101, 3);
        eq(lostAgain.status, 409, "lost gear cannot be issued"); eq(lostAgain.json.error, "gear_unavailable", "lost issue code");
      },
    },
    {
      id: "W-01", ac: "AC1-AC4", title: "天气/浪况取消：角色与归属、依据与观测时刻校验、已发生禁改、已取消不可再操作",
      run: async () => {
        await reset(T0, true);
        const s = await createSession({ courseTypeId: 3, coachId: 1, beachId: 1, capacity: 2 });
        const sid = s.json.session.id;
        await enrollOk("student03", sid); await enrollOk("student04", sid);
        const byStudent = await cancelSession("student03", sid);
        eq(byStudent.status, 403, "student cancel forbidden");
        const otherCoach = await cancelSession("coach2", sid);
        eq(otherCoach.status, 403, "other coach forbidden");
        const emptyBasis = await cancelSession("manager", sid, { basis: " " });
        eq(emptyBasis.status, 400, "empty basis rejected");
        const shortBasis = await cancelSession("manager", sid, { basis: "x" });
        eq(shortBasis.status, 400, "one-char basis rejected");
        const futureObs = await cancelSession("manager", sid, { observedAt: T("00:05:00") });
        eq(futureObs.status, 400, "future observedAt rejected"); eq(futureObs.json.error, "observed_at_in_future", "observed code");
        const ok = await cancelSession("manager", sid, { basis: "近岸浪况警戒", observedAt: "2026-05-31T23:30:00.000Z" });
        eq(ok.status, 200, "manager cancel ok"); eq(ok.json.session.status, "cancelled", "session cancelled");
        eq(ok.json.session.cancelBasis, "近岸浪况警戒", "basis stored"); eq(ok.json.session.observedAt, "2026-05-31T23:30:00.000Z", "observedAt stored");
        eq(ok.json.session.cancelledAt, T0, "cancelledAt = logical now");
        const reas = await call("manager", "POST", "/api/sessions/" + sid + "/reassign", { coachId: 3, requestId: rid() });
        eq(reas.status, 409, "cancelled session cannot reassign"); eq(reas.json.error, "session_closed", "closed code");
        const enr = await enroll("student05", sid); eq(enr.status, 409, "cancelled session cannot enroll");
        const again = await cancelSession("coach1", sid); eq(again.status, 409, "cancelled session cannot cancel again");

        await reset(T0, true);
        const s2 = await createSession({ coachId: 2, beachId: 1, capacity: 2 });
        const own = await cancelSession("coach2", s2.json.session.id, { basis: "教练现场浪况判断", observedAt: T("00:00:00") });
        eq(own.status, 200, "owning coach can cancel");

        await reset(T0, true);
        const s3 = await createSession({ coachId: 1, beachId: 1, startsAt: T("06:30:00"), endsAt: T("08:30:00"), capacity: 2 });
        await setClock(T("06:30:00"));
        const late = await cancelSession("manager", s3.json.session.id, { basis: "已开课不再取消", observedAt: T("00:00:00") });
        eq(late.status, 409, "cancel after start rejected"); eq(late.json.error, "session_started", "started code");
      },
    },
    {
      id: "W-02", ac: "AC1-AC4", title: "自动改约：同等级最早可用新席、释旧席、装备改绑与免超时、候补不占名额、整单幂等",
      run: async () => {
        await reset(T0, true);
        const o = await createSession({ courseTypeId: 3, coachId: 1, beachId: 1, capacity: 2 });
        const oid = o.json.session.id;
        const oe1 = await enrollOk("student03", oid); const oe2 = await enrollOk("student04", oid);
        const oe3 = await enrollOk("student05", oid, "waitlist");
        const c1 = await createSession({ courseTypeId: 3, coachId: 2, beachId: 2, startsAt: T("06:30:00"), endsAt: T("08:30:00"), capacity: 2 });
        const c1id = c1.json.session.id;
        const c2 = await createSession({ courseTypeId: 3, coachId: 4, beachId: 2, startsAt: T("09:00:00"), endsAt: T("11:00:00"), capacity: 2 });
        const c2id = c2.json.session.id;
        const chk = await checkout(oid, 103, 1);
        eq(chk.status, 201, "gear checkout before cancellation");
        const basis = { basis: "浪况监测超标", observedAt: "2026-05-31T23:00:00.000Z", requestId: "weather-cancel-idem-1" };
        const cn1 = await cancelSession("coach1", oid, basis);
        eq(cn1.status, 200, "coach cancels own session");
        eq(cn1.json.session.status, "cancelled", "status cancelled");
        eq(cn1.json.rescheduled.length, 2, "two confirmed rescheduled"); eq(cn1.json.pending.length, 0, "none pending");
        assert(cn1.json.rescheduled.every((x) => x.newSessionId === c1id), "both move to earliest eligible candidate C1");
        const oDetail = await get("frontdesk", "/api/sessions/" + oid);
        const row1 = oDetail.json.enrollments.find((e) => e.id === oe1.id);
        const row2 = oDetail.json.enrollments.find((e) => e.id === oe2.id);
        const row3 = oDetail.json.enrollments.find((e) => e.id === oe3.id);
        eq(row1.status, "rescheduled", "old enrollment rescheduled"); eq(row1.rescheduledToSessionId, c1id, "to session recorded");
        eq(row2.status, "rescheduled", "second rescheduled");
        eq(row3.status, "waitlist", "waitlisted student not promoted or moved"); eq(oDetail.json.session.confirmedCount, 0, "old session has no confirmed left");
        const c1Detail = await get("frontdesk", "/api/sessions/" + c1id);
        eq(c1Detail.json.session.confirmedCount, 2, "C1 has 2 confirmed, not over capacity");
        eq(c1Detail.json.session.waitlistCount, 0, "no waitlist created on C1");
        const c2Detail = await get("frontdesk", "/api/sessions/" + c2id);
        eq(c2Detail.json.session.confirmedCount, 0, "later C2 unused");
        const rentals1 = await get("gear", "/api/rentals?studentUserId=103&status=checked_out");
        eq(rentals1.json.rentals.length, 1, "rental still active");
        const rb = rentals1.json.rentals[0];
        eq(rb.sessionId, c1id, "rental rebound to new session"); eq(rb.dueAt, T("08:30:00"), "due changed to new session end"); eq(rb.feeExempt, true, "fee exempt after weather reschedule");
        const countC1Before = c1Detail.json.enrollments.length;
        const totalBefore = (await get(null, "/api/sessions/" + oid)).json.enrollments.length + (await get(null, "/api/sessions/" + c1id)).json.enrollments.length;
        const replay = await cancelSession("coach1", oid, basis);
        eq(replay.status, 200, "same requestId replay 200");
        eq(JSON.stringify(replay.json.rescheduled), JSON.stringify(cn1.json.rescheduled), "replay returns same rescheduled payload");
        const c1After = await get("frontdesk", "/api/sessions/" + c1id);
        eq(c1After.json.enrollments.length, countC1Before, "replay adds no enrollment");
        eq(c1After.json.session.confirmedCount, 2, "replay keeps confirmed count");
        const totalAfter = (await get(null, "/api/sessions/" + oid)).json.enrollments.length + (await get(null, "/api/sessions/" + c1id)).json.enrollments.length;
        eq(totalAfter, totalBefore, "replay total enrollments unchanged");
        const otherReq = await cancelSession("coach1", oid, { basis: "另一个请求号重复取消", observedAt: "2026-05-31T23:00:00.000Z" });
        eq(otherReq.status, 409, "different requestId on cancelled session 409"); eq(otherReq.json.error, "session_closed", "closed code");
      },
    },
    {
      id: "W-03", ac: "AC1-AC4", title: "无可用新席：转待改约且不占名额、候补不获席、装备免超时",
      run: async () => {
        await reset(T0, true);
        const o = await createSession({ courseTypeId: 3, coachId: 1, beachId: 1, capacity: 2 });
        const oid = o.json.session.id;
        const e1 = await enrollOk("student03", oid); const e2 = await enrollOk("student04", oid);
        const w = await enrollOk("student05", oid, "waitlist");
        const chk = await checkout(oid, 103, 1); eq(chk.status, 201, "checkout before cancel");
        await setClock(T("00:30:00"));
        const cn = await call("manager", "POST", "/api/sessions/" + oid + "/cancel", { basis: "整片沙滩因雷暴关闭", observedAt: T("00:10:00"), requestId: rid("cnl") });
        eq(cn.status, 200, "cancel ok"); eq(cn.json.rescheduled.length, 0, "no candidate session in 7-day window"); eq(cn.json.pending.length, 2, "two pending");
        const detail = await get("frontdesk", "/api/sessions/" + oid);
        const r1 = detail.json.enrollments.find((e) => e.id === e1.id); const r2 = detail.json.enrollments.find((e) => e.id === e2.id);
        const rw = detail.json.enrollments.find((e) => e.id === w.id);
        eq(r1.status, "reschedule_pending", "pending reschedule not holding seat"); eq(r2.status, "reschedule_pending", "second pending");
        eq(rw.status, "waitlist", "waitlisted not promoted to pending or confirmed");
        eq(detail.json.session.confirmedCount, 0, "no confirmed occupancy left");
        const rentals = await get("gear", "/api/rentals?studentUserId=103&status=checked_out");
        eq(rentals.json.rentals.length, 1, "rental remains active");
        eq(rentals.json.rentals[0].feeExempt, true, "rental fee exempt on cancellation"); eq(rentals.json.rentals[0].sessionId, oid, "no new session to rebind to");
        const all = await get(null, "/api/sessions?weekStart=" + encodeURIComponent(T("00:00:00")));
        eq(all.json.sessions.length, 1, "no new session auto-created");
        await setClock(T("10:00:00"));
        const retd = await ret(rentals.json.rentals[0].id, "intact");
        eq(retd.status, 200, "late return accepted");
        eq(retd.json.rental.overtimeFeeCents, 0, "weather-cancelled rental charges no overtime"); eq(retd.json.rental.refundCents, 2000, "full deposit refunded");
        eq(retd.json.rental.depositStatus, "settled", "deposit settled");
      },
    },
    {
      id: "W-04", ac: "AC4", title: "改约去重：学员已在更早候选有有效报名时跳到下一候选，不重复占两席",
      run: async () => {
        await reset(T0, true);
        const o = await createSession({ courseTypeId: 3, coachId: 1, beachId: 1, startsAt: T("06:00:00"), endsAt: T("08:00:00"), capacity: 1 });
        const oid = o.json.session.id;
        await enrollOk("student03", oid);
        const c1 = await createSession({ courseTypeId: 3, coachId: 2, beachId: 2, startsAt: T("09:00:00"), endsAt: T("11:00:00"), capacity: 2 });
        const c1id = c1.json.session.id;
        await enrollOk("student03", c1id);
        const c2 = await createSession({ courseTypeId: 3, coachId: 4, beachId: 2, startsAt: T("11:30:00"), endsAt: T("13:30:00"), capacity: 2 });
        const c2id = c2.json.session.id;
        const cn = await cancelSession("manager", oid, { basis: "风浪过大", observedAt: "2026-05-31T23:00:00.000Z" });
        eq(cn.status, 200, "cancel ok"); eq(cn.json.rescheduled.length, 1, "one confirmed moved");
        eq(cn.json.rescheduled[0].newSessionId, c2id, "student already confirmed in C1 -> moves to C2");
        const c1d = await get("frontdesk", "/api/sessions/" + c1id);
        eq(c1d.json.session.confirmedCount, 1, "C1 still one enrollment for student03");
        eq(c1d.json.enrollments.filter((e) => e.studentUserId === 103).length, 1, "no duplicate enrollment in C1");
        const c2d = await get("frontdesk", "/api/sessions/" + c2id);
        eq(c2d.json.session.confirmedCount, 1, "C2 has the moved student");
        const od = await get("frontdesk", "/api/sessions/" + oid);
        eq(od.json.session.confirmedCount, 0, "old session seat released");
      },
    },
    {
      id: "P-01", ac: "AC1-AC4", title: "超时押金：15 分钟宽限、不足一小时按一小时进位、每小时 500 分、封顶押金（板 2000、服 800）",
      run: async () => {
        async function setup(gearId) {
          await reset();
          const s = await createSession({ capacity: 1 });
          await enrollOk("student01", s.json.session.id);
          const r = await checkout(s.json.session.id, 101, gearId);
          assert(r.status === 201, "checkout in setup");
          return r.json.rental.id;
        }
        let r = await setup(1); await setClock(T("08:10:00"));
        let x = await ret(r, "intact"); eq(x.status, 200, "10min late"); eq(x.json.rental.overtimeFeeCents, 0, "within grace"); eq(x.json.rental.refundCents, 2000, "full refund");
        r = await setup(1); await setClock(T("08:16:00"));
        x = await ret(r, "intact"); eq(x.json.rental.overtimeFeeCents, 500, "1min past grace -> 1 hour"); eq(x.json.rental.refundCents, 1500, "refund 1500");
        r = await setup(1); await setClock(T("09:15:00"));
        x = await ret(r, "intact"); eq(x.json.rental.overtimeFeeCents, 500, "exactly 60min after grace -> 1 hour");
        r = await setup(1); await setClock(T("09:15:01"));
        x = await ret(r, "intact"); eq(x.json.rental.overtimeFeeCents, 1000, "60min+1s -> 2 hours"); eq(x.json.rental.refundCents, 1000, "refund 1000");
        r = await setup(1); await setClock(T("16:00:00"));
        x = await ret(r, "intact"); eq(x.json.rental.overtimeFeeCents, 2000, "overtime capped at board deposit"); eq(x.json.rental.refundCents, 0, "zero refund at cap");
        r = await setup(101); await setClock(T("10:15:01"));
        x = await ret(r, "intact"); eq(x.json.rental.overtimeFeeCents, 800, "wetsuit overtime capped at 800 deposit"); eq(x.json.rental.refundCents, 0, "wetsuit zero refund at cap"); eq(x.json.rental.depositCents, 800, "wetsuit deposit");
      },
    },
    {
      id: "P-02", ac: "AC1-AC4", title: "损坏部分扣款并转待修；遗失转赔偿待结算；天气免超时叠加",
      run: async () => {
        await reset();
        let s = await createSession({ capacity: 1 }); await enrollOk("student01", s.json.session.id);
        let c = await checkout(s.json.session.id, 101, 1);
        await setClock(T("08:16:00"));
        let x = await ret(c.json.rental.id, "damaged");
        eq(x.status, 200, "damaged return"); eq(x.json.rental.overtimeFeeCents, 500, "overtime 500"); eq(x.json.rental.damageChargeCents, 1000, "damage 50%"); eq(x.json.rental.refundCents, 500, "refund = deposit - overtime - damage"); eq(x.json.rental.depositStatus, "settled", "damaged deposit settled");
        eq(x.json.gear.status, "maintenance", "gear -> maintenance");

        await reset();
        s = await createSession({ capacity: 1 }); await enrollOk("student01", s.json.session.id);
        c = await checkout(s.json.session.id, 101, 1);
        await setClock(T("08:16:00"));
        x = await ret(c.json.rental.id, "lost");
        eq(x.status, 200, "lost return"); eq(x.json.rental.damageChargeCents, 0, "no damage charge for lost"); eq(x.json.rental.refundCents, 0, "lost zero refund"); eq(x.json.rental.depositStatus, "compensation_pending", "lost deposit pending compensation");
        eq(x.json.gear.status, "lost", "gear -> lost");
      },
    },
    {
      id: "P-03", ac: "AC4", title: "押金结算幂等：同请求号串行/并发返回同一结果且只记一次流水；换号重复归还 409；发放幂等",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 1 }); await enrollOk("student01", s.json.session.id);
        const c = await checkout(s.json.session.id, 101, 1);
        await setClock(T("08:16:00"));
        const body = { conditionIn: "intact", requestId: "ret-idem-01" };
        const first = await call("gear", "POST", "/api/rentals/" + c.json.rental.id + "/return", body);
        eq(first.status, 200, "first return");
        const second = await call("gear", "POST", "/api/rentals/" + c.json.rental.id + "/return", body);
        eq(second.status, 200, "replay return 200");
        eq(second.json.rental.id, first.json.rental.id, "same rental id"); eq(second.json.rental.overtimeFeeCents, 500, "same fee"); eq(second.json.rental.refundCents, 1500, "same refund");
        const third = await call("gear", "POST", "/api/rentals/" + c.json.rental.id + "/return", { conditionIn: "intact", requestId: "ret-other-02" });
        eq(third.status, 409, "different requestId on returned rental 409"); eq(third.json.error, "not_rented", "not_rented code");
        const auditAfter = await audit("&action=rental.return");
        eq(auditAfter.entries.filter((e) => e.action === "rental.return" && e.outcome === "ok").length, 1, "only one return audit entry (replay does not duplicate)");

        await reset();
        const s2 = await createSession({ capacity: 1 }); await enrollOk("student01", s2.json.session.id);
        const c2 = await checkout(s2.json.session.id, 101, 1);
        await setClock(T("08:16:00"));
        const par = await Promise.all([
          call("gear", "POST", "/api/rentals/" + c2.json.rental.id + "/return", { conditionIn: "intact", requestId: "ret-par-01" }),
          call("gear", "POST", "/api/rentals/" + c2.json.rental.id + "/return", { conditionIn: "intact", requestId: "ret-par-01" }),
        ]);
        assert(par.every((r) => r.status === 200), "parallel same-request returns both 200: " + par.map((r) => r.status).join(","));
        eq(par[0].json.rental.overtimeFeeCents, 500, "parallel fee once"); eq(par[1].json.rental.refundCents, 1500, "parallel refund");
        const auditPar = await audit("&action=rental.return");
        eq(auditPar.entries.filter((e) => e.action === "rental.return" && e.outcome === "ok").length, 1, "one audit for parallel replay");

        await reset();
        const s3 = await createSession({ capacity: 1 }); await enrollOk("student01", s3.json.session.id);
        const chkBody = { sessionId: s3.json.session.id, studentUserId: 101, gearItemId: 1, conditionOut: "完好", requestId: "chk-idem-01" };
        const chk1 = await call("gear", "POST", "/api/rentals", chkBody);
        const chk2 = await call("gear", "POST", "/api/rentals", chkBody);
        eq(chk1.status, 201, "first checkout"); eq(chk2.status, 201, "replay checkout");
        eq(chk2.json.rental.id, chk1.json.rental.id, "same rental id on replay");
        const active = await get("gear", "/api/rentals?status=checked_out&gearItemId=1");
        eq(active.json.rentals.length, 1, "replay checkout creates one rental");
        const chk3 = await call("gear", "POST", "/api/rentals", { ...chkBody, requestId: "chk-other-02" });
        eq(chk3.status, 409, "different requestId checkout on same gear/session conflicts"); eq(chk3.json.error, "gear_conflict", "conflict code");
      },
    },
    {
      id: "A-01", ac: "AC1-AC4", title: "服务端逐动作鉴权与拒绝审计：越权、校验失败都留痕，审计仅店长可读",
      run: async () => {
        await reset();
        const s = await createSession({ capacity: 2 });
        const sid = s.json.session.id;
        const e1 = await enrollOk("student01", sid);
        const e2 = await enrollOk("student02", sid);
        const denyLog = [
          ["student01", "POST", "/api/sessions", { courseTypeId: 1, coachId: 2, beachId: 2, startsAt: T("10:00:00"), endsAt: T("12:00:00"), capacity: 2, requestId: "deny-session-create" }],
          ["student01", "POST", "/api/gear/1/status", { status: "maintenance", requestId: "deny-gear-status" }],
          ["frontdesk", "POST", "/api/rentals", { sessionId: sid, studentUserId: 101, gearItemId: 1, conditionOut: "完好", requestId: "deny-checkout" }],
          ["manager", "POST", "/api/sessions/" + sid + "/invite", { requestId: "deny-invite" }],
          ["student01", "POST", "/api/enrollments/" + e2.id + "/cancel", { requestId: "deny-cancel-other" }],
          ["coach2", "POST", "/api/sessions/" + sid + "/cancel", { basis: "非本人课次", observedAt: T("00:00:00"), requestId: "deny-cancel-coach" }],
        ];
        for (const [u, m, p, b] of denyLog) {
          const r = await call(u, m, p, b);
          eq(r.status, 403, "denied request " + m + " " + p + " by " + u);
        }
        const anon = await call(null, "POST", "/api/sessions", { ...mk({ startsAt: T("14:00:00"), endsAt: T("16:00:00") }), requestId: "deny-anon" }, { anon: true });
        eq(anon.status, 401, "anonymous create 401");
        const inv = await call("manager", "GET", "/api/audit?outcome=denied&limit=500");
        assert(inv.status === 200, "manager reads audit");
        const entries = inv.json.entries;
        const want = ["deny-session-create", "deny-gear-status", "deny-checkout", "deny-invite", "deny-cancel-other", "deny-cancel-coach"];
        for (const wid of want) {
          const e = entries.find((x) => x.requestId === wid);
          assert(!!e, "denied audit present for " + wid + "; got " + JSON.stringify(entries.map((x) => x.requestId)));
          eq(e.outcome, "denied", "outcome denied " + wid);
          assert(!!e.action && !!e.actorRole && !!e.createdAt, "audit fields present " + wid);
        }
        const eSC = entries.find((x) => x.requestId === "deny-session-create");
        eq(eSC.actorUserId, 101, "actor user id recorded"); eq(eSC.actorRole, "student", "actor role recorded"); eq(eSC.objectType, "session", "object type recorded");
        eq(eSC.createdAt, T0, "server logical time recorded");
        const eCancel = entries.find((x) => x.requestId === "deny-cancel-coach");
        eq(eCancel.objectType, "session", "coach cancel object type"); eq(eCancel.actorRole, "coach", "coach role recorded");
        const eAnon = entries.find((x) => x.action === "session.create" && x.actorUserId === null && x.outcome === "denied");
        assert(!!eAnon, "anonymous denial audited with null actor");
        const okEntries = (await audit("&action=enrollment.create&outcome=ok")).entries;
        const eOk = okEntries.find((x) => x.requestId && x.objectType === "enrollment" && x.actorUserId === 101);
        assert(!!eOk, "successful enroll audit present");
        eq(eOk.after.sessionId, sid, "success audit after values"); eq(eOk.before, null, "success audit before null");
        for (const u of ["student01", "frontdesk", "coach1", "gear"]) {
          const r = await get(u, "/api/audit");
          eq(r.status, 403, "audit read forbidden for " + u);
        }
        const detail = await get(null, "/api/sessions/" + sid);
        eq(detail.json.session.confirmedCount, 2, "denied operations left state unchanged");
      },
    },
    {
      id: "A-02", ac: "AC1-AC4", title: "角色变更即时生效并审计；学生/教练角色固定；审计表数据库级只追加",
      run: async () => {
        await reset();
        const chg = (user, target, role, rq = rid("role")) => call(user, "POST", "/api/users/" + target + "/role", { role, requestId: rq });
        const self = await chg("manager", 1, "front_desk"); eq(self.status, 409, "self role change forbidden"); eq(self.json.error, "self_role_change", "self code");
        const fixedStu = await chg("manager", 101, "front_desk"); eq(fixedStu.status, 409, "student role fixed"); eq(fixedStu.json.error, "fixed_role", "fixed student code");
        const fixedCoach = await chg("manager", 10, "manager"); eq(fixedCoach.status, 409, "coach role fixed");
        const badRole = await chg("manager", 2, "student"); eq(badRole.status, 400, "invalid operational role");
        const byStu = await chg("student01", 3, "manager"); eq(byStu.status, 403, "non-manager cannot change role");
        const ok = await chg("manager", 2, "gear_staff", "role-change-01"); eq(ok.status, 200, "manager changes frontdesk role"); eq(ok.json.user.role, "gear_staff", "new role returned");
        const inviteNow = await call("frontdesk", "POST", "/api/sessions/1/invite", { requestId: rid() });
        eq(inviteNow.status, 403, "old frontdesk cookie now lacks front_desk role");
        const entries = (await audit("&action=user.role&outcome=ok")).entries;
        eq(entries.length, 1, "one role change audit"); eq(entries[0].before.role, "front_desk", "before role audited"); eq(entries[0].after.role, "gear_staff", "after role audited"); eq(entries[0].objectId, "2", "target audited");
        const back = await chg("manager", 2, "front_desk"); eq(back.status, 200, "role restored");
        const auditBack = await get("frontdesk", "/api/audit"); eq(auditBack.status, 403, "restored non-manager still cannot read audit");
        if (opts.dbPath) {
          const db = new DatabaseSync(opts.dbPath);
          db.exec("PRAGMA busy_timeout = 5000;");
          const before = (db.prepare("SELECT COUNT(*) AS n FROM audit_log").get()).n;
          let updErr = "", delErr = "";
          try { db.exec("UPDATE audit_log SET detail = 'tampered' WHERE id = 1"); } catch (e) { updErr = String(e && e.message || e); }
          try { db.exec("DELETE FROM audit_log WHERE id = 1"); } catch (e) { delErr = String(e && e.message || e); }
          assert(updErr.includes("append-only"), "audit UPDATE rejected by trigger, got: " + updErr);
          assert(delErr.includes("append-only"), "audit DELETE rejected by trigger, got: " + delErr);
          eq((db.prepare("SELECT COUNT(*) AS n FROM audit_log").get()).n, before, "audit rows unchanged");
          db.close();
        }
        const del = await call("manager", "DELETE", "/api/audit", {});
        assert(del.status === 405 || del.status === 404, "no audit mutation API: got " + del.status);
      },
    },
  ];

  const results = [];
  for (const c of cases) {
    const started = Date.now();
    try {
      await c.run();
      results.push({ id: c.id, ac: c.ac, title: c.title, ok: true, durationMs: Date.now() - started });
      if (opts.onProgress) opts.onProgress(c.id, true, "");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results.push({ id: c.id, ac: c.ac, title: c.title, ok: false, error: msg, durationMs: Date.now() - started });
      if (opts.onProgress) opts.onProgress(c.id, false, msg);
    }
  }
  const passed = results.filter((r) => r.ok).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    ok: passed === results.length,
    cases: results,
  };
}
