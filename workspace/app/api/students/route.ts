import { NextResponse } from "next/server";
import { listStudents } from "@/lib/queries";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json({ ok: true, students: listStudents() });
}
