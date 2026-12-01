import { NextResponse } from "next/server";
import { canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { refuseIfArchived } from "@/lib/cycles/archive";
import { SignOffError, signOff, signOffView } from "@/lib/submissions/sign-off";
import { NO_ACCESS, couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/submissions/[id]/sign-off - Release R5: the programme's final
 * sign-off (Phase 5): when it opens and is due, the Head's and the Dean's,
 * and whether this person may sign now.
 */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    return NextResponse.json(await signOffView(auth.user, id));
  } catch (error) {
    console.error("Failed to read the sign-off:", error);
    return NextResponse.json({ error: couldNot("read the final sign-off") }, { status: 500 });
  }
}

/**
 * POST /api/submissions/[id]/sign-off { confirm: true, note? } - the
 * programme's Head of Department or its school's Dean signs off the final
 * text as it is now.
 */
export async function POST(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    const archived = await refuseIfArchived(id);
    if (archived) return archived;
    const body = (await request.json().catch(() => ({}))) as { confirm?: unknown; note?: unknown };
    if (body.confirm !== true) {
      return NextResponse.json({ error: "Confirm that you have read the final text.", code: "CONFIRMATION_REQUIRED" }, { status: 400 });
    }
    const view = await signOff(auth.user, id, typeof body.note === "string" ? body.note : null);
    return NextResponse.json(view);
  } catch (error) {
    if (error instanceof SignOffError) return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
    console.error("Failed to sign off:", error);
    return NextResponse.json({ error: couldNot("record the sign-off") }, { status: 500 });
  }
}
