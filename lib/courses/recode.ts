/**
 * R1 (B18 and B6): corrections to Catalogue codes that two programmes share by
 * accident. Medicinal Chemistry's national codes (MCM) are Mass
 * Communication's at Babcock, so its courses take their own prefix (MDC):
 *
 * - rename: a Catalogue course keeps its identity and takes a new code; its
 *   rows in current drafts take the code too.
 * - relink: one programme's draft rows and programme link move from a course
 *   that is not theirs (another department's course with the same code) to
 *   the right one, created in the Course Catalogue if it isn't there. The row's copied
 *   description goes, because it was the other course's text.
 * - owners: a course with no owner gets one (B6). An owner already set stays.
 *
 * planRecode writes nothing; applyRecode runs the plan in one transaction and
 * records it in the activity log. Drafts in archived cycles never change.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import prisma from "@/lib/prisma";
import { recordActivity } from "@/lib/activity-log";
import { courseCodeKey } from "@/lib/courses/code-key";
import { titleKey, uniqueTitle } from "@/lib/courses/unique-title";
import { NOT_IN_ARCHIVED_CYCLE } from "@/lib/cycles/archive";
import { COURSE_CODE_PATTERN, formatCourseCode } from "@/lib/validation/name-format";

type Db = PrismaClient | Prisma.TransactionClient | typeof prisma;

export type RecodeTarget = { code: string; title: string; units: number; level: number; semester: number | null; owner: string };
export type RecodeInput = {
  renames?: { from: string; to: string; owner?: string }[];
  relinks?: { programme: string; from: string; to: RecodeTarget }[];
  owners?: { code: string; owner: string }[];
  /** Why, for the activity log and the report. */
  reason: string;
};

type Course = { id: string; code: string; title: string; units: number; owner: string | null };
type Row = { id: string; submissionId: string; programme: string; code: string; title: string; hasDescription: boolean; assigned: boolean };

export type RecodePlan = {
  reason: string;
  renames: { course: Course; to: string; owner: { id: string; code: string } | null; rows: Row[] }[];
  relinks: { programme: { id: string; code: string }; from: Course; to: RecodeTarget & { id: string | null; ownerId: string }; rows: Row[]; link: boolean }[];
  owners: { course: Course; owner: { id: string; code: string } }[];
  problems: string[];
};

async function courseByCode(db: Db, code: string): Promise<Course | null> {
  const key = courseCodeKey(code);
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM master_courses WHERE upper(regexp_replace(code, '[[:space:]-]+', '', 'g')) = ${key} LIMIT 1`;
  if (!rows[0]) return null;
  const course = await db.masterCourse.findUniqueOrThrow({
    where: { id: rows[0].id },
    select: { id: true, code: true, title: true, units: true, ownerDepartment: { select: { code: true } } },
  });
  return { id: course.id, code: course.code, title: course.title, units: course.units, owner: course.ownerDepartment?.code ?? null };
}

async function draftRows(db: Db, where: Prisma.CourseWhereInput): Promise<Row[]> {
  const rows = await db.course.findMany({
    // Both conditions hold: a caller's own submission filter (one programme) is never replaced.
    where: { AND: [where, { submission: NOT_IN_ARCHIVED_CYCLE }] },
    select: {
      id: true,
      code: true,
      title: true,
      submissionId: true,
      description: { select: { id: true } },
      assignment: { select: { id: true } },
      submission: { select: { programme: { select: { code: true } } } },
    },
    orderBy: { code: "asc" },
  });
  return rows.map((row) => ({
    id: row.id,
    submissionId: row.submissionId,
    programme: row.submission.programme.code,
    code: row.code,
    title: row.title,
    hasDescription: Boolean(row.description),
    assigned: Boolean(row.assignment),
  }));
}

export async function planRecode(input: RecodeInput, db: Db = prisma): Promise<RecodePlan> {
  const problems: string[] = [];
  const departments = new Map(
    (await db.department.findMany({ select: { id: true, code: true } })).map((unit) => [unit.code.toUpperCase(), unit]),
  );
  const department = (code: string) => {
    const unit = departments.get(code.trim().toUpperCase());
    if (!unit) problems.push(`No department has the code ${code}.`);
    return unit ?? null;
  };
  const validCode = (code: string) => {
    if (!COURSE_CODE_PATTERN.test(formatCourseCode(code))) problems.push(`${code} is not a course code in the standard format.`);
    return formatCourseCode(code);
  };

  const renames: RecodePlan["renames"] = [];
  for (const item of input.renames ?? []) {
    const course = await courseByCode(db, item.from);
    const to = validCode(item.to);
    if (!course) {
      problems.push(`${item.from} is not in the Course Catalogue.`);
      continue;
    }
    const taken = await courseByCode(db, to);
    if (taken && taken.id !== course.id) problems.push(`${to} is already ${taken.code} (${taken.title}); ${course.code} cannot take it.`);
    const owner = item.owner ? department(item.owner) : null;
    const rows = await draftRows(db, { masterCourseId: course.id });
    renames.push({ course, to, owner, rows });
  }

  const relinks: RecodePlan["relinks"] = [];
  for (const item of input.relinks ?? []) {
    const programme = await db.programme.findUnique({ where: { code: item.programme }, select: { id: true, code: true } });
    const from = await courseByCode(db, item.from);
    const toCode = validCode(item.to.code);
    const owner = department(item.to.owner);
    if (!programme) problems.push(`No programme has the code ${item.programme}.`);
    if (!from) problems.push(`${item.from} is not in the Course Catalogue.`);
    if (!programme || !from || !owner) continue;
    const existing = await courseByCode(db, toCode);
    if (existing && existing.id === from.id) problems.push(`${item.from} and ${toCode} are the same Catalogue course.`);
    const rows = await draftRows(db, { masterCourseId: from.id, submission: { programmeId: programme.id } });
    for (const row of rows) if (row.assigned) problems.push(`${row.code} in ${row.programme} is assigned to a lecturer; take the assignment back first.`);
    const link = Boolean(await db.programmeCourse.findFirst({ where: { programmeId: programme.id, courseId: from.id }, select: { id: true } }));
    relinks.push({ programme, from, to: { ...item.to, code: toCode, id: existing?.id ?? null, ownerId: owner.id }, rows, link });
  }

  const owners: RecodePlan["owners"] = [];
  for (const item of input.owners ?? []) {
    const renamed = (input.renames ?? []).find((rename) => courseCodeKey(rename.to) === courseCodeKey(item.code));
    const course = await courseByCode(db, renamed ? renamed.from : item.code);
    const owner = department(item.owner);
    if (!course) {
      problems.push(`${item.code} is not in the Course Catalogue.`);
      continue;
    }
    if (!owner) continue;
    if (course.owner && course.owner !== owner.code) {
      problems.push(`${course.code} already belongs to ${course.owner}; an owner that is set is not changed here.`);
      continue;
    }
    if (!course.owner) owners.push({ course, owner });
  }

  return { reason: input.reason, renames, relinks, owners, problems };
}

export async function applyRecode(db: PrismaClient, plan: RecodePlan, options: { actorId: string }) {
  if (plan.problems.length) throw new Error(`The plan has problems: ${plan.problems.join(" ")}`);
  const counts = { renamed: 0, rowsRenamed: 0, created: 0, rowsMoved: 0, descriptionsRemoved: 0, linksMoved: 0, owned: 0 };
  await db.$transaction(
    async (tx) => {
      for (const item of plan.renames) {
        await tx.masterCourse.update({
          where: { id: item.course.id },
          data: { code: item.to, ...(item.owner && !item.course.owner ? { ownership: "DEPARTMENT", ownerDeptId: item.owner.id } : {}) },
        });
        counts.renamed += 1;
        if (item.rows.length) {
          const result = await tx.course.updateMany({ where: { id: { in: item.rows.map((row) => row.id) } }, data: { code: item.to } });
          counts.rowsRenamed += result.count;
        }
      }
      for (const item of plan.relinks) {
        let toId = item.to.id;
        if (!toId) {
          const created = await tx.masterCourse.create({
            data: {
              code: item.to.code,
              title: item.to.title,
              units: item.to.units,
              level: item.to.level,
              semester: item.to.semester,
              type: "CORE",
              ownership: "DEPARTMENT",
              ownerDeptId: item.to.ownerId,
              sourceReference: plan.reason.slice(0, 190),
            },
            select: { id: true },
          });
          toId = created.id;
          counts.created += 1;
        }
        for (const row of item.rows) {
          if (row.hasDescription) {
            await tx.courseDescription.deleteMany({ where: { courseId: row.id } });
            counts.descriptionsRemoved += 1;
          }
          await tx.graceExemption.deleteMany({ where: { courseId: row.id } });
          // A draft holds each title once: "Seminar" beside another Seminar becomes "Seminar (MDC 490)", as the course loader does.
          const others = await tx.course.findMany({ where: { submissionId: row.submissionId, id: { not: row.id } }, select: { title: true } });
          const title = uniqueTitle(item.to.title, item.to.code, new Set(others.map((other) => titleKey(other.title))));
          await tx.course.update({
            where: { id: row.id },
            data: { code: item.to.code, title, units: item.to.units, masterCourseId: toId },
          });
          counts.rowsMoved += 1;
        }
        if (item.link) {
          const already = await tx.programmeCourse.findFirst({ where: { programmeId: item.programme.id, courseId: toId }, select: { id: true } });
          if (already) await tx.programmeCourse.deleteMany({ where: { programmeId: item.programme.id, courseId: item.from.id } });
          else await tx.programmeCourse.updateMany({ where: { programmeId: item.programme.id, courseId: item.from.id }, data: { courseId: toId } });
          counts.linksMoved += 1;
        }
      }
      for (const item of plan.owners) {
        const result = await tx.masterCourse.updateMany({
          where: { id: item.course.id, ownerDeptId: null, ownerSchoolId: null },
          data: { ownership: "DEPARTMENT", ownerDeptId: item.owner.id },
        });
        counts.owned += result.count;
      }
      await recordActivity(
        {
          actorId: options.actorId,
          action: "REGISTRY_CODES_CORRECTED",
          entityType: "MASTER_COURSE",
          entityId: "registry",
          description: `Corrected Catalogue codes (R1): ${counts.renamed} renamed, ${counts.rowsMoved} draft rows moved to the right course, ${counts.owned} owners named. ${plan.reason}`.slice(0, 1000),
          metadata: {
            renames: plan.renames.map((item) => `${item.course.code} > ${item.to}`),
            relinks: plan.relinks.map((item) => `${item.programme.code}: ${item.from.code} > ${item.to.code}`),
            owners: plan.owners.map((item) => `${item.course.code}: ${item.owner.code}`),
            counts,
          },
        },
        tx,
      );
    },
    { timeout: 120_000 },
  );
  return counts;
}

export function recodeReport(plan: RecodePlan, heading: string): string {
  const lines = [`# ${heading}`, "", plan.reason, ""];
  if (plan.problems.length) lines.push("## Problems (nothing is written until they are fixed)", "", ...plan.problems.map((problem) => `- ${problem}`), "");
  lines.push("## Catalogue courses renamed", "", "| From | To | Title | Owner | Draft rows |", "|---|---|---|---|---|");
  for (const item of plan.renames) lines.push(`| ${item.course.code} | ${item.to} | ${item.course.title} | ${item.course.owner ?? item.owner?.code ?? "none"} | ${item.rows.map((row) => row.programme).join(", ") || "none"} |`);
  lines.push("", "## Draft rows moved to the right course", "", "| Programme | Was (another department's course) | Now | Units | Row's copied description removed |", "|---|---|---|---|---|");
  for (const item of plan.relinks) {
    lines.push(`| ${item.programme.code} | ${item.from.code} ${item.from.title} (${item.from.owner ?? "no owner"}) | ${item.to.code} ${item.to.title}${item.to.id ? "" : " (new in the Course Catalogue)"} | ${item.to.units} | ${item.rows.some((row) => row.hasDescription) ? "yes" : "no"} |`);
  }
  lines.push("", "## Owners named (B6)", "", "| Course | Owner |", "|---|---|");
  for (const item of plan.owners) lines.push(`| ${item.course.code} ${item.course.title} | ${item.owner.code} |`);
  return `${lines.join("\n")}\n`;
}
