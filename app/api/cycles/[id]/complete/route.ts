/**
 * POST /api/cycles/[id]/complete - the Super Administrator declares the cycle
 * complete (DAP, December 2, 2026): every draft in it becomes read-only, and
 * copies without the DRAFT mark can be asked for. { complete: false } reopens
 * it for changes. Both need the cycle's name typed, and both are logged.
 */
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { couldNot } from "@/lib/messages";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireApiUser(["SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const { id } = await params;
    const body = ((await request.json().catch(() => ({}))) ?? {}) as { complete?: unknown; confirm?: unknown };
    const complete = body.complete !== false;
    const cycle = await prisma.reviewCycle.findUnique({ where: { id }, select: { name: true, archivedAt: true, completedAt: true } });
    if (!cycle) return NextResponse.json({ error: "Review cycle not found" }, { status: 404 });
    if (cycle.archivedAt) return NextResponse.json({ error: `${cycle.name} is in the Archive.`, code: "CYCLE_ARCHIVED" }, { status: 409 });
    if (typeof body.confirm !== "string" || body.confirm.trim() !== cycle.name.trim()) {
      return NextResponse.json({ error: `Type the cycle's name, ${cycle.name}, to confirm.`, code: "CONFIRM_NAME" }, { status: 400 });
    }
    if (complete === Boolean(cycle.completedAt)) {
      return NextResponse.json({ error: complete ? "The cycle is complete already." : "The cycle isn't complete." }, { status: 409 });
    }
    const updated = await prisma.reviewCycle.update({
      where: { id },
      data: complete ? { completedAt: new Date(), completedById: auth.user.id } : { completedAt: null, completedById: null },
      select: { id: true, name: true, completedAt: true },
    });
    await recordActivity({
      actorId: auth.user.id,
      action: complete ? "REVIEW_CYCLE_COMPLETED" : "REVIEW_CYCLE_REOPENED",
      entityType: "REVIEW_CYCLE",
      entityId: id,
      description: complete
        ? `Declared the ${cycle.name} review cycle complete: its drafts are read-only, and official copies are given on request.`
        : `Reopened the ${cycle.name} review cycle for changes.`,
    });
    return NextResponse.json(updated);
  } catch (error) {
    console.error("Failed to complete the review cycle:", error);
    return NextResponse.json({ error: couldNot("change the cycle") }, { status: 500 });
  }
}
