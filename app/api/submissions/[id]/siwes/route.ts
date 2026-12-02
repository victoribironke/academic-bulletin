import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getApiUser, requireSubmissionWriteAccess } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { isSiwesTitle, siwesPlaceLabel, siwesSemesterFor } from "@/lib/checks/national-share";
import { isGeneralEducationCode } from "@/lib/courses/general-education";
import { placeGeneralEducationAroundSiwes } from "@/lib/courses/siwes-placement";
import { couldNot } from "@/lib/messages";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * PUT /api/submissions/[id]/siwes - the Head's answer when drafting starts
 * (DAP, December 2, 2026): does the programme run SIWES in the second
 * semester of its penultimate year? Yes keeps that semester for the SIWES
 * course alone (lib/courses/siwes-guard.ts); the answer can be changed while
 * the draft is open, and every answer is logged.
 */
export async function PUT(request: Request, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as { offersSiwes?: unknown };
    if (typeof body.offersSiwes !== "boolean") {
      return NextResponse.json({ error: "Answer yes or no: does the programme run SIWES?" }, { status: 400 });
    }
    const offersSiwes = body.offersSiwes;

    const user = await getApiUser();
    const gate = await requireSubmissionWriteAccess(user, id, ["courses"]);
    if (!gate.ok) return NextResponse.json({ error: gate.message }, { status: gate.status });

    const draft = await prisma.submission.findUnique({
      where: { id },
      select: {
        offersSiwes: true,
        programme: { select: { name: true, duration: true } },
        courses: { select: { code: true, title: true, level: true, semester: true } },
      },
    });
    if (!draft) return NextResponse.json({ error: "Draft not found" }, { status: 404 });

    const place = siwesSemesterFor(draft.programme.duration);
    await prisma.$transaction(async (tx) => {
      await tx.submission.update({
        where: { id },
        data: { offersSiwes, offersSiwesAt: new Date(), offersSiwesById: user!.id },
      });
      await recordActivity(
        {
          actorId: user!.id,
          action: "SIWES_ANSWERED",
          entityType: "SUBMISSION",
          entityId: id,
          description: offersSiwes
            ? `Said ${draft.programme.name} runs SIWES${place ? ` (${siwesPlaceLabel(place)}, SIWES alone)` : ""}.`
            : `Said ${draft.programme.name} has no SIWES.`,
          metadata: { offersSiwes, previous: draft.offersSiwes },
        },
        tx,
      );
    });
    // With SIWES, the General Education courses leave its semester at once.
    const placed = await placeGeneralEducationAroundSiwes(prisma, id);

    // The Head's own courses already in that semester, for the page to ask them to move.
    const sharing =
      offersSiwes && place
        ? draft.courses
            .filter(
              (course) =>
                course.level === place.level &&
                course.semester === place.semester &&
                !isGeneralEducationCode(course.code) &&
                !isSiwesTitle(course.title),
            )
            .map((course) => course.code)
        : [];
    return NextResponse.json({
      offersSiwes,
      place: place ? { ...place, label: siwesPlaceLabel(place) } : null,
      sharing,
      moved: placed.moved,
    });
  } catch (error) {
    console.error("Failed to save the SIWES answer:", error);
    return NextResponse.json({ error: couldNot("save your answer") }, { status: 500 });
  }
}
