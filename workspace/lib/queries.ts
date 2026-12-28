import { getDb } from "./db";
import type { GearStatus } from "./constants";

export type SessionView = {
  id: number;
  courseTypeId: number;
  courseTypeName: string;
  courseLevel: number;
  coachId: number;
  coachName: string;
  beachId: number;
  beachName: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  confirmedCount: number;
  waitlistCount: number;
  status: "scheduled" | "cancelled";
  cancelBasis: string | null;
  observedAt: string | null;
  cancelledAt: string | null;
  templateId: number | null;
  createdAt: string;
};

const SESSION_SELECT = `
SELECT s.id, s.course_type_id AS courseTypeId, ct.name AS courseTypeName, ct.level AS courseLevel,
       s.coach_id AS coachId, c.name AS coachName, s.beach_id AS beachId, b.name AS beachName,
       s.starts_at AS startsAt, s.ends_at AS endsAt, s.capacity AS capacity, s.status AS status,
       s.cancel_basis AS cancelBasis, s.observed_at AS observedAt, s.cancelled_at AS cancelledAt,
       s.template_id AS templateId, s.created_at AS createdAt,
       (SELECT COUNT(*) FROM enrollments e WHERE e.session_id = s.id AND e.status = 'confirmed') AS confirmedCount,
       (SELECT COUNT(*) FROM enrollments e WHERE e.session_id = s.id AND e.status = 'waitlist') AS waitlistCount
FROM sessions s
JOIN course_types ct ON ct.id = s.course_type_id
JOIN coaches c ON c.id = s.coach_id
JOIN beaches b ON b.id = s.beach_id
`;

export type SessionFilters = {
  level?: number;
  coachId?: number;
  beachId?: number;
  weekStart?: string;
  status?: string;
  from?: string;
  to?: string;
};

export function listSessions(filters: SessionFilters = {}): SessionView[] {
  const db = getDb();
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (filters.level) { where.push("ct.level = ?"); args.push(filters.level); }
  if (filters.coachId) { where.push("s.coach_id = ?"); args.push(filters.coachId); }
  if (filters.beachId) { where.push("s.beach_id = ?"); args.push(filters.beachId); }
  if (filters.status) { where.push("s.status = ?"); args.push(filters.status); }
  if (filters.from) { where.push("s.starts_at >= ?"); args.push(filters.from); }
  if (filters.to) { where.push("s.starts_at < ?"); args.push(filters.to); }
  if (filters.weekStart) {
    const start = Date.parse(filters.weekStart);
    if (Number.isFinite(start)) {
      where.push("s.starts_at >= ? AND s.starts_at < ?");
      args.push(new Date(start).toISOString(), new Date(start + 7 * 24 * 3600 * 1000).toISOString());
    }
  }
  const sql = SESSION_SELECT + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY s.starts_at ASC, s.id ASC";
  return db.prepare(sql).all(...args) as SessionView[];
}

export function getSessionView(id: number): SessionView | null {
  const row = getDb().prepare(SESSION_SELECT + " WHERE s.id = ?").get(id) as SessionView | undefined;
  return row ?? null;
}

export type EnrollmentView = {
  id: number;
  sessionId: number;
  studentUserId: number;
  studentName: string;
  studentLevel: number;
  status: string;
  source: string;
  invitedAt: string | null;
  inviteExpiresAt: string | null;
  rescheduledToSessionId: number | null;
  rescheduledToEnrollmentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export function listEnrollments(sessionId: number): EnrollmentView[] {
  return getDb().prepare(
    `SELECT e.id, e.session_id AS sessionId, e.student_user_id AS studentUserId, u.display_name AS studentName,
            st.level AS studentLevel, e.status, e.source, e.invited_at AS invitedAt, e.invite_expires_at AS inviteExpiresAt,
            e.rescheduled_to_session_id AS rescheduledToSessionId, e.rescheduled_to_enrollment_id AS rescheduledToEnrollmentId,
            e.created_at AS createdAt, e.updated_at AS updatedAt
     FROM enrollments e JOIN users u ON u.id = e.student_user_id JOIN students st ON st.user_id = e.student_user_id
     WHERE e.session_id = ? ORDER BY e.id ASC`
  ).all(sessionId) as EnrollmentView[];
}

export type RentalView = {
  id: number;
  gearItemId: number;
  gearCode: string;
  gearKind: string;
  gearSize: string;
  sessionId: number;
  studentUserId: number;
  studentName: string;
  enrollmentId: number;
  startsAt: string;
  endsAt: string;
  dueAt: string;
  checkedOutAt: string;
  returnedAt: string | null;
  conditionOut: string;
  conditionIn: string | null;
  status: "checked_out" | "returned";
  depositCents: number;
  depositStatus: "frozen" | "settled" | "compensation_pending";
  overtimeFeeCents: number;
  damageChargeCents: number;
  refundCents: number;
  feeExempt: boolean;
};

export const RENTAL_SELECT = `
SELECT r.id, r.gear_item_id AS gearItemId, g.code AS gearCode, g.kind AS gearKind, g.size AS gearSize,
       r.session_id AS sessionId, r.student_user_id AS studentUserId, u.display_name AS studentName,
       r.enrollment_id AS enrollmentId, r.starts_at AS startsAt, r.ends_at AS endsAt, r.due_at AS dueAt,
       r.checked_out_at AS checkedOutAt, r.returned_at AS returnedAt, r.condition_out AS conditionOut,
       r.condition_in AS conditionIn, r.status AS status, r.deposit_cents AS depositCents,
       r.deposit_status AS depositStatus, r.overtime_fee_cents AS overtimeFeeCents,
       r.damage_charge_cents AS damageChargeCents, r.refund_cents AS refundCents, r.fee_exempt AS feeExempt
FROM rentals r JOIN gear_items g ON g.id = r.gear_item_id JOIN users u ON u.id = r.student_user_id
`;

export type RentalFilters = { sessionId?: number; studentUserId?: number; status?: string; gearItemId?: number };

export function listRentals(filters: RentalFilters = {}): RentalView[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (filters.sessionId) { where.push("r.session_id = ?"); args.push(filters.sessionId); }
  if (filters.studentUserId) { where.push("r.student_user_id = ?"); args.push(filters.studentUserId); }
  if (filters.status) { where.push("r.status = ?"); args.push(filters.status); }
  if (filters.gearItemId) { where.push("r.gear_item_id = ?"); args.push(filters.gearItemId); }
  const rows = getDb().prepare(RENTAL_SELECT + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY r.id ASC").all(...args) as (Omit<RentalView, "feeExempt"> & { feeExempt: number })[];
  return rows.map((r) => ({ ...r, feeExempt: r.feeExempt === 1 }));
}

export function getRentalView(id: number): RentalView | null {
  const r = getDb().prepare(RENTAL_SELECT + " WHERE r.id = ?").get(id) as (Omit<RentalView, "feeExempt"> & { feeExempt: number }) | undefined;
  return r ? { ...r, feeExempt: r.feeExempt === 1 } : null;
}

export type GearView = {
  id: number;
  code: string;
  kind: "board" | "wetsuit";
  size: string;
  depositCents: number;
  status: GearStatus;
  activeRentals: number;
};

export function listGear(filters: { status?: string; kind?: string } = {}): GearView[] {
  const where: string[] = [];
  const args: string[] = [];
  if (filters.status) { where.push("g.status = ?"); args.push(filters.status); }
  if (filters.kind) { where.push("g.kind = ?"); args.push(filters.kind); }
  const rows = getDb().prepare(
    `SELECT g.id, g.code, g.kind, g.size, g.deposit_cents AS depositCents, g.status,
            (SELECT COUNT(*) FROM rentals r WHERE r.gear_item_id = g.id AND r.status = 'checked_out') AS activeRentals
     FROM gear_items g` + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY g.id ASC"
  ).all(...args) as GearView[];
  return rows;
}

export function listStudents(): { userId: number; username: string; displayName: string; level: number; confirmedCount: number; activeRentals: number }[] {
  return getDb().prepare(
    `SELECT s.user_id AS userId, u.username, u.display_name AS displayName, s.level,
            (SELECT COUNT(*) FROM enrollments e WHERE e.student_user_id = s.user_id AND e.status = 'confirmed') AS confirmedCount,
            (SELECT COUNT(*) FROM rentals r WHERE r.student_user_id = s.user_id AND r.status = 'checked_out') AS activeRentals
     FROM students s JOIN users u ON u.id = s.user_id ORDER BY s.user_id ASC`
  ).all() as { userId: number; username: string; displayName: string; level: number; confirmedCount: number; activeRentals: number }[];
}

export function getStudent(userId: number): {
  userId: number; username: string; displayName: string; level: number;
  enrollments: (EnrollmentView & { sessionStartsAt: string; sessionEndsAt: string; courseTypeName: string; sessionStatus: string })[];
  rentals: RentalView[];
} | null {
  const stu = getDb().prepare(
    "SELECT s.user_id AS userId, u.username, u.display_name AS displayName, s.level FROM students s JOIN users u ON u.id = s.user_id WHERE s.user_id = ?"
  ).get(userId) as { userId: number; username: string; displayName: string; level: number } | undefined;
  if (!stu) return null;
  const enrollments = getDb().prepare(
    `SELECT e.id, e.session_id AS sessionId, e.student_user_id AS studentUserId, u.display_name AS studentName,
            st.level AS studentLevel, e.status, e.source, e.invited_at AS invitedAt, e.invite_expires_at AS inviteExpiresAt,
            e.rescheduled_to_session_id AS rescheduledToSessionId, e.rescheduled_to_enrollment_id AS rescheduledToEnrollmentId,
            e.created_at AS createdAt, e.updated_at AS updatedAt,
            se.starts_at AS sessionStartsAt, se.ends_at AS sessionEndsAt, ct.name AS courseTypeName, se.status AS sessionStatus
     FROM enrollments e JOIN users u ON u.id = e.student_user_id JOIN students st ON st.user_id = e.student_user_id
     JOIN sessions se ON se.id = e.session_id JOIN course_types ct ON ct.id = se.course_type_id
     WHERE e.student_user_id = ? ORDER BY se.starts_at ASC, e.id ASC`
  ).all(userId) as (EnrollmentView & { sessionStartsAt: string; sessionEndsAt: string; courseTypeName: string; sessionStatus: string })[];
  const rentals = listRentals({ studentUserId: userId });
  return { ...stu, enrollments, rentals };
}

export type AuditEntry = {
  id: number;
  actorUserId: number | null;
  actorRole: string | null;
  actorName: string | null;
  action: string;
  objectType: string | null;
  objectId: string | null;
  before: unknown;
  after: unknown;
  requestId: string | null;
  outcome: "ok" | "denied";
  detail: string | null;
  createdAt: string;
};

function parseMaybe(v: string | null): unknown {
  if (v === null || v === undefined) return null;
  try { return JSON.parse(v); } catch { return v; }
}

export function listAudit(filters: { action?: string; outcome?: string; objectType?: string; limit?: number } = {}): AuditEntry[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (filters.action) { where.push("a.action = ?"); args.push(filters.action); }
  if (filters.outcome) { where.push("a.outcome = ?"); args.push(filters.outcome); }
  if (filters.objectType) { where.push("a.object_type = ?"); args.push(filters.objectType); }
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 500);
  args.push(limit);
  const rows = getDb().prepare(
    `SELECT a.id, a.actor_user_id AS actorUserId, a.actor_role AS actorRole, u.display_name AS actorName,
            a.action, a.object_type AS objectType, a.object_id AS objectId, a.before_json AS beforeJson,
            a.after_json AS afterJson, a.request_id AS requestId, a.outcome, a.detail, a.created_at AS createdAt
     FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id` +
      (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY a.id DESC LIMIT ?"
  ).all(...args) as { id: number; actorUserId: number | null; actorRole: string | null; actorName: string | null; action: string; objectType: string | null; objectId: string | null; beforeJson: string | null; afterJson: string | null; requestId: string | null; outcome: "ok" | "denied"; detail: string | null; createdAt: string }[];
  return rows.map((r) => ({
    id: r.id, actorUserId: r.actorUserId, actorRole: r.actorRole, actorName: r.actorName, action: r.action,
    objectType: r.objectType, objectId: r.objectId, before: parseMaybe(r.beforeJson), after: parseMaybe(r.afterJson),
    requestId: r.requestId, outcome: r.outcome, detail: r.detail, createdAt: r.createdAt,
  }));
}

export function countAudit(): number {
  return (getDb().prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;
}

export function listCoaches() {
  return getDb().prepare("SELECT c.id, c.name, c.user_id AS userId, u.username FROM coaches c JOIN users u ON u.id = c.user_id ORDER BY c.id").all() as { id: number; name: string; userId: number; username: string }[];
}

export function listBeaches() {
  return getDb().prepare("SELECT id, name FROM beaches ORDER BY id").all() as { id: number; name: string }[];
}

export function listCourseTypes() {
  return getDb().prepare("SELECT id, name, level, duration_min AS durationMin FROM course_types ORDER BY id").all() as { id: number; name: string; level: number; durationMin: number }[];
}

export function listTemplates() {
  return getDb().prepare(
    `SELECT t.id, t.course_type_id AS courseTypeId, ct.name AS courseTypeName, t.coach_id AS coachId, c.name AS coachName,
            t.beach_id AS beachId, b.name AS beachName, t.weekday, t.start_time AS startTime, t.duration_min AS durationMin, t.capacity
     FROM templates t JOIN course_types ct ON ct.id = t.course_type_id JOIN coaches c ON c.id = t.coach_id JOIN beaches b ON b.id = t.beach_id
     ORDER BY t.weekday, t.start_time, t.id`
  ).all() as { id: number; courseTypeId: number; courseTypeName: string; coachId: number; coachName: string; beachId: number; beachName: string; weekday: number; startTime: string; durationMin: number; capacity: number }[];
}
