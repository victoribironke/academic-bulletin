import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { vettingOfficers, vettingQueue } from "@/lib/vetting/queue";
import { couldNot } from "@/lib/messages";

/**
 * GET /api/vetting?scope=mine|all - Task N1: the vetting queues. "mine" is
 * the programmes given to the signed-in officer; "all" is everything in
 * vetting or revision. With the officers DAP can hand a programme to.
 */
export async function GET(request: Request) {
  try {
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const mine = new URL(request.url).searchParams.get("scope") === "mine";
    const [rows, officers] = await Promise.all([vettingQueue(mine ? { officerId: auth.user.id } : {}), vettingOfficers()]);
    return NextResponse.json({ rows, officers, me: auth.user.id });
  } catch (error) {
    console.error("Failed to load the vetting queue:", error);
    return NextResponse.json({ error: couldNot("load the vetting queue") }, { status: 500 });
  }
}
