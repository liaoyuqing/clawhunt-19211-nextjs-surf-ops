import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const SCHEMA_VERSION = "19211.1";

const DDL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('manager','front_desk','coach','gear_staff','student'))
);
CREATE TABLE IF NOT EXISTS students (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 3)
);
CREATE TABLE IF NOT EXISTS coaches (
  id INTEGER PRIMARY KEY,
  user_id INTEGER UNIQUE NOT NULL REFERENCES users(id),
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS beaches (
  id INTEGER PRIMARY KEY,
  name TEXT UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS course_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  level INTEGER NOT NULL,
  duration_min INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_type_id INTEGER NOT NULL,
  coach_id INTEGER NOT NULL,
  beach_id INTEGER NOT NULL,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  capacity INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_type_id INTEGER NOT NULL,
  coach_id INTEGER NOT NULL,
  beach_id INTEGER NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled')),
  cancel_basis TEXT,
  observed_at TEXT,
  cancelled_at TEXT,
  cancelled_by INTEGER,
  template_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_time ON sessions (coach_id, starts_at, ends_at);
CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  student_user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('confirmed','waitlist','invited','cancelled','declined','expired','rescheduled','reschedule_pending')),
  source TEXT NOT NULL DEFAULT 'direct',
  invited_at TEXT,
  invite_expires_at TEXT,
  rescheduled_to_enrollment_id INTEGER,
  rescheduled_to_session_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollment_active
  ON enrollments (session_id, student_user_id)
  WHERE status IN ('confirmed','waitlist','invited','reschedule_pending');
CREATE INDEX IF NOT EXISTS idx_enrollments_session ON enrollments (session_id, status, id);
CREATE TABLE IF NOT EXISTS gear_items (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('board','wetsuit')),
  size TEXT NOT NULL,
  deposit_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('available','maintenance','retired','lost'))
);
CREATE TABLE IF NOT EXISTS rentals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  gear_item_id INTEGER NOT NULL REFERENCES gear_items(id),
  session_id INTEGER NOT NULL REFERENCES sessions(id),
  student_user_id INTEGER NOT NULL REFERENCES users(id),
  enrollment_id INTEGER NOT NULL REFERENCES enrollments(id),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  due_at TEXT NOT NULL,
  checked_out_at TEXT NOT NULL,
  returned_at TEXT,
  condition_out TEXT NOT NULL,
  condition_in TEXT,
  status TEXT NOT NULL CHECK (status IN ('checked_out','returned')),
  deposit_cents INTEGER NOT NULL,
  deposit_status TEXT NOT NULL CHECK (deposit_status IN ('frozen','settled','compensation_pending')),
  overtime_fee_cents INTEGER NOT NULL DEFAULT 0,
  damage_charge_cents INTEGER NOT NULL DEFAULT 0,
  refund_cents INTEGER NOT NULL DEFAULT 0,
  fee_exempt INTEGER NOT NULL DEFAULT 0,
  checkout_request_id TEXT,
  return_request_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rentals_gear ON rentals (gear_item_id, status, starts_at);
CREATE TABLE IF NOT EXISTS idempotency (
  actor_user_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  request_id TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (actor_user_id, action, request_id)
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  actor_role TEXT,
  action TEXT NOT NULL,
  object_type TEXT,
  object_id TEXT,
  before_json TEXT,
  after_json TEXT,
  request_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok','denied')),
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log (action, created_at);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
`;

function dbPath(): string {
  const p = process.env.HAIYAN_DB_PATH || path.join(process.cwd(), "data", "haiyan.db");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  return p;
}

type DbHolder = { db?: DatabaseSync; path?: string };
const g = globalThis as unknown as { __haiyanDbHolder?: DbHolder };
const holder: DbHolder = (g.__haiyanDbHolder ||= {});

export function getDb(): DatabaseSync {
  const p = dbPath();
  if (holder.db && holder.path === p) return holder.db;
  if (holder.db) {
    try { holder.db.close(); } catch { /* closed */ }
  }
  const db = new DatabaseSync(p);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(DDL);
  holder.db = db;
  holder.path = p;
  const seeded = db.prepare("SELECT value FROM meta WHERE key = 'seeded'").get() as { value?: string } | undefined;
  if (!seeded) seedDatabase(db, new Date().toISOString());
  return db;
}

export function closeDb(): void {
  if (holder.db) {
    try { holder.db.close(); } catch { /* closed */ }
  }
  holder.db = undefined;
  holder.path = undefined;
}

export function resetDatabase(nowIso: string, options: { blank?: boolean } = {}): void {
  const db = getDb();
  db.exec("DROP TRIGGER IF EXISTS audit_no_update; DROP TRIGGER IF EXISTS audit_no_delete;");
  const tables = ["audit_log", "idempotency", "rentals", "gear_items", "enrollments", "sessions", "templates", "course_types", "beaches", "coaches", "students", "users", "meta"];
  for (const t of tables) db.exec(`DELETE FROM ${t};`);
  db.exec("DELETE FROM sqlite_sequence;");
  db.exec("CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;");
  db.exec("CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;");
  db.prepare("INSERT INTO meta (key, value) VALUES ('clock_now', ?)").run(new Date(nowIso).toISOString());
  seedDatabase(db, nowIso, options.blank === true);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addMinutes(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60000).toISOString();
}

function mondayOf(iso: string): string {
  const d = new Date(iso);
  const day = d.getUTCDay();
  const diff = (day + 6) % 7;
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff, 0, 0, 0, 0));
  return m.toISOString();
}

export const SEED_COUNTS = { coaches: 4, courseTypes: 6, students: 24, boards: 12, wetsuits: 10, sessions: 54 };

function seedDatabase(db: DatabaseSync, nowIso: string, blank = false): void {
  const now = new Date(nowIso).toISOString();
  const rnd = mulberry32(19211);
  const tx = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
  tx.run("seed_epoch", now);
  tx.run("schema_version", SCHEMA_VERSION);
  const insUser = db.prepare("INSERT INTO users (id, username, display_name, role) VALUES (?, ?, ?, ?)");
  insUser.run(1, "manager", "店长·林岚", "manager");
  insUser.run(2, "frontdesk", "前台·周宁", "front_desk");
  insUser.run(3, "gear", "装备员·陈屿", "gear_staff");
  const coachNames = ["教练·沈川", "教练·顾晴", "教练·贺远", "教练·江禾"];
  for (let i = 0; i < 4; i++) {
    insUser.run(10 + i, "coach" + (i + 1), coachNames[i], "coach");
  }
  const familyNames = ["安", "白", "岑", "程", "杜", "方", "谷", "韩", "简", "蓝", "陆", "梅", "米", "南", "欧", "潘", "齐", "邵", "唐", "汪", "闻", "夏", "叶", "钟"];
  const givenNames = ["一舟", "小满", "知白", "清和", "望舒", "若溪", "星野", "听澜"];
  const insStudent = db.prepare("INSERT INTO students (user_id, level) VALUES (?, ?)");
  for (let i = 0; i < 24; i++) {
    const id = 101 + i;
    insUser.run(id, "student" + String(i + 1).padStart(2, "0"), `${familyNames[i]}·${givenNames[i % 8]}`, "student");
    insStudent.run(id, [1, 1, 2, 2, 3, 3][i % 6]);
  }
  const insCoach = db.prepare("INSERT INTO coaches (id, user_id, name) VALUES (?, ?, ?)");
  for (let i = 0; i < 4; i++) insCoach.run(i + 1, 10 + i, coachNames[i]);
  const insBeach = db.prepare("INSERT INTO beaches (id, name) VALUES (?, ?)");
  insBeach.run(1, "月牙湾");
  insBeach.run(2, "灯塔滩");
  const courseRows: [number, string, number, number][] = [
    [1, "入门冲浪体验", 1, 120],
    [2, "基础划水与起乘", 1, 120],
    [3, "进阶转向", 2, 120],
    [4, "浪况阅读", 2, 90],
    [5, "短板技术", 3, 120],
    [6, "自由冲浪带练", 3, 120],
  ];
  const insCourse = db.prepare("INSERT INTO course_types (id, name, level, duration_min) VALUES (?, ?, ?, ?)");
  for (const row of courseRows) insCourse.run(row[0], row[1], row[2], row[3]);
  const insGear = db.prepare("INSERT INTO gear_items (id, code, kind, size, deposit_cents, status) VALUES (?, ?, ?, ?, ?, ?)");
  const boardSizes = ["7'2", "7'6", "8'0", "8'4", "9'0", "9'2"];
  for (let i = 0; i < 12; i++) {
    const status = i === 11 ? "maintenance" : "available";
    insGear.run(1 + i, `BRD-${String(i + 1).padStart(3, "0")}`, "board", boardSizes[i % 6], 2000, status);
  }
  const wetSizes = ["S", "M", "L", "XL"];
  for (let i = 0; i < 10; i++) {
    const status = i === 9 ? "retired" : "available";
    insGear.run(101 + i, `WET-${String(i + 1).padStart(3, "0")}`, "wetsuit", wetSizes[i % 4], 800, status);
  }

  if (blank) {
    db.prepare(
      "INSERT INTO audit_log (actor_user_id, actor_role, action, object_type, object_id, before_json, after_json, request_id, outcome, detail, created_at) VALUES (1, 'manager', 'seed.init', 'database', '19211', NULL, ?, 'seed', 'ok', 'synthetic blank seed (users, courses, gear only)', ?)"
    ).run(JSON.stringify({ seedEpoch: now, sessions: 0, rentals: 0, blank: true }), now);
    tx.run("seeded", now);
    tx.run("seed_rentals", "0");
    return;
  }

  const anchor = mondayOf(now);
  const dayPattern = [
    [0, 0, 0, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5],
    [0, 0, 0, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5],
    [0, 0, 0, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5],
    [0, 0, 0, 1, 1, 2, 2, 2, 3, 3, 4, 4],
  ];
  const slotTimes: Record<number, string[]> = {
    0: ["06:00", "08:00", "10:00"],
    1: ["06:00", "08:00"],
    2: ["06:00", "08:00", "10:00"],
    3: ["06:00", "08:00"],
    4: ["06:00", "08:00", "10:00"],
    5: ["06:00"],
  };
  const insSession = db.prepare(
    "INSERT INTO sessions (id, course_type_id, coach_id, beach_id, starts_at, ends_at, capacity, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)"
  );
  let sid = 0;
  for (let w = 0; w < 4; w++) {
    const monday = addMinutes(anchor, w * 7 * 24 * 60);
    const dayOcc: Record<number, number> = {};
    for (const day of dayPattern[w]) {
      const slot = dayOcc[day] ?? 0;
      dayOcc[day] = slot + 1;
      const datePart = monday.slice(0, 10);
      const startsAt = `${datePart}T${slotTimes[day][slot]}:00.000Z`;
      const ct = courseRows[(w * 3 + day * 2 + slot) % 6];
      const endsAt = addMinutes(startsAt, ct[3]);
      const coachId = ((w * 7 + day * 3 + slot) % 4) + 1;
      const beachId = (day + slot) % 2 === 0 ? 1 : 2;
      const capacity = [4, 4, 5, 5, 6, 3][(sid + w) % 6];
      sid += 1;
      insSession.run(sid, ct[0], coachId, beachId, startsAt, endsAt, capacity, addMinutes(startsAt, -6 * 24 * 60));
    }
  }

  const insEnroll = db.prepare(
    "INSERT INTO enrollments (session_id, student_user_id, status, source, created_at, updated_at) VALUES (?, ?, ?, 'seed', ?, ?)"
  );
  const sessionRows = db.prepare("SELECT id, course_type_id, starts_at, ends_at, capacity FROM sessions ORDER BY id").all() as {
    id: number; course_type_id: number; starts_at: string; ends_at: string; capacity: number;
  }[];
  const courseLevel = new Map(courseRows.map((r) => [r[0], r[2]]));
  const studentLevels = new Map<number, number>();
  for (let i = 0; i < 24; i++) studentLevels.set(101 + i, [1, 1, 2, 2, 3, 3][i % 6]);
  const usedBySession: Record<number, Set<number>> = {};
  const candidatesFor = (level: number) => {
    const out: number[] = [];
    for (let id = 101; id <= 124; id++) if ((studentLevels.get(id) ?? 0) >= level) out.push(id);
    return out;
  };
  let rentalsSeeded = 0;
  const insRental = db.prepare(
    "INSERT INTO rentals (gear_item_id, session_id, student_user_id, enrollment_id, starts_at, ends_at, due_at, checked_out_at, returned_at, condition_out, condition_in, status, deposit_cents, deposit_status, overtime_fee_cents, damage_charge_cents, refund_cents, fee_exempt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'intact', 'intact', 'returned', ?, 'settled', 0, 0, ?, 0, ?)"
  );
  for (const s of sessionRows) {
    const level = courseLevel.get(s.course_type_id) ?? 1;
    const pool = candidatesFor(level);
    const past = Date.parse(s.ends_at) <= Date.parse(now);
    let k = 0;
    if (past) k = Math.floor(rnd() * 3) + 1;
    else if (Date.parse(s.starts_at) <= Date.parse(now) + 3 * 24 * 3600 * 1000) k = rnd() < 0.5 ? 1 : 0;
    if (k > s.capacity) k = s.capacity;
    const used = (usedBySession[s.id] ||= new Set<number>());
    let confirmedIds: { enrollmentId: number; studentId: number }[] = [];
    for (let j = 0; j < k && pool.length > 0; j++) {
      const idx = Math.floor(rnd() * pool.length);
      const studentId = pool.splice(idx, 1)[0];
      if (used.has(studentId)) continue;
      used.add(studentId);
      const created = addMinutes(s.starts_at, -48 * 60);
      const res = insEnroll.run(s.id, studentId, "confirmed", created, created);
      confirmedIds.push({ enrollmentId: Number(res.lastInsertRowid), studentId });
    }
    if (past && k > 0 && rnd() < 0.6) {
      // 一条历史取消记录，保留学员档案的可回溯性
      const cancelStudent = pool.find((id) => !used.has(id));
      if (cancelStudent) {
        used.add(cancelStudent);
        insEnroll.run(s.id, cancelStudent, "cancelled", addMinutes(s.starts_at, -72 * 60), addMinutes(s.starts_at, -60 * 60));
      }
    }
    if (past && confirmedIds.length > 0 && s.id % 3 === 0 && rentalsSeeded < 30) {
      const first = confirmedIds[0];
      const gearId = 1 + (rentalsSeeded % 10);
      const board = db.prepare("SELECT deposit_cents FROM gear_items WHERE id = ?").get(gearId) as { deposit_cents: number };
      insRental.run(gearId, s.id, first.studentId, first.enrollmentId, s.starts_at, s.ends_at, s.ends_at, s.starts_at, addMinutes(s.ends_at, 8), board.deposit_cents, board.deposit_cents, s.starts_at);
      rentalsSeeded += 1;
    }
  }
  db.prepare(
    "INSERT INTO audit_log (actor_user_id, actor_role, action, object_type, object_id, before_json, after_json, request_id, outcome, detail, created_at) VALUES (1, 'manager', 'seed.init', 'database', '19211', NULL, ?, 'seed', 'ok', 'synthetic seed data', ?)"
  ).run(JSON.stringify({ seedEpoch: now, sessions: SEED_COUNTS.sessions, rentals: rentalsSeeded }), now);
  tx.run("seeded", now);
  tx.run("seed_rentals", String(rentalsSeeded));
}
