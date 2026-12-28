import { NextResponse, type NextRequest } from "next/server";
import { mutate } from "@/lib/action";
import { setSessionCapacity } from "@/lib/domain";
export const dynamic = "force-dynamic";
export async function PATCH(req: NextRequest, ctx: { params: Promise<Record<string, string>> }) {
  const params = await ctx.params;
  return mutate({ req, action: "session.capacity", objectType: "session", roles: ["manager"], params, handler: setSessionCapacity });
}
