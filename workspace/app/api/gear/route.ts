import { NextResponse } from "next/server";
import { listGear } from "@/lib/queries";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const u = new URL(req.url);
  return NextResponse.json({ ok: true, gear: listGear({ status: u.searchParams.get("status") ?? undefined, kind: u.searchParams.get("kind") ?? undefined }) });
}
