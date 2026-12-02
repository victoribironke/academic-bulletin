import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import prisma from "@/lib/prisma";
import { recordActivity } from "@/lib/activity-log";
import { couldNot } from "@/lib/messages";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * PATCH /api/courses/:id/national-link { confirm } - Academic Planning
 * confirms (or declines) that a Babcock course teaches the national (CCMAS)
 * course its department linked it to; confirmed, it counts as national in the
 * 70/30 share and stands in for that course (December 2, 2026).
 */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(["ADMIN", "SUPER_ADMIN"]);
    if (!auth.ok) return auth.response;
    const body = (await request.json().catch(() => ({}))) as { confirm?: unknown };
    if (typeof body.confirm !== "boolean") return NextResponse.json({ error: "Say whether to confirm the link." }, { status: 400 });
    const course = await prisma.course.findUnique({ where: { id }, select: { id: true, code: true, nationalCode: true, submissionId: true } });
    if (!course) return NextResponse.json({ error: "Course not found" }, { status: 404 });
    if (!course.nationalCode) return NextResponse.json({ error: "This course isn't linked to a national course." }, { status: 409 });
    const updated = await prisma.course.update({
      where: { id },
      data: body.confirm
        ? { nationalLinkConfirmedAt: new Date(), nationalLinkConfirmedById: auth.user.id }
        : { nationalCode: null, nationalLinkConfirmedAt: null, nationalLinkConfirmedById: null },
      select: { id: true, code: true, nationalCode: true, nationalLinkConfirmedAt: true },
    });
    await recordActivity({
      actorId: auth.user.id,
      action: body.confirm ? "NATIONAL_LINK_CONFIRMED" : "NATIONAL_LINK_DECLINED",
      entityType: "SUBMISSION",
      entityId: course.submissionId,
      description: body.confirm
        ? `Confirmed that ${course.code} teaches the national course ${course.nationalCode}.`
        : `Declined the link from ${course.code} to the national course ${course.nationalCode}.`,
    });
    return NextResponse.json(updated);
  } catch (error) {
    console.error("Failed to change a national link:", error);
    return NextResponse.json({ error: couldNot("change the link") }, { status: 500 });
  }
}
