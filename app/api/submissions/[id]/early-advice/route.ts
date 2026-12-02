import { NextResponse } from "next/server";
import { canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { earlyAdvice } from "@/lib/vetting/observations";
import { NO_ACCESS, couldNot } from "@/lib/messages";

type RouteParams = { params: Promise<{ id: string }> };

/** GET - the early advice Academic Planning shared with the department (decision 6, December 2, 2026). */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(undefined, { limitedRoles: ["COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    return NextResponse.json({ advice: await earlyAdvice(id) });
  } catch (error) {
    console.error("Failed to load the early advice:", error);
    return NextResponse.json({ error: couldNot("load DAP's early advice") }, { status: 500 });
  }
}
