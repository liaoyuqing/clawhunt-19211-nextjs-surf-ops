import { NextResponse } from "next/server";
import { nowIso } from "@/lib/clock";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json({ ok: true, app: "haiyan-surf-19211", time: nowIso() });
}
