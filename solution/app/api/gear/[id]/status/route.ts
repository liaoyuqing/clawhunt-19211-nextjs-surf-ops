import { NextResponse, type NextRequest } from "next/server";
import { mutate } from "@/lib/action";
import { updateGearStatus } from "@/lib/domain";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest, ctx: { params: Promise<Record<string, string>> }) {
  const params = await ctx.params;
  return mutate({ req, action: "gear.status", objectType: "gear", roles: ["gear_staff", "manager"], params, handler: updateGearStatus });
}
