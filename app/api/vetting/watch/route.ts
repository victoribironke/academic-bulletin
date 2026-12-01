import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { draftingWatch } from "@/lib/vetting/observations";
import { couldNot } from "@/lib/messages";

/**
 * GET /api/vetting/watch?scope=mine|all - the drafting watch: programmes
 * still with the department or the Dean, with progress, desk status, last
 * work and DAP's observations (Academic Planning only).
 */
export async function GET(request: Request) {
  try {
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const scope = new URL(request.url).searchParams.get("scope") === "all" ? "all" : "mine";
    return NextResponse.json({ rows: await draftingWatch(auth.user, scope) });
  } catch (error) {
    console.error("Failed to load the drafting watch:", error);
    return NextResponse.json({ error: couldNot("load the drafting watch") }, { status: 500 });
  }
}
