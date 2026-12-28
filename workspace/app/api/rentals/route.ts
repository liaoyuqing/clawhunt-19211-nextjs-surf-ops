import { NextResponse } from "next/server";
import { requireActor } from "@/lib/auth";
import { listRentals } from "@/lib/queries";
import { notImplemented, toErrorResponse } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    requireActor(req as any);
    const u = new URL(req.url);
    const num = (k: string) => { const v = u.searchParams.get(k); return v && Number.isFinite(Number(v)) ? Number(v) : undefined; };
    return NextResponse.json({ ok: true, rentals: listRentals({
      sessionId: num("sessionId"), studentUserId: num("studentUserId"), gearItemId: num("gearItemId"), status: u.searchParams.get("status") ?? undefined,
    }) });
  } catch (e) { return toErrorResponse(e); }
}
export async function POST() { return notImplemented("装备领用发放"); }
