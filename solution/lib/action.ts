import { NextResponse, type NextRequest } from "next/server";
import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./db";
import { nowIso } from "./clock";
import { actorFromRequest, requireRole } from "./auth";
import { fail, readJson } from "./http";
import { HttpError, type Actor } from "./types";
import type { Role } from "./constants";

export type ActionAudit = {
  action?: string;
  objectType?: string;
  objectId?: string | number | null;
  before?: unknown;
  after?: unknown;
  detail?: string;
  outcome?: "ok" | "denied";
};

export type ActionOutcome = {
  status: number;
  body: Record<string, unknown>;
  audits?: ActionAudit[];
};

export type ActionContext = {
  actor: Actor;
  body: Record<string, unknown>;
  requestId: string | null;
  db: DatabaseSync;
  now: string;
  params: Record<string, string>;
};

export type MutationOptions = {
  req: NextRequest;
  action: string;
  objectType: string;
  roles?: Role[];
  params?: Record<string, string>;
  objectIdFallback?: string | number | null;
  handler: (ctx: ActionContext) => ActionOutcome;
};

type AuditRowInput = {
  actor: Actor | null;
  action: string;
  objectType: string;
  objectId: string | number | null;
  before: unknown;
  after: unknown;
  requestId: string | null;
  outcome: "ok" | "denied";
  detail: string | null;
  now: string;
};

export function insertAuditRow(db: DatabaseSync, row: AuditRowInput): void {
  db.prepare(
    "INSERT INTO audit_log (actor_user_id, actor_role, action, object_type, object_id, before_json, after_json, request_id, outcome, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    row.actor ? row.actor.id : null,
    row.actor ? row.actor.role : null,
    row.action,
    row.objectType,
    row.objectId === null || row.objectId === undefined ? null : String(row.objectId),
    row.before === undefined || row.before === null ? null : JSON.stringify(row.before),
    row.after === undefined || row.after === null ? null : JSON.stringify(row.after),
    row.requestId,
    row.outcome,
    row.detail,
    row.now
  );
}

/**
 * 统一写操作管线：服务端鉴权 → 解析请求号 → 事务 → 幂等重放 → 业务处理 → 审计 → 提交。
 * 任何 HttpError 回滚并写一条拒绝审计；业务返回的非 2xx 结果不进入幂等缓存。
 */
export async function mutate(opts: MutationOptions): Promise<NextResponse> {
  const db = getDb();
  let actor: Actor | null = null;
  let requestId: string | null = null;
  const now = nowIso();
  const objectId: string | number | null = opts.params?.id ? Number(opts.params.id) || opts.params.id : opts.objectIdFallback ?? null;
  try {
    actor = actorFromRequest(opts.req);
    if (!actor) throw new HttpError(401, "unauthenticated", "请先登录合成账号");
    const body = await readJson(opts.req);
    if (body.requestId !== undefined && body.requestId !== null) {
      if (typeof body.requestId !== "string" || !body.requestId.trim() || body.requestId.length > 200) {
        throw new HttpError(400, "invalid_request_id", "requestId 必须是非空字符串（不超过 200 字符）");
      }
      requestId = body.requestId.trim();
    }
    if (opts.roles && !opts.roles.includes(actor.role)) {
      requireRole(actor, ...opts.roles);
    }
    db.exec("BEGIN IMMEDIATE");
    if (requestId) {
      const cached = db.prepare("SELECT status_code, response_body FROM idempotency WHERE actor_user_id = ? AND action = ? AND request_id = ?")
        .get(actor.id, opts.action, requestId) as { status_code: number; response_body: string } | undefined;
      if (cached) {
        db.exec("COMMIT");
        return NextResponse.json(JSON.parse(cached.response_body), { status: cached.status_code });
      }
    }
    let outcome: ActionOutcome;
    try {
      outcome = opts.handler({ actor, body, requestId, db, now, params: opts.params ?? {} });
    } catch (inner) {
      db.exec("ROLLBACK");
      throw inner;
    }
    const audits = outcome.audits ?? [];
    if (audits.length === 0) {
      audits.push({ objectId: objectId });
    }
    for (const a of audits) {
      insertAuditRow(db, {
        actor,
        action: a.action ?? opts.action,
        objectType: a.objectType ?? opts.objectType,
        objectId: a.objectId !== undefined ? a.objectId : objectId,
        before: a.before ?? null,
        after: a.after ?? null,
        requestId,
        outcome: a.outcome ?? (outcome.status >= 400 ? "denied" : "ok"),
        detail: a.detail ?? null,
        now,
      });
    }
    if (requestId && outcome.status >= 200 && outcome.status < 300) {
      db.prepare("INSERT INTO idempotency (actor_user_id, action, request_id, status_code, response_body, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(actor.id, opts.action, requestId, outcome.status, JSON.stringify(outcome.body), now);
    }
    db.exec("COMMIT");
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch { /* 事务可能尚未开始或已回滚 */ }
    const err = e instanceof HttpError ? e : new HttpError(500, "internal_error", e instanceof Error ? e.message : "发生未知错误");
    try {
      insertAuditRow(db, {
        actor,
        action: opts.action,
        objectType: opts.objectType,
        objectId,
        before: null,
        after: null,
        requestId,
        outcome: "denied",
        detail: err.code,
        now,
      });
    } catch { /* 审计写入失败不覆盖原始错误 */ }
    return fail(err.status, err.code, err.message, err.details);
  }
}
