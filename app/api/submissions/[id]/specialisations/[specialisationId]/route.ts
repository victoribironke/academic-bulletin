import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiUser, requireSubmissionWriteAccess } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { requireDeleteConfirmation } from "@/lib/archive";
import { couldNot } from "@/lib/messages";
import { MAX_SPECIALISATION_NAME, cleanSpecialisationName } from "@/lib/courses/specialisations";

type RouteParams = { params: Promise<{ id: string; specialisationId: string }> };

async function findSpecialisation(submissionId: string, specialisationId: string) {
  return prisma.specialisation.findFirst({
    where: { id: specialisationId, submissionId },
    select: { id: true, name: true, _count: { select: { courses: true } } },
  });
}

/** DAP, December 3, 2026: rename a specialisation; PATCH { name }. */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const { id, specialisationId } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    const gate = await requireSubmissionWriteAccess(auth.user, id, ["courses"]);
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: gate.status });
    const current = await findSpecialisation(id, specialisationId);
    if (!current) return NextResponse.json({ error: "That specialisation isn't on this draft." }, { status: 404 });

    const body = (await request.json().catch(() => ({}))) as { name?: unknown };
    const name = cleanSpecialisationName(body.name);
    if (!name) return NextResponse.json({ error: `Name the specialisation, in up to ${MAX_SPECIALISATION_NAME} characters.` }, { status: 400 });
    const clash = await prisma.specialisation.findFirst({
      where: { submissionId: id, id: { not: specialisationId }, name: { equals: name, mode: "insensitive" } },
      select: { id: true },
    });
    if (clash) return NextResponse.json({ error: `This programme already has a specialisation called "${name}".` }, { status: 409 });
    if (name === current.name) return NextResponse.json({ id: current.id, name, courses: current._count.courses });

    await prisma.specialisation.update({ where: { id: specialisationId }, data: { name } });
    await recordActivity({
      actorId: auth.user.id,
      action: "SPECIALISATION_RENAMED",
      entityType: "SUBMISSION",
      entityId: id,
      description: `Renamed the specialisation "${current.name}" to "${name}".`,
      metadata: { specialisationId, before: current.name, after: name },
    });
    return NextResponse.json({ id: current.id, name, courses: current._count.courses });
  } catch (error) {
    console.error("Failed to rename a specialisation:", error);
    return NextResponse.json({ error: couldNot("rename the specialisation") }, { status: 500 });
  }
}

/**
 * Remove a specialisation once DELETE is typed (Q7). One that still holds
 * courses is refused: they are moved to another specialisation, or made
 * common to the programme, first, so no total changes unseen.
 */
export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    const { id, specialisationId } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    const gate = await requireSubmissionWriteAccess(auth.user, id, ["courses"]);
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: gate.status });
    const current = await findSpecialisation(id, specialisationId);
    if (!current) return NextResponse.json({ error: "That specialisation isn't on this draft." }, { status: 404 });
    if (current._count.courses > 0) {
      return NextResponse.json(
        {
          error: `"${current.name}" still holds ${current._count.courses} course${current._count.courses === 1 ? "" : "s"}. Move them to another specialisation, or make them common to the programme, first.`,
          code: "IN_USE",
        },
        { status: 409 },
      );
    }
    const unconfirmed = await requireDeleteConfirmation(request, "specialisation");
    if (unconfirmed) return unconfirmed;

    await prisma.$transaction(async (tx) => {
      await tx.specialisation.delete({ where: { id: specialisationId } });
      await recordActivity(
        {
          actorId: auth.user.id,
          action: "SPECIALISATION_REMOVED",
          entityType: "SUBMISSION",
          entityId: id,
          description: `Removed the specialisation "${current.name}".`,
          metadata: { specialisationId, name: current.name },
        },
        tx,
      );
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to remove a specialisation:", error);
    return NextResponse.json({ error: couldNot("remove the specialisation") }, { status: 500 });
  }
}
