import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { registrySignOff } from "@/lib/courses/registry-changes";
import { couldNot } from "@/lib/messages";

/**
 * POST /api/registry/sign-off - Tasks B9 and B12: Academic Planning signs off
 * the Course Catalogue for the active cycle ({ signOff: true }); from then on its
 * facts change only through approved change requests. A Super
 * Administrator can reopen it with a reason ({ signOff: false, reason }).
 */
export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { signOff?: unknown; reason?: unknown };
    const cycle = await registrySignOff();
    if (!cycle) return NextResponse.json({ error: "There is no active cycle to sign the Course Catalogue off for." }, { status: 409 });

    if (body.signOff === true) {
      // Site restructure, Stage 2 (December 2, 2026): signing the Course Catalogue off is the Super Administrator's.
      if (auth.user.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Only the Super Administrator signs the Course Catalogue off." }, { status: 403 });
      if (cycle.registrySignedOffAt) return NextResponse.json({ error: "The Course Catalogue is already signed off." }, { status: 409 });
      const at = new Date();
      await prisma.reviewCycle.update({ where: { id: cycle.id }, data: { registrySignedOffAt: at, registrySignedOffById: auth.user.id } });
      await recordActivity({
        actorId: auth.user.id,
        action: "REGISTRY_SIGNED_OFF",
        entityType: "REVIEW_CYCLE",
        entityId: cycle.id,
        description: `Signed off the Course Catalogue for ${cycle.name}. From now on its courses change through approved requests.`,
      });
      return NextResponse.json({ signedOff: { at: at.toISOString() } });
    }

    if (body.signOff === false) {
      if (auth.user.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Only a Super Administrator can reopen the Course Catalogue." }, { status: 403 });
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (reason.length < 20 || reason.length > 500) return NextResponse.json({ error: "Give the reason for reopening the Course Catalogue (20 to 500 characters)." }, { status: 400 });
      if (!cycle.registrySignedOffAt) return NextResponse.json({ error: "The Course Catalogue isn't signed off." }, { status: 409 });
      await prisma.reviewCycle.update({ where: { id: cycle.id }, data: { registrySignedOffAt: null, registrySignedOffById: null } });
      await recordActivity({
        actorId: auth.user.id,
        action: "REGISTRY_REOPENED",
        entityType: "REVIEW_CYCLE",
        entityId: cycle.id,
        description: `Reopened the Course Catalogue for direct changes: ${reason}`,
        metadata: { reason, flagged: true },
      });
      return NextResponse.json({ signedOff: null });
    }
    return NextResponse.json({ error: "Say whether to sign it off or reopen it." }, { status: 400 });
  } catch (error) {
    console.error("Failed to change the Course Catalogue sign-off:", error);
    return NextResponse.json({ error: couldNot("change the sign-off") }, { status: 500 });
  }
}
