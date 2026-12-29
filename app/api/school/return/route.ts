import { after, NextResponse } from "next/server";
import { canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { RevisionError, returnWithRevisionItems } from "@/lib/submissions/revision-items";
import { sendMoveEmailsNow } from "@/lib/email/notifications";
import { couldNot } from "@/lib/messages";

const MAX_AT_ONCE = 20;

/**
 * POST /api/school/return - Task L1: the Dean returns several programmes at
 * once, each with its own revision items (D7). Body:
 * { returns: [{ submissionId, items: [{ section, field, note }], remarks? }], override? }.
 * Each programme goes back on its own under the same rules as one return;
 * the answer lists what happened to each.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["DEAN", "ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { returns?: unknown; override?: unknown };
    if (!Array.isArray(body.returns) || body.returns.length === 0) {
      return NextResponse.json({ error: "Choose the programmes to return." }, { status: 400 });
    }
    if (body.returns.length > MAX_AT_ONCE) {
      return NextResponse.json({ error: `Return at most ${MAX_AT_ONCE} programmes at once.` }, { status: 400 });
    }
    const results: { submissionId: string; ok: boolean; programme?: string; items?: number; dueDate?: string; error?: string }[] = [];
    const moved: string[] = [];
    for (const raw of body.returns) {
      const entry = (raw ?? {}) as { submissionId?: unknown; items?: unknown; remarks?: unknown };
      const submissionId = typeof entry.submissionId === "string" ? entry.submissionId : "";
      if (!submissionId || !(await canViewSubmission(auth.user, submissionId))) {
        results.push({ submissionId, ok: false, error: "That programme isn't in your school." });
        continue;
      }
      try {
        const done = await returnWithRevisionItems(auth.user, submissionId, { items: entry.items, remarks: entry.remarks, override: body.override });
        moved.push(done.transitionId);
        results.push({ submissionId, ok: true, programme: done.programme, items: done.items, dueDate: done.dueDate });
      } catch (error) {
        if (!(error instanceof RevisionError)) throw error;
        results.push({ submissionId, ok: false, error: error.message });
      }
    }
    // One email to each Head, however many of their programmes went back.
    if (moved.length > 0) after(() => sendMoveEmailsNow(moved));
    const returned = results.filter((result) => result.ok).length;
    return NextResponse.json({ returned, failed: results.length - returned, results }, { status: returned ? 200 : 409 });
  } catch (error) {
    console.error("Failed to return programmes:", error);
    return NextResponse.json({ error: couldNot("return the programmes") }, { status: 500 });
  }
}
