import { NextResponse, type NextRequest } from "next/server";
import { mutate } from "@/lib/action";
import { generateWeek } from "@/lib/domain";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest, ctx: { params: Promise<Record<string, string>> }) {
  const params = await ctx.params;
  return mutate({ req, action: "schedule.generate", objectType: "schedule", roles: ["manager"], params, handler: generateWeek });
}
