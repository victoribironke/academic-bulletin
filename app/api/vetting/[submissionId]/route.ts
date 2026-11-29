import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { refuseIfArchived } from "@/lib/cycles/archive";
import { inVetting } from "@/lib/vetting/vetting";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ submissionId: string }>;
}

/**
 * PATCH /api/vetting/[submissionId] { officerId } - Task N1: DAP gives a
 * programme in vetting or revision to an officer (null: nobody). Logged.
 */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const { submissionId } = await params;
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const archived = await refuseIfArchived(submissionId);
    if (archived) return archived;
    const body = (await request.json().catch(() => ({}))) as { officerId?: unknown };
    const submission = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: { currentPhase: true, status: true, programme: { select: { name: true } } },
    });
    if (!submission) return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    if (!inVetting(submission.currentPhase, submission.status)) {
      return NextResponse.json({ error: `${submission.programme.name} isn't in vetting or revision.` }, { status: 409 });
    }
    const officerId = typeof body.officerId === "string" && body.officerId ? body.officerId : null;
    const officer = officerId
      ? await prisma.user.findFirst({ where: { id: officerId, isActive: true, role: { in: ["ADMIN", "SUPER_ADMIN"] } }, select: { firstName: true, lastName: true } })
      : null;
    if (officerId && !officer) return NextResponse.json({ error: "Choose someone in Academic Planning." }, { status: 400 });
    await prisma.submission.update({ where: { id: submissionId }, data: { vettingOfficerId: officerId, vettingAssignedAt: officerId ? new Date() : null } });
    await recordActivity({
      actorId: auth.user.id,
      action: "VETTING_ASSIGNED",
      entityType: "SUBMISSION",
      entityId: submissionId,
      description: officer
        ? `Gave ${submission.programme.name} to ${officer.firstName} ${officer.lastName} to vet.`
        : `Took ${submission.programme.name} out of every officer's vetting queue.`,
      metadata: { officerId },
    });
    return NextResponse.json({ officerId });
  } catch (error) {
    console.error("Failed to assign the vetting officer:", error);
    return NextResponse.json({ error: couldNot("assign the officer") }, { status: 500 });
  }
}
