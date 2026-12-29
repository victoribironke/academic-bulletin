/**
 * Stage 3 (December 2, 2026): the Super Administrator reopens a Consolidated
 * programme for a late need, with revision items, a written reason and a due
 * date, until Senate's decision is recorded. The department may change only
 * the flagged sections; the resubmission goes to DAP to verify, and the
 * programme is consolidated again (lib/submissions/revision-items.ts).
 */
import { after, NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { RevisionError, reopenForLateNeed } from "@/lib/submissions/revision-items";
import { sendMoveEmailsNow } from "@/lib/email/notifications";
import { couldNot } from "@/lib/messages";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as { revisionItems?: unknown; reason?: unknown; dueDate?: unknown; remarks?: unknown };
    try {
      const reopened = await reopenForLateNeed(auth.user, id, {
        items: body.revisionItems,
        reason: body.reason,
        dueDate: body.dueDate,
        remarks: body.remarks,
      });
      after(() => sendMoveEmailsNow([reopened.transitionId]));
      return NextResponse.json({ reopened });
    } catch (error) {
      if (error instanceof RevisionError) {
        return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
      }
      throw error;
    }
  } catch (error) {
    console.error("Failed to reopen the programme:", error);
    return NextResponse.json({ error: couldNot("reopen the programme") }, { status: 500 });
  }
}
