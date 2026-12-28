import { NextResponse, type NextRequest } from "next/server";
import { mutate } from "@/lib/action";
import { updateTemplate } from "@/lib/domain";
export const dynamic = "force-dynamic";
export async function PATCH(req: NextRequest, ctx: { params: Promise<Record<string, string>> }) {
  const params = await ctx.params;
  return mutate({ req, action: "template.update", objectType: "template", roles: ["manager"], params, handler: updateTemplate });
}
