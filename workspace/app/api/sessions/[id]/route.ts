import { NextResponse } from "next/server";
import { getSessionView, listEnrollments, listRentals } from "@/lib/queries";
import { toErrorResponse, fail } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const sid = Number(id);
    if (!Number.isInteger(sid) || sid <= 0) return fail(400, "invalid_id", "无效的课次编号");
    const session = getSessionView(sid);
    if (!session) return fail(404, "not_found", "课次不存在");
    return NextResponse.json({ ok: true, session, enrollments: listEnrollments(sid), rentals: listRentals({ sessionId: sid }) });
  } catch (e) { return toErrorResponse(e); }
}
