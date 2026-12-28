import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { getDb } from "./db";
import { HttpError, type Actor } from "./types";
import { SESSION_COOKIE, type Role } from "./constants";

export function findActorByUsername(username: string): Actor | null {
  const row = getDb()
    .prepare("SELECT id, username, display_name AS displayName, role FROM users WHERE username = ?")
    .get(username) as Actor | undefined;
  return row ?? null;
}

export function findActorById(id: number): Actor | null {
  const row = getDb()
    .prepare("SELECT id, username, display_name AS displayName, role FROM users WHERE id = ?")
    .get(id) as Actor | undefined;
  return row ?? null;
}

export function actorFromRequest(req: NextRequest): Actor | null {
  const raw = req.cookies.get(SESSION_COOKIE)?.value;
  if (!raw) return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return null;
  return findActorById(id);
}

export async function currentActor(): Promise<Actor | null> {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE)?.value;
  if (!raw) return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return null;
  return findActorById(id);
}

export function requireActor(req: NextRequest): Actor {
  const actor = actorFromRequest(req);
  if (!actor) throw new HttpError(401, "unauthenticated", "请先登录合成账号");
  return actor;
}

export function requireRole(actor: Actor, ...roles: Role[]): void {
  if (!roles.includes(actor.role)) {
    throw new HttpError(403, "forbidden", "当前角色无权执行该操作");
  }
}
