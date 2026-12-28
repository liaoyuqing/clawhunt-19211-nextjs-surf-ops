import { NextResponse } from "next/server";
import { findActorByUsername } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/constants";
import { readJson, toErrorResponse } from "@/lib/http";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    const body = await readJson(req);
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const actor = username ? findActorByUsername(username) : null;
    if (!actor) return NextResponse.json({ ok: false, error: "invalid_credentials", message: "合成账号不存在" }, { status: 401 });
    const res = NextResponse.json({ ok: true, user: actor });
    res.cookies.set(SESSION_COOKIE, String(actor.id), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 7 });
    return res;
  } catch (e) {
    return toErrorResponse(e);
  }
}
