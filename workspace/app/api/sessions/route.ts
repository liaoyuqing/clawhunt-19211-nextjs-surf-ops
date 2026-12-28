import { NextResponse } from "next/server";
import { listSessions } from "@/lib/queries";
import { notImplemented, toErrorResponse } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const num = (k: string) => { const v = u.searchParams.get(k); return v && Number.isFinite(Number(v)) ? Number(v) : undefined; };
    const sessions = listSessions({
      level: num("level"), coachId: num("coachId"), beachId: num("beachId"),
      weekStart: u.searchParams.get("weekStart") ?? undefined,
      status: u.searchParams.get("status") ?? undefined,
      from: u.searchParams.get("from") ?? undefined, to: u.searchParams.get("to") ?? undefined,
    });
    return NextResponse.json({ ok: true, sessions });
  } catch (e) { return toErrorResponse(e); }
}
export async function POST() { return notImplemented("课程排期创建"); }
