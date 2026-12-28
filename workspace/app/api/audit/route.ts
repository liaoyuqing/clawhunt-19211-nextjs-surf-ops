import { NextResponse } from "next/server";
import { requireActor, requireRole } from "@/lib/auth";
import { listAudit, countAudit } from "@/lib/queries";
import { toErrorResponse } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    const actor = requireActor(req as any);
    requireRole(actor, "manager");
    const u = new URL(req.url);
    const limitRaw = u.searchParams.get("limit");
    const limit = limitRaw && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : 100;
    const entries = listAudit({
      action: u.searchParams.get("action") ?? undefined,
      outcome: u.searchParams.get("outcome") ?? undefined,
      objectType: u.searchParams.get("objectType") ?? undefined,
      limit,
    });
    return NextResponse.json({ ok: true, entries, total: countAudit() });
  } catch (e) { return toErrorResponse(e); }
}
