import type { DatabaseSync } from "node:sqlite";
import type { ActionAudit, ActionContext, ActionOutcome } from "./action";
import { getSessionView, getRentalView, listGear, listTemplates } from "./queries";
import { HttpError } from "./types";
import {
  DAMAGE_CHARGE_PERCENT,
  INVITE_WINDOW_MINUTES,
  OVERTIME_GRACE_MINUTES,
  OVERTIME_HOURLY_FEE_CENTS,
  RESCHEDULE_WINDOW_DAYS,
} from "./constants";

type Row = Record<string, any>;
const DAY_MS = 86400000, HOUR_MS = 3600000, MINUTE_MS = 60000;
const ACTIVE = "('confirmed','waitlist','invited','reschedule_pending')";

function asInt(v: unknown, name: string, opts: { min?: number; max?: number } = {}): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : NaN;
  if (!Number.isInteger(n)) throw new HttpError(400, "invalid_" + name, name + " 必须是整数");
  if (opts.min !== undefined && n < opts.min) throw new HttpError(400, "invalid_" + name, name + " 不能小于 " + opts.min);
  if (opts.max !== undefined && n > opts.max) throw new HttpError(400, "invalid_" + name, name + " 不能大于 " + opts.max);
  return n;
}

function asText(v: unknown, name: string, opts: { min?: number; max?: number } = {}): string {
  if (typeof v !== "string") throw new HttpError(400, "invalid_" + name, name + " 必须是文本");
  const s = v.trim();
  if (s.length < (opts.min ?? 0)) throw new HttpError(400, "invalid_" + name, name + " 不能为空");
  if (s.length > (opts.max ?? 1000)) throw new HttpError(400, "invalid_" + name, name + " 过长");
  return s;
}

function asTime(v: unknown, name: string): { iso: string; ms: number } {
  if (typeof v !== "string") throw new HttpError(400, "invalid_" + name, name + " 必须是 ISO 时间");
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) throw new HttpError(400, "invalid_" + name, name + " 必须是合法 ISO 时间");
  return { iso: new Date(ms).toISOString(), ms };
}

function asId(v: unknown, name: string): number {
  return asInt(v, name, { min: 1 });
}

function bodyEnrollment(row: Row) {
  return {
    id: Number(row.id),
    sessionId: Number(row.session_id),
    studentUserId: Number(row.student_user_id),
    status: row.status as string,
    invitedAt: row.invited_at ?? null,
    inviteExpiresAt: row.invite_expires_at ?? null,
    rescheduledToSessionId: row.rescheduled_to_session_id ?? null,
    rescheduledToEnrollmentId: row.rescheduled_to_enrollment_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function enrollmentRow(db: DatabaseSync, id: number): Row {
  const row = db.prepare("SELECT * FROM enrollments WHERE id = ?").get(id) as Row | undefined;
  if (!row) throw new HttpError(404, "not_found", "报名记录不存在");
  return row;
}

function sessionRow(db: DatabaseSync, id: number): Row {
  const row = db.prepare("SELECT * FROM sessions WHERE id = ?").get(id) as Row | undefined;
  if (!row) throw new HttpError(404, "not_found", "课次不存在");
  return row;
}

function gearRow(db: DatabaseSync, id: number): Row {
  const row = db.prepare("SELECT * FROM gear_items WHERE id = ?").get(id) as Row | undefined;
  if (!row) throw new HttpError(404, "not_found", "装备不存在");
  return row;
}

function confirmedCount(db: DatabaseSync, sessionId: number): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM enrollments WHERE session_id = ? AND status = 'confirmed'").get(sessionId) as { n: number }).n;
}

function courseLevelOf(db: DatabaseSync, session: Row): number {
  return (db.prepare("SELECT level FROM course_types WHERE id = ?").get(session.course_type_id) as { level: number }).level;
}

function ensureReferences(db: DatabaseSync, ids: { courseTypeId?: number; coachId?: number; beachId?: number }): void {
  if (ids.courseTypeId !== undefined && !db.prepare("SELECT 1 AS x FROM course_types WHERE id = ?").get(ids.courseTypeId)) {
    throw new HttpError(400, "invalid_courseTypeId", "课程类型不存在");
  }
  if (ids.coachId !== undefined && !db.prepare("SELECT 1 AS x FROM coaches WHERE id = ?").get(ids.coachId)) {
    throw new HttpError(400, "invalid_coachId", "教练不存在");
  }
  if (ids.beachId !== undefined && !db.prepare("SELECT 1 AS x FROM beaches WHERE id = ?").get(ids.beachId)) {
    throw new HttpError(400, "invalid_beachId", "沙滩不存在");
  }
}

function assertSessionOpenForSignup(session: Row, now: string): void {
  if (session.status !== "scheduled") throw new HttpError(409, "session_closed", "课次已取消");
  if (Date.parse(now) >= Date.parse(session.starts_at)) throw new HttpError(409, "session_started", "课次已开始，不能再报名或调整");
}

function inviterExpiry(now: string, startsAt: string): string {
  const cap = Date.parse(now) + INVITE_WINDOW_MINUTES * MINUTE_MS;
  const start = Date.parse(startsAt);
  return new Date(Math.min(cap, start)).toISOString();
}

function inviteAudit(row: Row): ActionAudit {
  return { action: "invitation.issue", objectType: "enrollment", objectId: Number(row.id), before: { status: "waitlist" }, after: { status: "invited", inviteExpiresAt: row.invite_expires_at }, outcome: "ok" };
}

/** 为课次发出下一封候补邀约：只在课次未开始、未取消且已确认人数小于容量时进行。 */
function issueNextInvite(db: DatabaseSync, session: Row, now: string): { row: Row; audits: ActionAudit[] } | null {
  if (session.status !== "scheduled") return null;
  if (Date.parse(now) >= Date.parse(session.starts_at)) return null;
  if (confirmedCount(db, Number(session.id)) >= Number(session.capacity)) return null;
  const next = db.prepare(
    "SELECT e.* FROM enrollments e JOIN students st ON st.user_id = e.student_user_id " +
    "WHERE e.session_id = ? AND e.status = 'waitlist' AND st.level >= (SELECT level FROM course_types WHERE id = ?) " +
    "ORDER BY e.id ASC LIMIT 1"
  ).get(session.id, session.course_type_id) as Row | undefined;
  if (!next) return null;
  const expiresAt = inviterExpiry(now, session.starts_at);
  db.prepare("UPDATE enrollments SET status = 'invited', invited_at = ?, invite_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'waitlist'")
    .run(now, expiresAt, now, next.id);
  const updated = db.prepare("SELECT * FROM enrollments WHERE id = ?").get(next.id) as Row;
  return { row: updated, audits: [inviteAudit(updated)] };
}

/** 把已过邀约截止时刻的邀约标为过期；不自动占座。 */
function expireStaleInvites(db: DatabaseSync, session: Row, now: string): { expired: Row[]; audits: ActionAudit[] } {
  const stale = db.prepare("SELECT * FROM enrollments WHERE session_id = ? AND status = 'invited' AND invite_expires_at <= ? ORDER BY id ASC").all(session.id, now) as Row[];
  const audits: ActionAudit[] = [];
  const expired: Row[] = [];
  for (const row of stale) {
    const res = db.prepare("UPDATE enrollments SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'invited'").run(now, row.id);
    if (Number(res.changes) > 0) {
      expired.push(row);
      audits.push({ action: "invitation.expire", objectType: "enrollment", objectId: Number(row.id), before: { status: "invited", inviteExpiresAt: row.invite_expires_at }, after: { status: "expired" }, outcome: "ok" });
    }
  }
  return { expired, audits };
}

// ---------------------------------------------------------------------------
// 排期：单次课次、容量、改派、周模板与按周生成
// ---------------------------------------------------------------------------

export function createSession({ db, body, now }: ActionContext): ActionOutcome {
  const courseTypeId = asId(body.courseTypeId, "courseTypeId");
  const coachId = asId(body.coachId, "coachId");
  const beachId = asId(body.beachId, "beachId");
  const capacity = asInt(body.capacity, "capacity", { min: 1, max: 50 });
  const starts = asTime(body.startsAt, "startsAt");
  const ends = asTime(body.endsAt, "endsAt");
  if (ends.ms <= starts.ms) throw new HttpError(400, "invalid_time_range", "结束时间必须晚于开始时间");
  if (ends.ms <= Date.parse(now)) throw new HttpError(400, "session_in_past", "不能创建已经结束的课次");
  ensureReferences(db, { courseTypeId, coachId, beachId });
  const coachConflict = db.prepare(
    "SELECT id FROM sessions WHERE coach_id = ? AND status = 'scheduled' AND starts_at < ? AND ends_at > ? LIMIT 1"
  ).get(coachId, ends.iso, starts.iso) as Row | undefined;
  if (coachConflict) throw new HttpError(409, "coach_conflict", "该教练在此时段已有其他课次或未结束课次", { conflictSessionId: Number(coachConflict.id) });
  const beachConflict = db.prepare(
    "SELECT id FROM sessions WHERE beach_id = ? AND status = 'scheduled' AND starts_at < ? AND ends_at > ? LIMIT 1"
  ).get(beachId, ends.iso, starts.iso) as Row | undefined;
  if (beachConflict) throw new HttpError(409, "beach_conflict", "该沙滩教学区在此时段已被占用", { conflictSessionId: Number(beachConflict.id) });
  const res = db.prepare(
    "INSERT INTO sessions (course_type_id, coach_id, beach_id, starts_at, ends_at, capacity, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)"
  ).run(courseTypeId, coachId, beachId, starts.iso, ends.iso, capacity, now);
  const id = Number(res.lastInsertRowid);
  const view = getSessionView(id);
  return { status: 201, body: { ok: true, session: view }, audits: [{ action: "session.create", objectType: "session", objectId: id, before: null, after: { courseTypeId, coachId, beachId, startsAt: starts.iso, endsAt: ends.iso, capacity }, outcome: "ok" }] };
}

export function setSessionCapacity({ db, body, params, now }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const session = sessionRow(db, id);
  if (session.status !== "scheduled") throw new HttpError(409, "session_closed", "已取消的课次不能调整容量");
  const capacity = asInt(body.capacity, "capacity", { min: 1, max: 50 });
  const confirmed = confirmedCount(db, id);
  if (capacity < confirmed) throw new HttpError(409, "capacity_below_confirmed", "容量不能低于已确认人数", { confirmedCount: confirmed });
  const before = { capacity: Number(session.capacity) };
  db.prepare("UPDATE sessions SET capacity = ? WHERE id = ?").run(capacity, id);
  return { status: 200, body: { ok: true, session: getSessionView(id) }, audits: [{ action: "session.capacity", objectType: "session", objectId: id, before, after: { capacity }, outcome: "ok" }] };
}

export function reassignCoach({ db, body, params, now }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const session = sessionRow(db, id);
  if (session.status !== "scheduled") throw new HttpError(409, "session_closed", "已取消的课次不能改派教练");
  if (Date.parse(now) >= Date.parse(session.starts_at)) throw new HttpError(409, "session_started", "课次已开始，不能改派教练");
  const coachId = asId(body.coachId, "coachId");
  ensureReferences(db, { coachId });
  if (coachId !== Number(session.coach_id)) {
    const conflict = db.prepare(
      "SELECT id FROM sessions WHERE coach_id = ? AND id <> ? AND status = 'scheduled' AND starts_at < ? AND ends_at > ? LIMIT 1"
    ).get(coachId, id, session.ends_at, session.starts_at) as Row | undefined;
    if (conflict) throw new HttpError(409, "coach_conflict", "新教练在此时段已有其他课次", { conflictSessionId: Number(conflict.id) });
    db.prepare("UPDATE sessions SET coach_id = ? WHERE id = ?").run(coachId, id);
  }
  return { status: 200, body: { ok: true, session: getSessionView(id) }, audits: [{ action: "session.reassign", objectType: "session", objectId: id, before: { coachId: Number(session.coach_id) }, after: { coachId }, outcome: "ok" }] };
}

export function createTemplate({ db, body, now }: ActionContext): ActionOutcome {
  const courseTypeId = asId(body.courseTypeId, "courseTypeId");
  const coachId = asId(body.coachId, "coachId");
  const beachId = asId(body.beachId, "beachId");
  ensureReferences(db, { courseTypeId, coachId, beachId });
  const weekday = asInt(body.weekday, "weekday", { min: 0, max: 6 });
  const startTime = asText(body.startTime, "startTime", { max: 5 });
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) throw new HttpError(400, "invalid_startTime", "startTime 必须是 HH:MM（UTC）");
  const durationMin = asInt(body.durationMin, "durationMin", { min: 15, max: 480 });
  const capacity = asInt(body.capacity, "capacity", { min: 1, max: 50 });
  const res = db.prepare(
    "INSERT INTO templates (course_type_id, coach_id, beach_id, weekday, start_time, duration_min, capacity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(courseTypeId, coachId, beachId, weekday, startTime, durationMin, capacity, now);
  const id = Number(res.lastInsertRowid);
  const view = listTemplates().find((t) => t.id === id);
  return { status: 201, body: { ok: true, template: view }, audits: [{ action: "template.create", objectType: "template", objectId: id, before: null, after: { courseTypeId, coachId, beachId, weekday, startTime, durationMin, capacity }, outcome: "ok" }] };
}

export function updateTemplate({ db, body, params, now }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const current = db.prepare("SELECT * FROM templates WHERE id = ?").get(id) as Row | undefined;
  if (!current) throw new HttpError(404, "not_found", "模板不存在");
  const next = {
    courseTypeId: body.courseTypeId !== undefined ? asId(body.courseTypeId, "courseTypeId") : Number(current.course_type_id),
    coachId: body.coachId !== undefined ? asId(body.coachId, "coachId") : Number(current.coach_id),
    beachId: body.beachId !== undefined ? asId(body.beachId, "beachId") : Number(current.beach_id),
    weekday: body.weekday !== undefined ? asInt(body.weekday, "weekday", { min: 0, max: 6 }) : Number(current.weekday),
    startTime: body.startTime !== undefined ? asText(body.startTime, "startTime", { max: 5 }) : String(current.start_time),
    durationMin: body.durationMin !== undefined ? asInt(body.durationMin, "durationMin", { min: 15, max: 480 }) : Number(current.duration_min),
    capacity: body.capacity !== undefined ? asInt(body.capacity, "capacity", { min: 1, max: 50 }) : Number(current.capacity),
  };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(next.startTime)) throw new HttpError(400, "invalid_startTime", "startTime 必须是 HH:MM（UTC）");
  ensureReferences(db, next);
  db.prepare("UPDATE templates SET course_type_id = ?, coach_id = ?, beach_id = ?, weekday = ?, start_time = ?, duration_min = ?, capacity = ? WHERE id = ?")
    .run(next.courseTypeId, next.coachId, next.beachId, next.weekday, next.startTime, next.durationMin, next.capacity, id);
  const view = listTemplates().find((t) => t.id === id);
  return {
    status: 200, body: { ok: true, template: view },
    audits: [{ action: "template.update", objectType: "template", objectId: id, before: { coachId: Number(current.coach_id), weekday: Number(current.weekday), startTime: current.start_time, capacity: Number(current.capacity), courseTypeId: Number(current.course_type_id), beachId: Number(current.beach_id), durationMin: Number(current.duration_min) }, after: next, outcome: "ok" }],
  };
}

function mondayMs(iso: string): number {
  const d = new Date(iso);
  const day = d.getUTCDay();
  const diff = (day + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff, 0, 0, 0, 0);
}

export function generateWeek({ db, body, now }: ActionContext): ActionOutcome {
  const ws = asTime(body.weekStart, "weekStart");
  const monday = mondayMs(ws.iso);
  const templates = db.prepare("SELECT * FROM templates ORDER BY weekday ASC, start_time ASC, id ASC").all() as Row[];
  const created: number[] = [];
  const skipped: { templateId: number; startsAt: string; reason: string }[] = [];
  for (const t of templates) {
    const [hh, mm] = String(t.start_time).split(":").map(Number);
    const weekGenerated = db.prepare("SELECT id FROM sessions WHERE template_id = ? AND starts_at >= ? AND starts_at < ? LIMIT 1")
      .get(t.id, new Date(monday).toISOString(), new Date(monday + 7 * DAY_MS).toISOString()) as Row | undefined;
    if (weekGenerated) {
      skipped.push({ templateId: Number(t.id), startsAt: new Date(monday + Number(t.weekday) * DAY_MS + hh * HOUR_MS + mm * MINUTE_MS).toISOString(), reason: "week_generated" });
      continue;
    }
    for (const d of [Number(t.weekday)]) {
      const startsMs = monday + d * DAY_MS + hh * HOUR_MS + mm * MINUTE_MS;
      const startsIso = new Date(startsMs).toISOString();
      const endsIso = new Date(startsMs + Number(t.duration_min) * MINUTE_MS).toISOString();
      const exists = db.prepare("SELECT id FROM sessions WHERE template_id = ? AND starts_at = ? LIMIT 1").get(t.id, startsIso) as Row | undefined;
      if (exists) { skipped.push({ templateId: Number(t.id), startsAt: startsIso, reason: "exists" }); continue; }
      const coachConflict = db.prepare("SELECT id FROM sessions WHERE coach_id = ? AND status = 'scheduled' AND starts_at < ? AND ends_at > ? LIMIT 1").get(t.coach_id, endsIso, startsIso) as Row | undefined;
      if (coachConflict) { skipped.push({ templateId: Number(t.id), startsAt: startsIso, reason: "coach_conflict" }); continue; }
      const beachConflict = db.prepare("SELECT id FROM sessions WHERE beach_id = ? AND status = 'scheduled' AND starts_at < ? AND ends_at > ? LIMIT 1").get(t.beach_id, endsIso, startsIso) as Row | undefined;
      if (beachConflict) { skipped.push({ templateId: Number(t.id), startsAt: startsIso, reason: "beach_conflict" }); continue; }
      const res = db.prepare(
        "INSERT INTO sessions (course_type_id, coach_id, beach_id, starts_at, ends_at, capacity, status, template_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?, ?)"
      ).run(t.course_type_id, t.coach_id, t.beach_id, startsIso, endsIso, t.capacity, t.id, now);
      created.push(Number(res.lastInsertRowid));
    }
  }
  return {
    status: 200,
    body: { ok: true, weekStart: new Date(monday).toISOString(), created, createdCount: created.length, skipped, skippedCount: skipped.length },
    audits: [{ action: "schedule.generate", objectType: "schedule", objectId: new Date(monday).toISOString(), before: null, after: { weekStart: new Date(monday).toISOString(), created, skipped }, outcome: "ok" }],
  };
}

// ---------------------------------------------------------------------------
// 报名、候补邀约、确认、拒约与取消
// ---------------------------------------------------------------------------

export function enroll({ actor, db, body, now, params }: ActionContext): ActionOutcome {
  const sessionId = asId(params.id, "id");
  const session = sessionRow(db, sessionId);
  if (body.studentId !== undefined && Number(body.studentId) !== actor.id) throw new HttpError(403, "forbidden", "学员只能为本人报名");
  assertSessionOpenForSignup(session, now);
  const level = (db.prepare("SELECT level FROM students WHERE user_id = ?").get(actor.id) as Row | undefined)?.level;
  if (level === undefined) throw new HttpError(403, "forbidden", "当前账号不是学员，不能报名");
  const courseLevel = courseLevelOf(db, session);
  if (Number(level) < courseLevel) throw new HttpError(400, "level_too_low", "学员等级低于课程要求", { studentLevel: Number(level), requiredLevel: courseLevel });
  const existing = db.prepare("SELECT id FROM enrollments WHERE session_id = ? AND student_user_id = ? AND status IN " + ACTIVE + " LIMIT 1").get(sessionId, actor.id) as Row | undefined;
  if (existing) throw new HttpError(409, "already_enrolled", "你已在该课次的有效报名或候补中");
  const seatFree = confirmedCount(db, sessionId) < Number(session.capacity);
  const status = seatFree ? "confirmed" : "waitlist";
  const res = db.prepare("INSERT INTO enrollments (session_id, student_user_id, status, source, created_at, updated_at) VALUES (?, ?, ?, 'direct', ?, ?)").run(sessionId, actor.id, status, now, now);
  const row = db.prepare("SELECT * FROM enrollments WHERE id = ?").get(Number(res.lastInsertRowid)) as Row;
  return {
    status: 201,
    body: { ok: true, enrollment: bodyEnrollment(row), sessionId },
    audits: [{ action: "enrollment.create", objectType: "enrollment", objectId: Number(row.id), before: null, after: { sessionId, studentUserId: actor.id, status }, outcome: "ok" }],
  };
}

export function inviteWaitlist({ db, now, params }: ActionContext): ActionOutcome {
  const sessionId = asId(params.id, "id");
  const session = sessionRow(db, sessionId);
  assertSessionOpenForSignup(session, now);
  const stale = expireStaleInvites(db, session, now);
  const issued = issueNextInvite(db, session, now);
  const audits: ActionAudit[] = [...stale.audits];
  if (issued) audits.push(...issued.audits);
  return {
    status: 200,
    body: { ok: true, invited: issued ? bodyEnrollment(issued.row) : null, expiredCount: stale.expired.length, session: getSessionView(sessionId) },
    audits,
  };
}

export function confirmEnrollment({ actor, db, now, params }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const row = enrollmentRow(db, id);
  const session = sessionRow(db, Number(row.session_id));
  const level = (db.prepare("SELECT level FROM students WHERE user_id = ?").get(actor.id) as Row | undefined)?.level;
  if (!level) throw new HttpError(403, "forbidden", "只有学员本人可以确认候补邀约");
  if (Number(row.student_user_id) !== actor.id) throw new HttpError(403, "forbidden", "只能确认本人的候补邀约");
  if (row.status !== "invited") throw new HttpError(409, "not_invited", "该报名当前不是待确认的邀约状态");
  if (session.status !== "scheduled") throw new HttpError(409, "session_closed", "课次已取消，邀约不能确认");
  if (Date.parse(now) >= Date.parse(row.invite_expires_at)) {
    db.prepare("UPDATE enrollments SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'invited'").run(now, id);
    const audits: ActionAudit[] = [
      { action: "invitation.expire", objectType: "enrollment", objectId: id, before: { status: "invited", inviteExpiresAt: row.invite_expires_at }, after: { status: "expired" }, outcome: "ok" },
    ];
    const issued = issueNextInvite(db, session, now);
    if (issued) audits.push(...issued.audits);
    audits.push({ action: "enrollment.confirm", objectType: "enrollment", objectId: id, before: { status: "invited" }, after: null, detail: "invite_expired", outcome: "denied" });
    return { status: 409, body: { ok: false, error: "invite_expired", message: "邀约已过期，已按候补顺序依次递补" }, audits };
  }
  if (confirmedCount(db, Number(session.id)) >= Number(session.capacity)) {
    throw new HttpError(409, "no_seat", "该课次名额已被其他学员先确认，请等待后续递补或改选");
  }
  db.prepare("UPDATE enrollments SET status = 'confirmed', updated_at = ? WHERE id = ? AND status = 'invited'").run(now, id);
  const updated = db.prepare("SELECT * FROM enrollments WHERE id = ?").get(id) as Row;
  return {
    status: 200,
    body: { ok: true, enrollment: bodyEnrollment(updated) },
    audits: [{ action: "enrollment.confirm", objectType: "enrollment", objectId: id, before: { status: "invited" }, after: { status: "confirmed", sessionId: Number(session.id), studentUserId: actor.id }, outcome: "ok" }],
  };
}

export function declineEnrollment({ actor, db, now, params }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const row = enrollmentRow(db, id);
  const isStaff = actor.role === "front_desk";
  if (!isStaff && Number(row.student_user_id) !== actor.id) throw new HttpError(403, "forbidden", "只能婉拒本人的候补邀约");
  if (row.status !== "invited" && row.status !== "waitlist") throw new HttpError(409, "not_declinable", "该报名当前不能婉拒");
  const session = sessionRow(db, Number(row.session_id));
  db.prepare("UPDATE enrollments SET status = 'declined', updated_at = ? WHERE id = ?").run(now, id);
  const audits: ActionAudit[] = [{ action: "enrollment.decline", objectType: "enrollment", objectId: id, before: { status: row.status }, after: { status: "declined" }, outcome: "ok" }];
  let nextInvited: Row | null = null;
  if (row.status === "invited" && session.status === "scheduled" && Date.parse(now) < Date.parse(session.starts_at) && confirmedCount(db, Number(session.id)) < Number(session.capacity)) {
    const issued = issueNextInvite(db, session, now);
    if (issued) { nextInvited = issued.row; audits.push(...issued.audits); }
  }
  const updated = db.prepare("SELECT * FROM enrollments WHERE id = ?").get(id) as Row;
  return { status: 200, body: { ok: true, enrollment: bodyEnrollment(updated), nextInvited: nextInvited ? bodyEnrollment(nextInvited) : null }, audits };
}

export function cancelEnrollment({ actor, db, now, params }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const row = enrollmentRow(db, id);
  const isStaff = actor.role === "front_desk";
  if (!isStaff && Number(row.student_user_id) !== actor.id) throw new HttpError(403, "forbidden", "只能取消本人的报名");
  if (!["confirmed", "waitlist", "invited", "reschedule_pending"].includes(String(row.status))) {
    throw new HttpError(409, "not_active", "该报名当前不是有效状态，无需取消");
  }
  db.prepare("UPDATE enrollments SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, id);
  const updated = db.prepare("SELECT * FROM enrollments WHERE id = ?").get(id) as Row;
  return {
    status: 200,
    body: { ok: true, enrollment: bodyEnrollment(updated) },
    audits: [{ action: "enrollment.cancel", objectType: "enrollment", objectId: id, before: { status: row.status, sessionId: Number(row.session_id), studentUserId: Number(row.student_user_id) }, after: { status: "cancelled" }, outcome: "ok" }],
  };
}

// ---------------------------------------------------------------------------
// 天气/浪况取消与自动改约
// ---------------------------------------------------------------------------

export function cancelSessionWeather({ actor, db, body, now, params }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const session = sessionRow(db, id);
  if (actor.role === "coach") {
    const coach = db.prepare("SELECT id FROM coaches WHERE user_id = ?").get(actor.id) as Row | undefined;
    if (!coach || Number(coach.id) !== Number(session.coach_id)) throw new HttpError(403, "forbidden", "教练只能取消本人执教的课次");
  }
  if (session.status !== "scheduled") throw new HttpError(409, "session_closed", "课次已取消");
  if (Date.parse(now) >= Date.parse(session.starts_at)) throw new HttpError(409, "session_started", "课次已开始，不能因天气或浪况取消");
  const basis = asText(body.basis, "basis", { min: 2, max: 500 });
  const observed = asTime(body.observedAt, "observedAt");
  if (observed.ms > Date.parse(now)) throw new HttpError(400, "observed_at_in_future", "观测时刻不能晚于当前时间");
  const audits: ActionAudit[] = [];
  db.prepare("UPDATE sessions SET status = 'cancelled', cancel_basis = ?, observed_at = ?, cancelled_at = ?, cancelled_by = ? WHERE id = ? AND status = 'scheduled'")
    .run(basis, observed.iso, now, actor.id, id);
  audits.push({ action: "session.cancel", objectType: "session", objectId: id, before: { status: "scheduled", coachId: Number(session.coach_id), startsAt: session.starts_at }, after: { status: "cancelled", basis, observedAt: observed.iso }, outcome: "ok" });

  // 待确认邀约随课次取消而失效；候补保持候补，不占座、不获新席。
  const stale = db.prepare("SELECT * FROM enrollments WHERE session_id = ? AND status = 'invited' ORDER BY id ASC").all(id) as Row[];
  for (const r of stale) {
    db.prepare("UPDATE enrollments SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'invited'").run(now, r.id);
    audits.push({ action: "invitation.expire", objectType: "enrollment", objectId: Number(r.id), before: { status: "invited" }, after: { status: "expired" }, detail: "session_cancelled", outcome: "ok" });
  }

  const level = courseLevelOf(db, session);
  const windowEnd = new Date(Date.parse(session.starts_at) + RESCHEDULE_WINDOW_DAYS * DAY_MS).toISOString();
  const confirmed = db.prepare("SELECT * FROM enrollments WHERE session_id = ? AND status = 'confirmed' ORDER BY id ASC").all(id) as Row[];
  const rescheduled: Record<string, unknown>[] = [];
  const pending: Record<string, unknown>[] = [];
  const reboundRentals: number[] = [];
  const candidateStmt = db.prepare(
    "SELECT s.* FROM sessions s JOIN course_types ct ON ct.id = s.course_type_id " +
    "WHERE s.status = 'scheduled' AND s.id <> ? AND ct.level = ? AND s.starts_at > ? AND s.starts_at >= ? AND s.starts_at <= ? " +
    "AND (SELECT COUNT(*) FROM enrollments e WHERE e.session_id = s.id AND e.status = 'confirmed') < s.capacity " +
    "AND NOT EXISTS (SELECT 1 FROM enrollments e2 WHERE e2.session_id = s.id AND e2.student_user_id = ? AND e2.status IN " + ACTIVE + ") " +
    "AND NOT EXISTS (SELECT 1 FROM sessions x WHERE x.coach_id = ? AND x.id <> s.id AND x.status = 'scheduled' AND x.starts_at < s.ends_at AND x.ends_at > s.starts_at) " +
    "ORDER BY s.starts_at ASC, s.id ASC LIMIT 1"
  );
  for (const old of confirmed) {
    const studentId = Number(old.student_user_id);
    const candidate = candidateStmt.get(id, level, now, session.starts_at, windowEnd, studentId, session.coach_id) as Row | undefined;
    if (candidate) {
      const res = db.prepare("INSERT INTO enrollments (session_id, student_user_id, status, source, created_at, updated_at) VALUES (?, ?, 'confirmed', 'reschedule', ?, ?)").run(candidate.id, studentId, now, now);
      const newId = Number(res.lastInsertRowid);
      db.prepare("UPDATE enrollments SET status = 'rescheduled', rescheduled_to_enrollment_id = ?, rescheduled_to_session_id = ?, updated_at = ? WHERE id = ?")
        .run(newId, Number(candidate.id), now, old.id);
      const rentals = db.prepare("SELECT id FROM rentals WHERE session_id = ? AND student_user_id = ? AND status = 'checked_out'").all(id, studentId) as Row[];
      for (const r of rentals) {
        db.prepare("UPDATE rentals SET session_id = ?, starts_at = ?, ends_at = ?, due_at = ?, fee_exempt = 1 WHERE id = ?")
          .run(candidate.id, candidate.starts_at, candidate.ends_at, candidate.ends_at, r.id);
        reboundRentals.push(Number(r.id));
        audits.push({ action: "rental.rebind", objectType: "rental", objectId: Number(r.id), before: { sessionId: id, dueAt: session.ends_at, feeExempt: false }, after: { sessionId: Number(candidate.id), dueAt: candidate.ends_at, feeExempt: true }, outcome: "ok" });
      }
      rescheduled.push({ enrollmentId: Number(old.id), studentUserId: studentId, newEnrollmentId: newId, newSessionId: Number(candidate.id) });
      audits.push({ action: "enrollment.reschedule", objectType: "enrollment", objectId: Number(old.id), before: { sessionId: id, status: "confirmed" }, after: { sessionId: Number(candidate.id), status: "rescheduled", newEnrollmentId: newId }, outcome: "ok" });
    } else {
      db.prepare("UPDATE enrollments SET status = 'reschedule_pending', updated_at = ? WHERE id = ?").run(now, old.id);
      const rentals = db.prepare("SELECT id FROM rentals WHERE session_id = ? AND student_user_id = ? AND status = 'checked_out'").all(id, studentId) as Row[];
      for (const r of rentals) {
        db.prepare("UPDATE rentals SET fee_exempt = 1 WHERE id = ?").run(r.id);
        audits.push({ action: "rental.fee_exempt", objectType: "rental", objectId: Number(r.id), before: { feeExempt: false }, after: { feeExempt: true }, detail: "session_cancelled_pending_reschedule", outcome: "ok" });
      }
      pending.push({ enrollmentId: Number(old.id), studentUserId: studentId });
      audits.push({ action: "enrollment.reschedule_pending", objectType: "enrollment", objectId: Number(old.id), before: { sessionId: id, status: "confirmed" }, after: { status: "reschedule_pending" }, outcome: "ok" });
    }
  }
  return {
    status: 200,
    body: { ok: true, session: getSessionView(id), rescheduled, pending, waitlistNotPromoted: true, reboundRentals },
    audits,
  };
}

// ---------------------------------------------------------------------------
// 装备发放、归还与押金结算
// ---------------------------------------------------------------------------

export function updateGearStatus({ db, body, params, now }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const gear = gearRow(db, id);
  const status = asText(body.status, "status", { max: 20 });
  if (!["available", "maintenance", "retired"].includes(status)) throw new HttpError(400, "invalid_status", "status 只能是 available、maintenance 或 retired");
  if (gear.status === "lost") throw new HttpError(409, "gear_lost", "遗失装备不能转回库存");
  if (gear.status === "retired") throw new HttpError(409, "gear_retired", "已报废装备不能再流转");
  if (status === gear.status) {
    return { status: 200, body: { ok: true, gear: listGear().find((g) => g.id === id) || null }, audits: [{ action: "gear.status", objectType: "gear", objectId: id, before: { status: gear.status }, after: { status }, outcome: "ok" }] };
  }
  const active = db.prepare("SELECT id FROM rentals WHERE gear_item_id = ? AND status = 'checked_out' LIMIT 1").get(id) as Row | undefined;
  if (active) throw new HttpError(409, "gear_in_use", "装备仍在租用中，不能变更状态", { rentalId: Number(active.id) });
  if (gear.status === "available" && status === "retired") {
    // 允许直接报废
  } else if (gear.status === "maintenance" && (status === "available" || status === "retired")) {
    // 修复或报废
  } else if (gear.status === "available" && status === "maintenance") {
    // 转待修
  } else {
    throw new HttpError(409, "invalid_transition", "不允许的状态流转");
  }
  db.prepare("UPDATE gear_items SET status = ? WHERE id = ?").run(status, id);
  return { status: 200, body: { ok: true, gear: listGear().find((g) => g.id === id) || null }, audits: [{ action: "gear.status", objectType: "gear", objectId: id, before: { status: gear.status }, after: { status }, outcome: "ok" }] };
}

export function checkoutRental({ db, body, now, requestId }: ActionContext): ActionOutcome {
  const sessionId = asId(body.sessionId, "sessionId");
  const studentUserId = asId(body.studentUserId, "studentUserId");
  const gearItemId = asId(body.gearItemId, "gearItemId");
  const conditionOut = body.conditionOut === undefined ? "intact" : asText(body.conditionOut, "conditionOut", { min: 1, max: 200 });
  const session = sessionRow(db, sessionId);
  if (session.status !== "scheduled") throw new HttpError(409, "session_closed", "已取消的课次不能发放装备");
  if (Date.parse(now) >= Date.parse(session.ends_at)) throw new HttpError(409, "session_ended", "课次已结束，不能发放装备");
  const enrollment = db.prepare("SELECT * FROM enrollments WHERE session_id = ? AND student_user_id = ? AND status = 'confirmed' ORDER BY id DESC LIMIT 1").get(sessionId, studentUserId) as Row | undefined;
  if (!enrollment) throw new HttpError(409, "not_enrolled", "只对已确认该课次的学员发放装备");
  const gear = gearRow(db, gearItemId);
  if (gear.status !== "available") throw new HttpError(409, "gear_unavailable", "装备当前不可发放（待修、报废或遗失）");
  const conflict = db.prepare(
    "SELECT id FROM rentals WHERE gear_item_id = ? AND status = 'checked_out' AND starts_at < ? AND ends_at > ? LIMIT 1"
  ).get(gearItemId, session.ends_at, session.starts_at) as Row | undefined;
  if (conflict) throw new HttpError(409, "gear_conflict", "该装备在课次占用区间已有其他租约", { conflictRentalId: Number(conflict.id) });
  const res = db.prepare(
    "INSERT INTO rentals (gear_item_id, session_id, student_user_id, enrollment_id, starts_at, ends_at, due_at, checked_out_at, condition_out, status, deposit_cents, deposit_status, fee_exempt, checkout_request_id, created_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'checked_out', ?, 'frozen', 0, ?, ?)"
  ).run(gearItemId, sessionId, studentUserId, Number(enrollment.id), session.starts_at, session.ends_at, session.ends_at, now, conditionOut, Number(gear.deposit_cents), requestId, now);
  const id = Number(res.lastInsertRowid);
  const rental = getRentalView(id);
  return {
    status: 201,
    body: { ok: true, rental },
    audits: [{ action: "rental.checkout", objectType: "rental", objectId: id, before: null, after: { gearItemId, gearCode: gear.code, sessionId, studentUserId, enrollmentId: Number(enrollment.id), depositCents: Number(gear.deposit_cents), conditionOut, dueAt: session.ends_at }, outcome: "ok" }],
  };
}

export function returnRental({ db, body, params, now, requestId }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const rental = db.prepare("SELECT * FROM rentals WHERE id = ?").get(id) as Row | undefined;
  if (!rental) throw new HttpError(404, "not_found", "租约不存在");
  if (rental.status !== "checked_out") throw new HttpError(409, "not_rented", "该租约已归还或未处于使用中状态");
  const conditionIn = asText(body.conditionIn, "conditionIn", { min: 1, max: 20 });
  if (!["intact", "damaged", "lost"].includes(conditionIn)) throw new HttpError(400, "invalid_conditionIn", "conditionIn 只能是 intact、damaged 或 lost");
  const deposit = Number(rental.deposit_cents);
  const feeExempt = Number(rental.fee_exempt) === 1;
  let fee = 0;
  if (!feeExempt) {
    const overdue = Date.parse(now) - Date.parse(rental.due_at) - OVERTIME_GRACE_MINUTES * MINUTE_MS;
    if (overdue > 0) {
      const hours = Math.ceil(overdue / HOUR_MS);
      fee = Math.min(deposit, hours * OVERTIME_HOURLY_FEE_CENTS);
    }
  }
  const damageCharge = conditionIn === "damaged" ? Math.floor((deposit * DAMAGE_CHARGE_PERCENT) / 100) : 0;
  const refund = conditionIn === "lost" ? 0 : Math.max(0, deposit - fee - damageCharge);
  const depositStatus = conditionIn === "lost" ? "compensation_pending" : "settled";
  db.prepare(
    "UPDATE rentals SET status = 'returned', returned_at = ?, condition_in = ?, deposit_status = ?, overtime_fee_cents = ?, damage_charge_cents = ?, refund_cents = ?, return_request_id = ? WHERE id = ? AND status = 'checked_out'"
  ).run(now, conditionIn, depositStatus, fee, damageCharge, refund, requestId, id);
  const gear = gearRow(db, Number(rental.gear_item_id));
  let nextGearStatus = gear.status;
  if (conditionIn === "damaged") nextGearStatus = "maintenance";
  else if (conditionIn === "lost") nextGearStatus = "lost";
  if (nextGearStatus !== gear.status) db.prepare("UPDATE gear_items SET status = ? WHERE id = ?").run(nextGearStatus, gear.id);
  const updated = getRentalView(id);
  return {
    status: 200,
    body: { ok: true, rental: updated, gear: listGear().find((g) => g.id === Number(gear.id)) || null },
    audits: [{ action: "rental.return", objectType: "rental", objectId: id, before: { status: "checked_out", depositStatus: "frozen" }, after: { status: "returned", conditionIn, returnedAt: now, depositStatus, overtimeFeeCents: fee, damageChargeCents: damageCharge, refundCents: refund, feeExempt }, detail: feeExempt ? "weather_fee_exempt" : undefined, outcome: "ok" }],
  };
}

// ---------------------------------------------------------------------------
// 角色变更
// ---------------------------------------------------------------------------

export function changeUserRole({ actor, db, body, params, now }: ActionContext): ActionOutcome {
  const id = asId(params.id, "id");
  const target = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as Row | undefined;
  if (!target) throw new HttpError(404, "not_found", "账号不存在");
  if (id === actor.id) throw new HttpError(409, "self_role_change", "不能变更自己的角色");
  const role = asText(body.role, "role", { max: 20 });
  if (!["manager", "front_desk", "gear_staff"].includes(role)) throw new HttpError(400, "invalid_role", "只能把运营账号设为 manager、front_desk 或 gear_staff");
  if (!["manager", "front_desk", "gear_staff"].includes(String(target.role))) throw new HttpError(409, "fixed_role", "教练与学员账号的角色固定，不能通过此接口变更");
  if (target.role !== role) db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
  return {
    status: 200,
    body: { ok: true, user: { id, username: target.username, displayName: target.display_name, role } },
    audits: [{ action: "user.role", objectType: "user", objectId: id, before: { role: target.role }, after: { role }, outcome: "ok" }],
  };
}
