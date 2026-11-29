import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { canViewSubmission, requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { refuseIfArchived } from "@/lib/cycles/archive";
import { CHECKLIST_ITEMS, NOTES_MAX, VettingError, checklistDone, inVetting, loadChecklist, readChecklist } from "@/lib/vetting/vetting";
import { NO_ACCESS, couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ submissionId: string }>;
}

/**
 * Task N1: the vetting checklist of a programme.
 * GET: the checklist, the officer and the items, for anyone who can see it.
 * PUT { checklist, notes }: Academic Planning saves it while the programme
 * is in vetting or revision.
 */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { submissionId } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, submissionId))) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    const [saved, submission] = await Promise.all([
      loadChecklist(submissionId),
      prisma.submission.findUnique({
        where: { id: submissionId },
        select: { currentPhase: true, status: true, vettingOfficer: { select: { id: true, firstName: true, lastName: true } } },
      }),
    ]);
    if (!submission) return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    return NextResponse.json({
      ...saved,
      items: CHECKLIST_ITEMS,
      progress: checklistDone(saved.checklist),
      officer: submission.vettingOfficer ? { id: submission.vettingOfficer.id, name: `${submission.vettingOfficer.firstName} ${submission.vettingOfficer.lastName}`.trim() } : null,
      canEdit: (auth.user.role === "ADMIN" || auth.user.role === "SUPER_ADMIN") && inVetting(submission.currentPhase, submission.status),
    });
  } catch (error) {
    console.error("Failed to load the vetting checklist:", error);
    return NextResponse.json({ error: couldNot("load the checklist") }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: RouteParams) {
  try {
    const { submissionId } = await params;
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const archived = await refuseIfArchived(submissionId);
    if (archived) return archived;
    const submission = await prisma.submission.findUnique({ where: { id: submissionId }, select: { currentPhase: true, status: true } });
    if (!submission) return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    if (!inVetting(submission.currentPhase, submission.status)) {
      return NextResponse.json({ error: "The checklist is filled in while the programme is in vetting or revision." }, { status: 409 });
    }
    const body = (await request.json().catch(() => ({}))) as { checklist?: unknown; notes?: unknown };
    const checklist = readChecklist(body.checklist);
    const notes = typeof body.notes === "string" ? body.notes.trim() : "";
    if (notes.length > NOTES_MAX) return NextResponse.json({ error: `Keep the notes under ${NOTES_MAX} characters.` }, { status: 400 });
    await prisma.vettingReview.upsert({
      where: { submissionId },
      create: { submissionId, checklist: checklist as unknown as Prisma.InputJsonValue, notes: notes || null, updatedById: auth.user.id },
      update: { checklist: checklist as unknown as Prisma.InputJsonValue, notes: notes || null, updatedById: auth.user.id },
    });
    const progress = checklistDone(checklist);
    await recordActivity({
      actorId: auth.user.id,
      action: "VETTING_CHECKLIST_SAVED",
      entityType: "SUBMISSION",
      entityId: submissionId,
      description: `Saved the vetting checklist (${progress.done} of ${progress.total} done).`,
      coalesceWithinMinutes: 30,
    });
    return NextResponse.json({ checklist, notes, progress });
  } catch (error) {
    if (error instanceof VettingError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Failed to save the vetting checklist:", error);
    return NextResponse.json({ error: couldNot("save the checklist") }, { status: 500 });
  }
}
