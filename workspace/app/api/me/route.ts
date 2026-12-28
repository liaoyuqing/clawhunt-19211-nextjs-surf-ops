import { NextResponse } from "next/server";
import { actorFromRequest } from "@/lib/auth";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const actor = actorFromRequest(req as any);
  if (!actor) return NextResponse.json({ ok: false, error: "unauthenticated", message: "请先登录合成账号" }, { status: 401 });
  return NextResponse.json({ ok: true, user: actor });
}
