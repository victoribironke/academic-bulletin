import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { refuseIfArchived } from "@/lib/cycles/archive";
import { LATE_RETURN_REASON_LENGTH, LATE_RETURN_WINDOW_DAYS } from "@/lib/submissions/revision-items";
import { couldNot } from "@/lib/messages";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * Task D7: after DCP2 a Dean can return a programme only while Academic
 * Planning allows it. POST { allow: true, reason } allows one return within
 * 7 days; POST { allow: false } withdraws it. Logged either way.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    // Site restructure, Stage 2 (December 2, 2026): the Super Administrator's alone.
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const archived = await refuseIfArchived(id);
    if (archived) return archived;
    const body = (await request.json().catch(() => ({}))) as { allow?: unknown; reason?: unknown };
    const submission = await prisma.submission.findUnique({
      where: { id },
      select: { currentPhase: true, status: true, programme: { select: { name: true } } },
    });
    if (!submission) return NextResponse.json({ error: "Submission not found" }, { status: 404 });

    if (body.allow === false) {
      await prisma.submission.update({
        where: { id },
        data: { lateReturnAllowedAt: null, lateReturnAllowedById: null, lateReturnReason: null },
      });
      await recordActivity({
        actorId: auth.user.id,
        action: "LATE_RETURN_WITHDRAWN",
        entityType: "SUBMISSION",
        entityId: id,
        description: `Withdrew the Dean's permission to return ${submission.programme.name} after DCP2.`,
      });
      return NextResponse.json({ allowed: false });
    }

    if (submission.currentPhase !== 2 || submission.status !== "IN_REVIEW") {
      return NextResponse.json({ error: `${submission.programme.name} isn't waiting at School Board Harmonisation.` }, { status: 409 });
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const { min, max } = LATE_RETURN_REASON_LENGTH;
    if (reason.length < min || reason.length > max) {
      return NextResponse.json({ error: `Give the reason for allowing a late return (${min} to ${max} characters).` }, { status: 400 });
    }
    const allowedAt = new Date();
    await prisma.submission.update({
      where: { id },
      data: { lateReturnAllowedAt: allowedAt, lateReturnAllowedById: auth.user.id, lateReturnReason: reason },
    });
    await recordActivity({
      actorId: auth.user.id,
      action: "LATE_RETURN_ALLOWED",
      entityType: "SUBMISSION",
      entityId: id,
      description: `Allowed the Dean to return ${submission.programme.name} after DCP2, for ${LATE_RETURN_WINDOW_DAYS} days: ${reason}`,
      metadata: { reason, flagged: true },
    });
    return NextResponse.json({ allowed: true, allowedAt: allowedAt.toISOString(), days: LATE_RETURN_WINDOW_DAYS });
  } catch (error) {
    console.error("Failed to change the late-return permission:", error);
    return NextResponse.json({ error: couldNot("change the permission") }, { status: 500 });
  }
}
