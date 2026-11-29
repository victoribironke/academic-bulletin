import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { canViewSubmission, canWriteSubmission, requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { refuseIfArchived } from "@/lib/cycles/archive";
import { loadPhaseOwners } from "@/lib/submissions/phase-owners";
import { getWorkflowAccess } from "@/lib/submissions/workflow";
import { NO_ACCESS, couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string; itemId: string }>;
}

/**
 * POST /api/submissions/[id]/revision-items/[itemId] { action, note? }
 * Task N2: a revision item is open, fixed or verified.
 * - "fixed": the department marks it fixed (whoever may edit the draft now).
 * - "verify": the reviewer confirms the fix (whoever may approve it now).
 * - "reopen": the reviewer reopens it with a note saying what is still wrong.
 */
export async function POST(request: Request, { params }: RouteParams) {
  try {
    const { id, itemId } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    const archived = await refuseIfArchived(id);
    if (archived) return archived;
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; note?: unknown };
    const item = await prisma.comment.findFirst({
      where: { id: itemId, submissionId: id, type: "REVISION" },
      select: { id: true, status: true, verifiedAt: true, field: true, section: true },
    });
    if (!item) return NextResponse.json({ error: "That revision item wasn't found." }, { status: 404 });
    const submission = await prisma.submission.findUniqueOrThrow({ where: { id }, select: { currentPhase: true, status: true } });

    if (body.action === "fixed") {
      if (!(await canWriteSubmission(auth.user, id))) {
        return NextResponse.json({ error: "Only the department, while it is making the changes, marks an item fixed." }, { status: 403 });
      }
      await prisma.comment.update({ where: { id: itemId }, data: { status: "RESOLVED", resolvedAt: new Date(), verifiedAt: null, verifiedById: null } });
      await recordActivity({
        actorId: auth.user.id,
        action: "REVISION_ITEM_FIXED",
        entityType: "SUBMISSION",
        entityId: id,
        description: `Marked the revision item on ${item.field ?? "the programme"} fixed.`,
        metadata: { itemId },
      });
      return NextResponse.json({ state: "FIXED" });
    }

    if (body.action === "verify" || body.action === "reopen") {
      const access = getWorkflowAccess({
        role: auth.user.role,
        userId: auth.user.id,
        currentPhase: submission.currentPhase,
        currentStatus: submission.status,
        owners: await loadPhaseOwners(),
      });
      if (submission.status !== "IN_REVIEW" || !access.actions.includes("APPROVE")) {
        return NextResponse.json({ error: "Only the reviewer, once the programme is resubmitted, verifies or reopens an item." }, { status: 403 });
      }
      if (body.action === "verify") {
        if (item.status !== "RESOLVED") return NextResponse.json({ error: "The department hasn't marked this item fixed." }, { status: 409 });
        await prisma.comment.update({ where: { id: itemId }, data: { verifiedAt: new Date(), verifiedById: auth.user.id } });
        await recordActivity({
          actorId: auth.user.id,
          action: "REVISION_ITEM_VERIFIED",
          entityType: "SUBMISSION",
          entityId: id,
          description: `Verified the fix to ${item.field ?? "the programme"}.`,
          metadata: { itemId },
        });
        return NextResponse.json({ state: "VERIFIED" });
      }
      const note = typeof body.note === "string" ? body.note.trim() : "";
      if (note.length < 5 || note.length > 1000) return NextResponse.json({ error: "Say what is still wrong (5 to 1,000 characters)." }, { status: 400 });
      await prisma.comment.update({
        where: { id: itemId },
        data: { status: "OPEN", resolvedAt: null, verifiedAt: null, verifiedById: null, reviewNote: note },
      });
      await recordActivity({
        actorId: auth.user.id,
        action: "REVISION_ITEM_REOPENED",
        entityType: "SUBMISSION",
        entityId: id,
        description: `Reopened the revision item on ${item.field ?? "the programme"}: ${note}`,
        metadata: { itemId },
      });
      return NextResponse.json({ state: "OPEN" });
    }
    return NextResponse.json({ error: "Mark it fixed, verify it, or reopen it." }, { status: 400 });
  } catch (error) {
    console.error("Failed to update a revision item:", error);
    return NextResponse.json({ error: couldNot("update the item") }, { status: 500 });
  }
}
