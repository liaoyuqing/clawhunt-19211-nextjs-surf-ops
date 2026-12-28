import { NextResponse, type NextRequest } from "next/server";
import { mutate } from "@/lib/action";
import { enroll } from "@/lib/domain";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest, ctx: { params: Promise<Record<string, string>> }) {
  const params = await ctx.params;
  return mutate({ req, action: "enrollment.create", objectType: "enrollment", roles: ["student"], params, handler: enroll });
}
