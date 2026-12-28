import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isTestMode } from "@/lib/clock";
import { readJson, toErrorResponse } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  if (!isTestMode()) return NextResponse.json({ ok: false, error: "not_found", message: "测试时钟仅在测试模式开启" }, { status: 404 });
  try {
    const body = await readJson(req);
    const raw = typeof body.now === "string" ? body.now : "";
    const ms = Date.parse(raw);
    if (!raw || !Number.isFinite(ms)) return NextResponse.json({ ok: false, error: "invalid_now", message: "now 必须是 ISO 时间" }, { status: 400 });
    const iso = new Date(ms).toISOString();
    getDb().prepare("INSERT INTO meta (key, value) VALUES ('clock_now', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(iso);
    return NextResponse.json({ ok: true, now: iso });
  } catch (e) {
    return toErrorResponse(e);
  }
}
