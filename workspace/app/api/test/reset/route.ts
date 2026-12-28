import { NextResponse } from "next/server";
import { resetDatabase } from "@/lib/db";
import { isTestMode, nowIso } from "@/lib/clock";
import { toErrorResponse } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  if (!isTestMode()) return NextResponse.json({ ok: false, error: "not_found", message: "测试重置仅在测试模式开启" }, { status: 404 });
  try {
    let raw = nowIso();
    let blank = false;
    try {
      const body = await req.json();
      if (body && typeof body.now === "string" && Number.isFinite(Date.parse(body.now))) raw = body.now;
      if (body && body.blank === true) blank = true;
    } catch { /* empty body is allowed */ }
    const iso = new Date(raw).toISOString();
    resetDatabase(iso, { blank });
    return NextResponse.json({ ok: true, seeded: true, blank, now: iso });
  } catch (e) {
    return toErrorResponse(e);
  }
}
