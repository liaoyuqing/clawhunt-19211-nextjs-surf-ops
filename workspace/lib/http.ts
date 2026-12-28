import { NextResponse } from "next/server";
import { HttpError, errorBody } from "./types";

export function ok<T extends Record<string, unknown>>(data: T, status = 200): NextResponse {
  return NextResponse.json({ ok: true, ...data }, { status });
}

export function fail(status: number, code: string, message: string, details?: unknown): NextResponse {
  return NextResponse.json(errorBody(code, message, details), { status });
}

export function notImplemented(feature: string): NextResponse {
  return fail(501, "not_implemented", `${feature} 尚未实现`);
}

export function toErrorResponse(err: unknown): NextResponse {
  if (err instanceof HttpError) return fail(err.status, err.code, err.message, err.details);
  const message = err instanceof Error ? err.message : "unknown error";
  return fail(500, "internal_error", message);
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
    throw new Error("body must be an object");
  } catch (e) {
    throw new HttpError(400, "invalid_json", "请求体必须是 JSON 对象");
  }
}
