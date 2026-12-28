import { NextResponse, type NextRequest } from "next/server";
import { mutate } from "@/lib/action";
import { cancelEnrollment } from "@/lib/domain";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest, ctx: { params: Promise<Record<string, string>> }) {
  const params = await ctx.params;
  return mutate({ req, action: "enrollment.cancel", objectType: "enrollment", roles: ["student", "front_desk"], params, handler: cancelEnrollment });
}
