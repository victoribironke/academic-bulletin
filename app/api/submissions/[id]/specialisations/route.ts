import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { canViewSubmission, requireApiUser, requireSubmissionWriteAccess } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { NO_ACCESS, couldNot } from "@/lib/messages";
import { MAX_SPECIALISATIONS, MAX_SPECIALISATION_NAME, cleanSpecialisationName } from "@/lib/courses/specialisations";
import { listSpecialisations } from "@/lib/courses/specialisations-server";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * DAP, December 3, 2026: the specialisations inside a programme, named by
 * the Head on Course Structure. GET lists them; POST { name } adds one.
 */
export async function GET(_request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser(undefined, { limitedRoles: ["COMMITTEE_MEMBER"] });
    if (!auth.ok) return auth.response;
    if (!(await canViewSubmission(auth.user, id))) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }
    return NextResponse.json({ specialisations: await listSpecialisations(id) });
  } catch (error) {
    console.error("Failed to list specialisations:", error);
    return NextResponse.json({ error: couldNot("load the specialisations") }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const auth = await requireApiUser();
    if (!auth.ok) return auth.response;
    const gate = await requireSubmissionWriteAccess(auth.user, id, ["courses"]);
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: gate.status });

    const body = (await request.json().catch(() => ({}))) as { name?: unknown };
    const name = cleanSpecialisationName(body.name);
    if (!name) return NextResponse.json({ error: `Name the specialisation, in up to ${MAX_SPECIALISATION_NAME} characters.` }, { status: 400 });
    const existing = await prisma.specialisation.findMany({ where: { submissionId: id }, select: { name: true, position: true } });
    if (existing.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
      return NextResponse.json({ error: `This programme already has a specialisation called "${name}".` }, { status: 409 });
    }
    if (existing.length >= MAX_SPECIALISATIONS) {
      return NextResponse.json({ error: `A programme can have up to ${MAX_SPECIALISATIONS} specialisations.` }, { status: 400 });
    }
    const created = await prisma.specialisation.create({
      data: { submissionId: id, name, position: Math.max(-1, ...existing.map((item) => item.position)) + 1 },
      select: { id: true, name: true },
    });
    await recordActivity({
      actorId: auth.user.id,
      action: "SPECIALISATION_ADDED",
      entityType: "SUBMISSION",
      entityId: id,
      description: `Added the specialisation "${created.name}".`,
      metadata: { specialisationId: created.id },
    });
    return NextResponse.json({ ...created, courses: 0 }, { status: 201 });
  } catch (error) {
    console.error("Failed to add a specialisation:", error);
    return NextResponse.json({ error: couldNot("add the specialisation") }, { status: 500 });
  }
}
