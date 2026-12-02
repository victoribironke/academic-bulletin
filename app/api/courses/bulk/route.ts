import { NextResponse } from "next/server";
import { CourseStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getApiUser, requireSubmissionWriteAccess } from "@/lib/api-auth";
import {
  courseDuplicateKeys,
  validateCourseImportRows,
} from "@/lib/imports/courses";
import { recordActivity } from "@/lib/activity-log";
import { prepareCourseGraceState } from "@/lib/courses/grace-compliance";
import { readDeleteBody, requireDeleteConfirmation, requireDeleteReason } from "@/lib/archive";
import {
  applyCourseRowDelete,
  courseRowIds,
  planCourseRowDelete,
} from "@/lib/courses/delete-course-rows";
import { cleanDeleteReason } from "@/lib/delete-reason";
import { couldNot } from "@/lib/messages";
import { siwesRowRefusal } from "@/lib/courses/siwes-guard";
import { carryAdded, carryMessage, carryRemoved } from "@/lib/programmes/option-families";

const MAX_IMPORT_ROWS = 500;

// Large imports can outlast the default function time limit.
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const submissionId = String(body.submissionId || "");
    const rows = Array.isArray(body.rows) ? body.rows : [];

    if (!submissionId || rows.length === 0) {
      return NextResponse.json(
        { error: "submissionId and at least one course row are required" },
        { status: 400 },
      );
    }
    if (rows.length > MAX_IMPORT_ROWS) {
      return NextResponse.json(
        { error: `A maximum of ${MAX_IMPORT_ROWS} courses can be imported at once.` },
        { status: 400 },
      );
    }

    const user = await getApiUser();
    const gate = await requireSubmissionWriteAccess(user, submissionId, ["courses"]);
    if (!gate.ok) {
      return NextResponse.json({ error: gate.message }, { status: gate.status });
    }

    const submission = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: { offersSiwes: true, programme: { select: { duration: true } } },
    });
    if (!submission) {
      return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    }

    const existing = await prisma.course.findMany({
      where: { submissionId },
      select: { code: true, title: true },
    });
    const allowedLevels = Array.from(
      { length: submission.programme.duration || 4 },
      (_, index) => (index + 1) * 100,
    );
    // Repeats of an earlier row in the file are skipped, not imported (B17).
    const validated = validateCourseImportRows(rows, {
      allowedLevels,
      existingCodes: existing.map((course) => courseDuplicateKeys(course).code),
      existingTitles: existing.map((course) => courseDuplicateKeys(course).title),
    }).filter((row) => !row.skipped);
    // DAP, December 2, 2026: with SIWES in the programme, its semester takes the SIWES course alone.
    for (const row of validated) {
      if (!row.data) continue;
      const refusal = siwesRowRefusal(row.data, submission.offersSiwes, submission.programme.duration);
      if (refusal) row.errors.push(refusal);
    }
    const invalid = validated.filter((row) => row.errors.length > 0 || !row.data);
    if (invalid.length > 0) {
      return NextResponse.json(
        {
          error: "The import contains invalid or duplicate course rows.",
          issues: invalid.map((row) => ({ row: row.rowNumber, errors: row.errors })),
        },
        { status: 400 },
      );
    }

    await prisma.$transaction(async (transaction) => {
      for (const { data } of validated) {
        const row = data!;
        const hasDescription =
          row.learningOutcomes.length > 0 ||
          row.courseContent ||
          row.labWork ||
          row.entrepreneurialAspect;
        const graceState = hasDescription
          ? await prepareCourseGraceState(transaction, {
              title: row.title,
              learningOutcomes: row.learningOutcomes,
              courseContent: row.courseContent,
            })
          : null;
        await transaction.course.create({
          data: {
            submissionId,
            code: row.code,
            title: row.title,
            units: row.units,
            status: row.status as CourseStatus,
            semester: row.semester,
            level: row.level,
            prerequisites: row.prerequisites || null,
            description: hasDescription
              ? {
                  create: {
                    submissionId,
                    learningOutcomes: row.learningOutcomes,
                    courseContent: row.courseContent || null,
                    labWork: row.labWork || null,
                    entrepreneurialAspect: row.entrepreneurialAspect || null,
                    ...graceState!,
                  },
                }
              : undefined,
          },
        });
      }
      await recordActivity(
        {
          actorId: user!.id,
          action: "COURSES_BULK_IMPORTED",
          entityType: "SUBMISSION",
          entityId: submissionId,
          description: `Imported ${validated.length} courses from a spreadsheet.`,
          metadata: { imported: validated.length },
        },
        transaction,
      );
    }, {
      // Up to 500 rows, each with a course, a description and a GRACE record,
      // takes longer than Prisma's 5-second default.
      maxWait: 10_000,
      timeout: 60_000,
    });

    // W18: imported shared-level rows reach the other B.Agric. options.
    const options = await carryAdded(
      user!,
      submissionId,
      validated.map(({ data }) => ({
        code: data!.code,
        title: data!.title,
        units: data!.units,
        status: data!.status as CourseStatus,
        semester: data!.semester,
        level: data!.level,
        prerequisites: data!.prerequisites || null,
        masterCourseId: null,
      })),
    );

    return NextResponse.json(
      {
        imported: validated.length,
        graceQueued: validated.filter((row) => row.data?.courseContent).length,
        optionsNote: carryMessage(options),
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("Failed to bulk import courses:", error);
    return NextResponse.json({ error: couldNot("import courses") }, { status: 500 });
  }
}

/**
 * DELETE /api/courses/bulk - Delete several course rows of one draft with one
 * typed confirmation (Q7, Appendix D): { submissionId, ids, confirm: "DELETE",
 * reason }. The reason is needed when the person doesn't own the department's
 * draft. Every row goes to the Archive; one log entry records how many.
 */
export async function DELETE(request: Request) {
  try {
    const body = await readDeleteBody(request.clone());
    const submissionId = typeof body.submissionId === "string" ? body.submissionId : "";
    if (!submissionId) {
      return NextResponse.json({ error: "submissionId is required" }, { status: 400 });
    }

    const user = await getApiUser();
    const planned = await planCourseRowDelete(user, courseRowIds(body.ids), submissionId);
    if (!planned.ok) return planned.response;

    const count = planned.plan.rows.length;
    const unconfirmed = await requireDeleteConfirmation(
      request,
      count === 1 ? "course row" : `${count} course rows`,
    );
    if (unconfirmed) return unconfirmed;
    const unexplained = requireDeleteReason(planned.plan.needsReason, body.reason);
    if (unexplained) return unexplained;

    const result = await applyCourseRowDelete(planned.plan, user!.id, cleanDeleteReason(body.reason));
    // W18: removed from the other B.Agric. options' shared levels too.
    const options = await carryRemoved(user!, submissionId, planned.plan.rows);
    return NextResponse.json({ success: true, ...result, optionsNote: carryMessage(options) });
  } catch (error) {
    console.error("Failed to delete course rows:", error);
    return NextResponse.json({ error: couldNot("delete these course rows") }, { status: 500 });
  }
}
