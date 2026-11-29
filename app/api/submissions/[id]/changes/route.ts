import { NextResponse } from "next/server";
import { canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { changesSinceReturn } from "@/lib/submissions/changes";
import { NO_ACCESS, couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/submissions/[id]/changes - Task N3: what changed since the
 * programme was last sent back, item by item, then anything else. Null when
 * it was never sent back.
 */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(undefined, { limitedRoles: ["COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    return NextResponse.json({ changes: await changesSinceReturn(id) });
  } catch (error) {
    console.error("Failed to work out the changes:", error);
    return NextResponse.json({ error: couldNot("work out what changed") }, { status: 500 });
  }
}
