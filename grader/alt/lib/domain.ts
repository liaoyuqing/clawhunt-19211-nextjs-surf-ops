// 等价正确实现（alt）：业务规则改用“加载集合 + 内存判定 + 显式事务写入”的方式实现，
// 与参考解（以 SQL 条件与聚合为主）在内部机制上不同；仅共享 HTTP 管线 action.ts 与只读查询 queries.ts。
import type { DatabaseSync } from "node:sqlite";
import type { ActionAudit, ActionContext, ActionOutcome } from "./action";
import { getSessionView, getRentalView, listGear, listTemplates } from "./queries";
import { HttpError } from "./types";
import {
  DAMAGE_CHARGE_PERCENT, INVITE_WINDOW_MINUTES, OVERTIME_GRACE_MINUTES,
  OVERTIME_HOURLY_FEE_CENTS, RESCHEDULE_WINDOW_DAYS,
} from "./constants";

type R = Record<string, any>;
const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const ACTIVE_LIST = ["confirmed", "waitlist", "invited", "reschedule_pending"];

function intOf(v: unknown, field: string, lo?: number, hi?: number): number {
  const n = typeof v === "number" ? v : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
  if (!Number.isInteger(n)) throw new HttpError(400, "invalid_" + field, field + " 需要整数");
  if (lo !== undefined && n < lo) throw new HttpError(400, "invalid_" + field, field + " 低于下限");
  if (hi !== undefined && n > hi) throw new HttpError(400, "invalid_" + field, field + " 超过上限");
  return n;
}
function strOf(v: unknown, field: string, lo = 0, hi = 1000): string {
  if (typeof v !== "string") throw new HttpError(400, "invalid_" + field, field + " 需要文本");
  const s = v.trim();
  if (s.length < lo) throw new HttpError(400, "invalid_" + field, field + " 为空或过短");
  if (s.length > hi) throw new HttpError(400, "invalid_" + field, field + " 过长");
  return s;
}
function timeOf(v: unknown, field: string): { iso: string; ms: number } {
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  if (!Number.isFinite(ms)) throw new HttpError(400, "invalid_" + field, field + " 需要 ISO 时间");
  return { iso: new Date(ms).toISOString(), ms };
}
function one(db: DatabaseSync, sql: string, ...args: any[]): R | undefined {
  return db.prepare(sql).get(...args) as R | undefined;
}
function many(db: DatabaseSync, sql: string, ...args: any[]): R[] {
  return db.prepare(sql).all(...args) as R[];
}
function overlaps(aS: string, aE: string, bS: string, bE: string): boolean {
  return Date.parse(aS) < Date.parse(bE) && Date.parse(aE) > Date.parse(bS);
}
function needSession(db: DatabaseSync, id: number): R {
  const s = one(db, "SELECT * FROM sessions WHERE id = ?", id);
  if (!s) throw new HttpError(404, "not_found", "课次不存在");
  return s;
}
function needGear(db: DatabaseSync, id: number): R {
  const g = one(db, "SELECT * FROM gear_items WHERE id = ?", id);
  if (!g) throw new HttpError(404, "not_found", "装备不存在");
  return g;
}
function needEnrollment(db: DatabaseSync, id: number): R {
  const e = one(db, "SELECT * FROM enrollments WHERE id = ?", id);
  if (!e) throw new HttpError(404, "not_found", "报名记录不存在");
  return e;
}
function enrollmentsOf(db: DatabaseSync, sessionId: number): R[] {
  return many(db, "SELECT * FROM enrollments WHERE session_id = ? ORDER BY id", sessionId);
}
function confirmedOf(db: DatabaseSync, sessionId: number): number {
  return enrollmentsOf(db, sessionId).filter((e) => e.status === "confirmed").length;
}
function levelOfCourse(db: DatabaseSync, courseTypeId: number): number {
  return (one(db, "SELECT level FROM course_types WHERE id = ?", courseTypeId) as R).level;
}
function levelOfStudent(db: DatabaseSync, userId: number): number | null {
  const st = one(db, "SELECT level FROM students WHERE user_id = ?", userId);
  return st ? Number(st.level) : null;
}
function enrollOut(e: R) {
  return {
    id: Number(e.id), sessionId: Number(e.session_id), studentUserId: Number(e.student_user_id), status: e.status,
    invitedAt: e.invited_at ?? null, inviteExpiresAt: e.invite_expires_at ?? null,
    rescheduledToSessionId: e.rescheduled_to_session_id ?? null, rescheduledToEnrollmentId: e.rescheduled_to_enrollment_id ?? null,
    createdAt: e.created_at, updatedAt: e.updated_at,
  };
}
function ensureRefs(db: DatabaseSync, refs: { courseTypeId?: number; coachId?: number; beachId?: number }) {
  if (refs.courseTypeId !== undefined && !one(db, "SELECT id FROM course_types WHERE id = ?", refs.courseTypeId)) throw new HttpError(400, "invalid_courseTypeId", "课程类型不存在");
  if (refs.coachId !== undefined && !one(db, "SELECT id FROM coaches WHERE id = ?", refs.coachId)) throw new HttpError(400, "invalid_coachId", "教练不存在");
  if (refs.beachId !== undefined && !one(db, "SELECT id FROM beaches WHERE id = ?", refs.beachId)) throw new HttpError(400, "invalid_beachId", "沙滩不存在");
}
function openForSignup(s: R, now: string) {
  if (s.status !== "scheduled") throw new HttpError(409, "session_closed", "课次已取消");
  if (Date.parse(now) >= Date.parse(s.starts_at)) throw new HttpError(409, "session_started", "课次已开始");
}

function nextInvite(db: DatabaseSync, s: R, now: string): { row: R; audit: ActionAudit } | null {
  if (s.status !== "scheduled" || Date.parse(now) >= Date.parse(s.starts_at)) return null;
  if (confirmedOf(db, Number(s.id)) >= Number(s.capacity)) return null;
  const needLevel = levelOfCourse(db, Number(s.course_type_id));
  const waiting = many(db,
    "SELECT e.*, st.level AS student_level FROM enrollments e JOIN students st ON st.user_id = e.student_user_id WHERE e.session_id = ? AND e.status = 'waitlist' ORDER BY e.id ASC", Number(s.id));
  const pick = waiting.find((e) => Number(e.student_level) >= needLevel);
  if (!pick) return null;
  const expiryMs = Math.min(Date.parse(now) + INVITE_WINDOW_MINUTES * MIN, Date.parse(s.starts_at));
  const expiry = new Date(expiryMs).toISOString();
  db.prepare("UPDATE enrollments SET status = 'invited', invited_at = ?, invite_expires_at = ?, updated_at = ? WHERE id = ?").run(now, expiry, now, pick.id);
  const row = one(db, "SELECT * FROM enrollments WHERE id = ?", pick.id) as R;
  return { row, audit: { action: "invitation.issue", objectType: "enrollment", objectId: Number(row.id), before: { status: "waitlist" }, after: { status: "invited", inviteExpiresAt: expiry }, outcome: "ok" } };
}

export function createSession({ db, body, now }: ActionContext): ActionOutcome {
  const courseTypeId = intOf(body.courseTypeId, "courseTypeId", 1);
  const coachId = intOf(body.coachId, "coachId", 1);
  const beachId = intOf(body.beachId, "beachId", 1);
  const capacity = intOf(body.capacity, "capacity", 1, 50);
  const starts = timeOf(body.startsAt, "startsAt");
  const ends = timeOf(body.endsAt, "endsAt");
  if (ends.ms <= starts.ms) throw new HttpError(400, "invalid_time_range", "结束必须晚于开始");
  if (ends.ms <= Date.parse(now)) throw new HttpError(400, "session_in_past", "不能创建已结束课次");
  ensureRefs(db, { courseTypeId, coachId, beachId });
  const scheduled = many(db, "SELECT * FROM sessions WHERE status = 'scheduled'");
  const coachHit = scheduled.find((s) => Number(s.coach_id) === coachId && overlaps(s.starts_at, s.ends_at, starts.iso, ends.iso));
  if (coachHit) throw new HttpError(409, "coach_conflict", "教练时段冲突", { conflictSessionId: Number(coachHit.id) });
  const beachHit = scheduled.find((s) => Number(s.beach_id) === beachId && overlaps(s.starts_at, s.ends_at, starts.iso, ends.iso));
  if (beachHit) throw new HttpError(409, "beach_conflict", "沙滩教学区冲突", { conflictSessionId: Number(beachHit.id) });
  const res = db.prepare("INSERT INTO sessions (course_type_id, coach_id, beach_id, starts_at, ends_at, capacity, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)").run(courseTypeId, coachId, beachId, starts.iso, ends.iso, capacity, now);
  const id = Number(res.lastInsertRowid);
  return { status: 201, body: { ok: true, session: getSessionView(id) }, audits: [{ action: "session.create", objectType: "session", objectId: id, before: null, after: { courseTypeId, coachId, beachId, startsAt: starts.iso, endsAt: ends.iso, capacity }, outcome: "ok" }] };
}

export function setSessionCapacity({ db, body, params }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const s = needSession(db, id);
  if (s.status !== "scheduled") throw new HttpError(409, "session_closed", "课次已取消");
  const capacity = intOf(body.capacity, "capacity", 1, 50);
  const confirmed = confirmedOf(db, id);
  if (capacity < confirmed) throw new HttpError(409, "capacity_below_confirmed", "容量不能低于已确认人数", { confirmedCount: confirmed });
  db.prepare("UPDATE sessions SET capacity = ? WHERE id = ?").run(capacity, id);
  return { status: 200, body: { ok: true, session: getSessionView(id) }, audits: [{ action: "session.capacity", objectType: "session", objectId: id, before: { capacity: Number(s.capacity) }, after: { capacity }, outcome: "ok" }] };
}

export function reassignCoach({ db, body, params, now }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const s = needSession(db, id);
  if (s.status !== "scheduled") throw new HttpError(409, "session_closed", "课次已取消");
  if (Date.parse(now) >= Date.parse(s.starts_at)) throw new HttpError(409, "session_started", "课次已开始");
  const coachId = intOf(body.coachId, "coachId", 1);
  ensureRefs(db, { coachId });
  if (coachId !== Number(s.coach_id)) {
    const hit = many(db, "SELECT * FROM sessions WHERE status = 'scheduled' AND id <> ?", id).find((x) => Number(x.coach_id) === coachId && overlaps(x.starts_at, x.ends_at, s.starts_at, s.ends_at));
    if (hit) throw new HttpError(409, "coach_conflict", "新教练已有重叠课次", { conflictSessionId: Number(hit.id) });
    db.prepare("UPDATE sessions SET coach_id = ? WHERE id = ?").run(coachId, id);
  }
  return { status: 200, body: { ok: true, session: getSessionView(id) }, audits: [{ action: "session.reassign", objectType: "session", objectId: id, before: { coachId: Number(s.coach_id) }, after: { coachId }, outcome: "ok" }] };
}

export function createTemplate({ db, body, now }: ActionContext): ActionOutcome {
  const courseTypeId = intOf(body.courseTypeId, "courseTypeId", 1);
  const coachId = intOf(body.coachId, "coachId", 1);
  const beachId = intOf(body.beachId, "beachId", 1);
  ensureRefs(db, { courseTypeId, coachId, beachId });
  const weekday = intOf(body.weekday, "weekday", 0, 6);
  const startTime = strOf(body.startTime, "startTime", 1, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) throw new HttpError(400, "invalid_startTime", "开始时间需要 HH:MM");
  const durationMin = intOf(body.durationMin, "durationMin", 15, 480);
  const capacity = intOf(body.capacity, "capacity", 1, 50);
  const res = db.prepare("INSERT INTO templates (course_type_id, coach_id, beach_id, weekday, start_time, duration_min, capacity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(courseTypeId, coachId, beachId, weekday, startTime, durationMin, capacity, now);
  const id = Number(res.lastInsertRowid);
  return { status: 201, body: { ok: true, template: listTemplates().find((t) => t.id === id) }, audits: [{ action: "template.create", objectType: "template", objectId: id, before: null, after: { courseTypeId, coachId, beachId, weekday, startTime, durationMin, capacity }, outcome: "ok" }] };
}

export function updateTemplate({ db, body, params }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const cur = one(db, "SELECT * FROM templates WHERE id = ?", id);
  if (!cur) throw new HttpError(404, "not_found", "模板不存在");
  const next = {
    courseTypeId: body.courseTypeId !== undefined ? intOf(body.courseTypeId, "courseTypeId", 1) : Number(cur.course_type_id),
    coachId: body.coachId !== undefined ? intOf(body.coachId, "coachId", 1) : Number(cur.coach_id),
    beachId: body.beachId !== undefined ? intOf(body.beachId, "beachId", 1) : Number(cur.beach_id),
    weekday: body.weekday !== undefined ? intOf(body.weekday, "weekday", 0, 6) : Number(cur.weekday),
    startTime: body.startTime !== undefined ? strOf(body.startTime, "startTime", 1, 5) : String(cur.start_time),
    durationMin: body.durationMin !== undefined ? intOf(body.durationMin, "durationMin", 15, 480) : Number(cur.duration_min),
    capacity: body.capacity !== undefined ? intOf(body.capacity, "capacity", 1, 50) : Number(cur.capacity),
  };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(next.startTime)) throw new HttpError(400, "invalid_startTime", "开始时间需要 HH:MM");
  ensureRefs(db, next);
  db.prepare("UPDATE templates SET course_type_id = ?, coach_id = ?, beach_id = ?, weekday = ?, start_time = ?, duration_min = ?, capacity = ? WHERE id = ?").run(next.courseTypeId, next.coachId, next.beachId, next.weekday, next.startTime, next.durationMin, next.capacity, id);
  return { status: 200, body: { ok: true, template: listTemplates().find((t) => t.id === id) }, audits: [{ action: "template.update", objectType: "template", objectId: id, before: { coachId: Number(cur.coach_id), startTime: cur.start_time, capacity: Number(cur.capacity) }, after: next, outcome: "ok" }] };
}

export function generateWeek({ db, body, now }: ActionContext): ActionOutcome {
  const ws = timeOf(body.weekStart, "weekStart");
  const d = new Date(ws.iso);
  const mondayMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  const weekEnd = mondayMs + 7 * DAY;
  const templates = many(db, "SELECT * FROM templates ORDER BY id");
  const created: number[] = [], skipped: { templateId: number; startsAt: string; reason: string }[] = [];
  for (const t of templates) {
    const [hh, mm] = String(t.start_time).split(":").map(Number);
    const slotMs = mondayMs + Number(t.weekday) * DAY + hh * HOUR + mm * MIN;
    const already = many(db, "SELECT * FROM sessions WHERE template_id = ?", t.id).some((s) => {
      const ms = Date.parse(s.starts_at);
      return ms >= mondayMs && ms < weekEnd;
    });
    if (already) { skipped.push({ templateId: Number(t.id), startsAt: new Date(slotMs).toISOString(), reason: "week_generated" }); continue; }
    const sIso = new Date(slotMs).toISOString(), eIso = new Date(slotMs + Number(t.duration_min) * MIN).toISOString();
    const scheduled = many(db, "SELECT * FROM sessions WHERE status = 'scheduled'");
    if (scheduled.some((s) => Number(s.coach_id) === Number(t.coach_id) && overlaps(s.starts_at, s.ends_at, sIso, eIso))) { skipped.push({ templateId: Number(t.id), startsAt: sIso, reason: "coach_conflict" }); continue; }
    if (scheduled.some((s) => Number(s.beach_id) === Number(t.beach_id) && overlaps(s.starts_at, s.ends_at, sIso, eIso))) { skipped.push({ templateId: Number(t.id), startsAt: sIso, reason: "beach_conflict" }); continue; }
    const res = db.prepare("INSERT INTO sessions (course_type_id, coach_id, beach_id, starts_at, ends_at, capacity, status, template_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?, ?)").run(t.course_type_id, t.coach_id, t.beach_id, sIso, eIso, t.capacity, t.id, now);
    created.push(Number(res.lastInsertRowid));
  }
  return { status: 200, body: { ok: true, weekStart: new Date(mondayMs).toISOString(), created, createdCount: created.length, skipped, skippedCount: skipped.length }, audits: [{ action: "schedule.generate", objectType: "schedule", objectId: new Date(mondayMs).toISOString(), before: null, after: { weekStart: new Date(mondayMs).toISOString(), created, skipped }, outcome: "ok" }] };
}

export function enroll({ actor, db, body, now, params }: ActionContext): ActionOutcome {
  const sid = intOf(params.id, "id", 1);
  const s = needSession(db, sid);
  if (body.studentId !== undefined && Number(body.studentId) !== actor.id) throw new HttpError(403, "forbidden", "只能为本人报名");
  openForSignup(s, now);
  const level = levelOfStudent(db, actor.id);
  if (level === null) throw new HttpError(403, "forbidden", "非学员账号不能报名");
  const needLevel = levelOfCourse(db, Number(s.course_type_id));
  if (level < needLevel) throw new HttpError(400, "level_too_low", "等级不足", { studentLevel: level, requiredLevel: needLevel });
  const list = enrollmentsOf(db, sid);
  if (list.some((e) => Number(e.student_user_id) === actor.id && ACTIVE_LIST.includes(e.status))) throw new HttpError(409, "already_enrolled", "已有有效报名或候补");
  const confirmed = list.filter((e) => e.status === "confirmed").length;
  const status = confirmed < Number(s.capacity) ? "confirmed" : "waitlist";
  const res = db.prepare("INSERT INTO enrollments (session_id, student_user_id, status, source, created_at, updated_at) VALUES (?, ?, ?, 'direct', ?, ?)").run(sid, actor.id, status, now, now);
  const row = one(db, "SELECT * FROM enrollments WHERE id = ?", Number(res.lastInsertRowid)) as R;
  return { status: 201, body: { ok: true, enrollment: enrollOut(row), sessionId: sid }, audits: [{ action: "enrollment.create", objectType: "enrollment", objectId: Number(row.id), before: null, after: { sessionId: sid, studentUserId: actor.id, status }, outcome: "ok" }] };
}

export function inviteWaitlist({ db, now, params }: ActionContext): ActionOutcome {
  const sid = intOf(params.id, "id", 1);
  const s = needSession(db, sid);
  openForSignup(s, now);
  const audits: ActionAudit[] = [];
  for (const e of enrollmentsOf(db, sid)) {
    if (e.status === "invited" && e.invite_expires_at && Date.parse(e.invite_expires_at) <= Date.parse(now)) {
      db.prepare("UPDATE enrollments SET status = 'expired', updated_at = ? WHERE id = ?").run(now, e.id);
      audits.push({ action: "invitation.expire", objectType: "enrollment", objectId: Number(e.id), before: { status: "invited" }, after: { status: "expired" }, outcome: "ok" });
    }
  }
  const issued = nextInvite(db, s, now);
  if (issued) audits.push(issued.audit);
  return { status: 200, body: { ok: true, invited: issued ? enrollOut(issued.row) : null, expiredCount: audits.filter((a) => a.action === "invitation.expire").length, session: getSessionView(sid) }, audits };
}

export function confirmEnrollment({ actor, db, now, params }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const e = needEnrollment(db, id);
  if (levelOfStudent(db, actor.id) === null) throw new HttpError(403, "forbidden", "只有学员本人可以确认");
  if (Number(e.student_user_id) !== actor.id) throw new HttpError(403, "forbidden", "只能确认本人的邀约");
  if (e.status !== "invited") throw new HttpError(409, "not_invited", "当前不是待确认邀约");
  const s = needSession(db, Number(e.session_id));
  if (s.status !== "scheduled") throw new HttpError(409, "session_closed", "课次已取消");
  if (Date.parse(now) >= Date.parse(e.invite_expires_at)) {
    db.prepare("UPDATE enrollments SET status = 'expired', updated_at = ? WHERE id = ?").run(now, id);
    const audits: ActionAudit[] = [{ action: "invitation.expire", objectType: "enrollment", objectId: id, before: { status: "invited" }, after: { status: "expired" }, outcome: "ok" }];
    const issued = nextInvite(db, s, now);
    if (issued) audits.push(issued.audit);
    audits.push({ action: "enrollment.confirm", objectType: "enrollment", objectId: id, before: { status: "invited" }, after: null, detail: "invite_expired", outcome: "denied" });
    return { status: 409, body: { ok: false, error: "invite_expired", message: "邀约已过期，已依次递补" }, audits };
  }
  if (confirmedOf(db, Number(s.id)) >= Number(s.capacity)) throw new HttpError(409, "no_seat", "名额已被先确认者占用");
  db.prepare("UPDATE enrollments SET status = 'confirmed', updated_at = ? WHERE id = ?").run(now, id);
  const row = one(db, "SELECT * FROM enrollments WHERE id = ?", id) as R;
  return { status: 200, body: { ok: true, enrollment: enrollOut(row) }, audits: [{ action: "enrollment.confirm", objectType: "enrollment", objectId: id, before: { status: "invited" }, after: { status: "confirmed", sessionId: Number(s.id), studentUserId: actor.id }, outcome: "ok" }] };
}

export function declineEnrollment({ actor, db, now, params }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const e = needEnrollment(db, id);
  if (actor.role !== "front_desk" && Number(e.student_user_id) !== actor.id) throw new HttpError(403, "forbidden", "只能婉拒本人的候补邀约");
  if (!["invited", "waitlist"].includes(e.status)) throw new HttpError(409, "not_declinable", "该报名当前不能婉拒");
  const s = needSession(db, Number(e.session_id));
  db.prepare("UPDATE enrollments SET status = 'declined', updated_at = ? WHERE id = ?").run(now, id);
  const audits: ActionAudit[] = [{ action: "enrollment.decline", objectType: "enrollment", objectId: id, before: { status: e.status }, after: { status: "declined" }, outcome: "ok" }];
  let next: R | null = null;
  if (e.status === "invited" && s.status === "scheduled" && Date.parse(now) < Date.parse(s.starts_at) && confirmedOf(db, Number(s.id)) < Number(s.capacity)) {
    const issued = nextInvite(db, s, now);
    if (issued) { next = issued.row; audits.push(issued.audit); }
  }
  return { status: 200, body: { ok: true, enrollment: enrollOut(one(db, "SELECT * FROM enrollments WHERE id = ?", id) as R), nextInvited: next ? enrollOut(next) : null }, audits };
}

export function cancelEnrollment({ actor, db, now, params }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const e = needEnrollment(db, id);
  if (actor.role !== "front_desk" && Number(e.student_user_id) !== actor.id) throw new HttpError(403, "forbidden", "只能取消本人的报名");
  if (!ACTIVE_LIST.includes(e.status)) throw new HttpError(409, "not_active", "该报名当前不是有效状态");
  db.prepare("UPDATE enrollments SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, id);
  return { status: 200, body: { ok: true, enrollment: enrollOut(one(db, "SELECT * FROM enrollments WHERE id = ?", id) as R) }, audits: [{ action: "enrollment.cancel", objectType: "enrollment", objectId: id, before: { status: e.status, sessionId: Number(e.session_id), studentUserId: Number(e.student_user_id) }, after: { status: "cancelled" }, outcome: "ok" }] };
}

export function cancelSessionWeather({ actor, db, body, now, params }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const s = needSession(db, id);
  if (actor.role === "coach") {
    const c = one(db, "SELECT id FROM coaches WHERE user_id = ?", actor.id);
    if (!c || Number(c.id) !== Number(s.coach_id)) throw new HttpError(403, "forbidden", "只能取消本人执教的课次");
  }
  if (s.status !== "scheduled") throw new HttpError(409, "session_closed", "课次已取消");
  if (Date.parse(now) >= Date.parse(s.starts_at)) throw new HttpError(409, "session_started", "课次已开始");
  const basis = strOf(body.basis, "basis", 2, 500);
  const observed = timeOf(body.observedAt, "observedAt");
  if (observed.ms > Date.parse(now)) throw new HttpError(400, "observed_at_in_future", "观测时刻不能晚于当前时间");
  const audits: ActionAudit[] = [];
  db.prepare("UPDATE sessions SET status = 'cancelled', cancel_basis = ?, observed_at = ?, cancelled_at = ?, cancelled_by = ? WHERE id = ?").run(basis, observed.iso, now, actor.id, id);
  audits.push({ action: "session.cancel", objectType: "session", objectId: id, before: { status: "scheduled", coachId: Number(s.coach_id), startsAt: s.starts_at }, after: { status: "cancelled", basis, observedAt: observed.iso }, outcome: "ok" });
  const rows = enrollmentsOf(db, id);
  for (const e of rows.filter((x) => x.status === "invited")) {
    db.prepare("UPDATE enrollments SET status = 'expired', updated_at = ? WHERE id = ?").run(now, e.id);
    audits.push({ action: "invitation.expire", objectType: "enrollment", objectId: Number(e.id), before: { status: "invited" }, after: { status: "expired" }, detail: "session_cancelled", outcome: "ok" });
  }
  const level = levelOfCourse(db, Number(s.course_type_id));
  const windowEnd = Date.parse(s.starts_at) + RESCHEDULE_WINDOW_DAYS * DAY;
  const scheduled: R[] = many(db, "SELECT * FROM sessions WHERE status = 'scheduled' AND id <> ?", id).map((x: R): R => ({ ...x, courseLevel: levelOfCourse(db, Number(x.course_type_id)) }));
  const rescheduled: unknown[] = [], pending: unknown[] = [], rebound: number[] = [];
  for (const old of rows.filter((x) => x.status === "confirmed")) {
    const studentId = Number(old.student_user_id);
    const candidates = scheduled.filter((c) => {
      const startMs = Date.parse(c.starts_at);
      if (c.courseLevel !== level) return false;
      if (startMs <= Date.parse(now) || startMs < Date.parse(s.starts_at) || startMs > windowEnd) return false;
      if (confirmedOf(db, Number(c.id)) >= Number(c.capacity)) return false;
      if (enrollmentsOf(db, Number(c.id)).some((e) => Number(e.student_user_id) === studentId && ACTIVE_LIST.includes(e.status))) return false;
      const coachBusy = many(db, "SELECT * FROM sessions WHERE status = 'scheduled' AND coach_id = ? AND id <> ?", s.coach_id, c.id)
        .some((x) => overlaps(x.starts_at, x.ends_at, c.starts_at, c.ends_at));
      return !coachBusy;
    }).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || Number(a.id) - Number(b.id));
    const target = candidates[0];
    if (target) {
      const res = db.prepare("INSERT INTO enrollments (session_id, student_user_id, status, source, created_at, updated_at) VALUES (?, ?, 'confirmed', 'reschedule', ?, ?)").run(target.id, studentId, now, now);
      const newId = Number(res.lastInsertRowid);
      db.prepare("UPDATE enrollments SET status = 'rescheduled', rescheduled_to_enrollment_id = ?, rescheduled_to_session_id = ?, updated_at = ? WHERE id = ?").run(newId, Number(target.id), now, old.id);
      for (const r of many(db, "SELECT * FROM rentals WHERE session_id = ? AND student_user_id = ? AND status = 'checked_out'", id, studentId)) {
        db.prepare("UPDATE rentals SET session_id = ?, starts_at = ?, ends_at = ?, due_at = ?, fee_exempt = 1 WHERE id = ?").run(target.id, target.starts_at, target.ends_at, target.ends_at, r.id);
        rebound.push(Number(r.id));
        audits.push({ action: "rental.rebind", objectType: "rental", objectId: Number(r.id), before: { sessionId: id, dueAt: s.ends_at, feeExempt: false }, after: { sessionId: Number(target.id), dueAt: target.ends_at, feeExempt: true }, outcome: "ok" });
      }
      rescheduled.push({ enrollmentId: Number(old.id), studentUserId: studentId, newEnrollmentId: newId, newSessionId: Number(target.id) });
      audits.push({ action: "enrollment.reschedule", objectType: "enrollment", objectId: Number(old.id), before: { sessionId: id, status: "confirmed" }, after: { sessionId: Number(target.id), status: "rescheduled", newEnrollmentId: newId }, outcome: "ok" });
    } else {
      db.prepare("UPDATE enrollments SET status = 'reschedule_pending', updated_at = ? WHERE id = ?").run(now, old.id);
      for (const r of many(db, "SELECT * FROM rentals WHERE session_id = ? AND student_user_id = ? AND status = 'checked_out'", id, studentId)) {
        db.prepare("UPDATE rentals SET fee_exempt = 1 WHERE id = ?").run(r.id);
        audits.push({ action: "rental.fee_exempt", objectType: "rental", objectId: Number(r.id), before: { feeExempt: false }, after: { feeExempt: true }, detail: "session_cancelled_pending_reschedule", outcome: "ok" });
      }
      pending.push({ enrollmentId: Number(old.id), studentUserId: studentId });
      audits.push({ action: "enrollment.reschedule_pending", objectType: "enrollment", objectId: Number(old.id), before: { sessionId: id, status: "confirmed" }, after: { status: "reschedule_pending" }, outcome: "ok" });
    }
  }
  return { status: 200, body: { ok: true, session: getSessionView(id), rescheduled, pending, waitlistNotPromoted: true, reboundRentals: rebound }, audits };
}

export function updateGearStatus({ db, body, params }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const g = needGear(db, id);
  const status = strOf(body.status, "status", 1, 20);
  if (!["available", "maintenance", "retired"].includes(status)) throw new HttpError(400, "invalid_status", "状态不合法");
  if (g.status === "lost") throw new HttpError(409, "gear_lost", "遗失装备不能转回库存");
  if (g.status === "retired") throw new HttpError(409, "gear_retired", "已报废装备不能再流转");
  if (one(db, "SELECT id FROM rentals WHERE gear_item_id = ? AND status = 'checked_out' LIMIT 1", id)) throw new HttpError(409, "gear_in_use", "装备仍在租用中");
  const allowed = status === g.status
    || (g.status === "available" && (status === "maintenance" || status === "retired"))
    || (g.status === "maintenance" && (status === "available" || status === "retired"));
  if (!allowed) throw new HttpError(409, "invalid_transition", "不允许的状态流转");
  db.prepare("UPDATE gear_items SET status = ? WHERE id = ?").run(status, id);
  return { status: 200, body: { ok: true, gear: listGear().find((x) => x.id === id) || null }, audits: [{ action: "gear.status", objectType: "gear", objectId: id, before: { status: g.status }, after: { status }, outcome: "ok" }] };
}

export function checkoutRental({ db, body, now, requestId }: ActionContext): ActionOutcome {
  const sessionId = intOf(body.sessionId, "sessionId", 1);
  const studentUserId = intOf(body.studentUserId, "studentUserId", 1);
  const gearItemId = intOf(body.gearItemId, "gearItemId", 1);
  const conditionOut = body.conditionOut === undefined ? "intact" : strOf(body.conditionOut, "conditionOut", 1, 200);
  const s = needSession(db, sessionId);
  if (s.status !== "scheduled") throw new HttpError(409, "session_closed", "课次已取消");
  if (Date.parse(now) >= Date.parse(s.ends_at)) throw new HttpError(409, "session_ended", "课次已结束");
  const enrollment = enrollmentsOf(db, sessionId).filter((e) => Number(e.student_user_id) === studentUserId && e.status === "confirmed").pop();
  if (!enrollment) throw new HttpError(409, "not_enrolled", "只对已确认学员发放装备");
  const g = needGear(db, gearItemId);
  if (g.status !== "available") throw new HttpError(409, "gear_unavailable", "装备不可发放");
  const hit = many(db, "SELECT * FROM rentals WHERE gear_item_id = ? AND status = 'checked_out'", gearItemId).find((r) => overlaps(r.starts_at, r.ends_at, s.starts_at, s.ends_at));
  if (hit) throw new HttpError(409, "gear_conflict", "该装备区间冲突", { conflictRentalId: Number(hit.id) });
  const res = db.prepare("INSERT INTO rentals (gear_item_id, session_id, student_user_id, enrollment_id, starts_at, ends_at, due_at, checked_out_at, condition_out, status, deposit_cents, deposit_status, fee_exempt, checkout_request_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'checked_out', ?, 'frozen', 0, ?, ?)").run(gearItemId, sessionId, studentUserId, enrollment.id, s.starts_at, s.ends_at, s.ends_at, now, conditionOut, g.deposit_cents, requestId, now);
  const id = Number(res.lastInsertRowid);
  return { status: 201, body: { ok: true, rental: getRentalView(id) }, audits: [{ action: "rental.checkout", objectType: "rental", objectId: id, before: null, after: { gearItemId, gearCode: g.code, sessionId, studentUserId, enrollmentId: Number(enrollment.id), depositCents: Number(g.deposit_cents), conditionOut, dueAt: s.ends_at }, outcome: "ok" }] };
}

export function returnRental({ db, body, params, now, requestId }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const r = one(db, "SELECT * FROM rentals WHERE id = ?", id);
  if (!r) throw new HttpError(404, "not_found", "租约不存在");
  if (r.status !== "checked_out") throw new HttpError(409, "not_rented", "租约已归还");
  const conditionIn = strOf(body.conditionIn, "conditionIn", 1, 20);
  if (!["intact", "damaged", "lost"].includes(conditionIn)) throw new HttpError(400, "invalid_conditionIn", "验收结果不合法");
  const deposit = Number(r.deposit_cents);
  const exempt = Number(r.fee_exempt) === 1;
  let fee = 0;
  if (!exempt) {
    const late = Date.parse(now) - Date.parse(r.due_at) - OVERTIME_GRACE_MINUTES * MIN;
    if (late > 0) fee = Math.min(deposit, Math.ceil(late / HOUR) * OVERTIME_HOURLY_FEE_CENTS);
  }
  const damage = conditionIn === "damaged" ? (deposit * DAMAGE_CHARGE_PERCENT - (deposit * DAMAGE_CHARGE_PERCENT) % 100) / 100 : 0;
  const refund = conditionIn === "lost" ? 0 : Math.max(0, deposit - fee - damage);
  const depStatus = conditionIn === "lost" ? "compensation_pending" : "settled";
  db.prepare("UPDATE rentals SET status = 'returned', returned_at = ?, condition_in = ?, deposit_status = ?, overtime_fee_cents = ?, damage_charge_cents = ?, refund_cents = ?, return_request_id = ? WHERE id = ?").run(now, conditionIn, depStatus, fee, damage, refund, requestId, id);
  const g = needGear(db, Number(r.gear_item_id));
  const nextStatus = conditionIn === "damaged" ? "maintenance" : conditionIn === "lost" ? "lost" : g.status;
  if (nextStatus !== g.status) db.prepare("UPDATE gear_items SET status = ? WHERE id = ?").run(nextStatus, g.id);
  return { status: 200, body: { ok: true, rental: getRentalView(id), gear: listGear().find((x) => x.id === Number(g.id)) || null }, audits: [{ action: "rental.return", objectType: "rental", objectId: id, before: { status: "checked_out", depositStatus: "frozen" }, after: { status: "returned", conditionIn, returnedAt: now, depositStatus: depStatus, overtimeFeeCents: fee, damageChargeCents: damage, refundCents: refund, feeExempt: exempt }, detail: exempt ? "weather_fee_exempt" : undefined, outcome: "ok" }] };
}

export function changeUserRole({ actor, db, body, params }: ActionContext): ActionOutcome {
  const id = intOf(params.id, "id", 1);
  const u = one(db, "SELECT * FROM users WHERE id = ?", id);
  if (!u) throw new HttpError(404, "not_found", "账号不存在");
  if (id === actor.id) throw new HttpError(409, "self_role_change", "不能变更自己的角色");
  const role = strOf(body.role, "role", 1, 20);
  if (!["manager", "front_desk", "gear_staff"].includes(role)) throw new HttpError(400, "invalid_role", "角色不合法");
  if (!["manager", "front_desk", "gear_staff"].includes(u.role)) throw new HttpError(409, "fixed_role", "该账号角色固定");
  if (u.role !== role) db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
  return { status: 200, body: { ok: true, user: { id, username: u.username, displayName: u.display_name, role } }, audits: [{ action: "user.role", objectType: "user", objectId: id, before: { role: u.role }, after: { role }, outcome: "ok" }] };
}
