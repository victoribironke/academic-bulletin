/**
 * DAP, December 2, 2026: the Babcock innovative course on Artificial
 * Intelligence (BU-GST 124, 100 level second semester, 2 units) for every
 * student not in computing.
 *
 * 1. Adds BU-GST 124 to the Course Catalogue (General Education, Babcock),
 *    unless it is there already.
 * 2. Marks the School of Computing's programmes as computing, so they don't
 *    take it (the Super Administrator can switch any programme on Academic
 *    Units afterwards).
 * 3. Adds the course to every open draft of every other programme, linked to
 *    the Catalogue, each draft logged in the activity log. Nobody is emailed.
 *
 *   DATABASE_URL_FILE=<file holding the database URL> \
 *     npx tsx scripts/add-ai-course.ts --by <admin email> [--confirm]
 *
 * DAP's test records (Nursing Science, Law, Economics) keep their deliberate
 * defects and are left alone. A dry run (nothing written) unless --confirm.
 * Running it again changes nothing.
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const by = option("--by")?.trim().toLowerCase();
const confirm = args.includes("--confirm");
if (!by) {
  console.error("Usage: npx tsx scripts/add-ai-course.ts --by <admin email> [--confirm]");
  process.exit(1);
}
const databaseUrl = (process.env.DATABASE_URL_FILE ? readFileSync(process.env.DATABASE_URL_FILE, "utf8") : (process.env.DATABASE_URL ?? "")).trim();
if (!databaseUrl) {
  console.error("Set DATABASE_URL_FILE (or DATABASE_URL).");
  process.exit(1);
}
process.env.DATABASE_URL = databaseUrl;
const host = new URL(databaseUrl).hostname;

/** DAP's test records, with deliberate defects nobody corrects. */
const TEST_RECORDS = new Set(["nursing science", "law", "economics"]);

async function main() {
  const { default: prisma } = await import("../lib/prisma");
  const { AI_COURSE } = await import("../lib/courses/general-education");
  const { applyCourseStructure, loadRegistryCourses, planCourseStructure } = await import("../lib/courses/course-structure");
  const { recordActivity } = await import("../lib/activity-log");
  try {
    const actor = await prisma.user.findUnique({ where: { email: by }, select: { id: true, role: true } });
    if (!actor || actor.role !== "SUPER_ADMIN") throw new Error(`${by} is not the Super Administrator on ${host}.`);

    // 1. The Catalogue course.
    const master = await prisma.masterCourse.findUnique({ where: { code: AI_COURSE.code }, select: { id: true, title: true } });
    console.log(`${host}: ${AI_COURSE.code} ${master ? `is in the Course Catalogue already ("${master.title}")` : "will be added to the Course Catalogue"}.`);

    // 2. Computing programmes.
    const computingSchools = await prisma.school.findMany({ where: { name: { contains: "Computing", mode: "insensitive" } }, select: { id: true, name: true } });
    const toMark = await prisma.programme.findMany({
      where: { computing: false, department: { schoolId: { in: computingSchools.map((school) => school.id) } } },
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
    });
    console.log(`Schools of computing: ${computingSchools.map((school) => school.name).join(", ") || "none found"}.`);
    console.log(`Programmes to mark as computing (${toMark.length}): ${toMark.map((programme) => programme.name).join(", ") || "none"}.`);
    const computingIds = new Set([
      ...toMark.map((programme) => programme.id),
      ...(await prisma.programme.findMany({ where: { computing: true }, select: { id: true } })).map((programme) => programme.id),
    ]);

    // 3. Open drafts of the other programmes still without the course.
    const drafts = await prisma.submission.findMany({
      where: { cycle: { archivedAt: null }, status: { in: ["DRAFT", "CORRECTIONS_REQUIRED"] } },
      select: {
        id: true,
        programmeId: true,
        programme: { select: { code: true, name: true } },
        courses: { select: { code: true, title: true } },
      },
      orderBy: { programme: { name: "asc" } },
    });
    const skipped = drafts.filter((draft) => TEST_RECORDS.has(draft.programme.name.trim().toLowerCase()));
    const targets = drafts.filter(
      (draft) =>
        !computingIds.has(draft.programmeId) &&
        !TEST_RECORDS.has(draft.programme.name.trim().toLowerCase()) &&
        !draft.courses.some((course) => course.code === AI_COURSE.code),
    );
    console.log(`Open drafts: ${drafts.length}. Left alone as DAP's test records: ${skipped.map((draft) => draft.programme.name).join(", ") || "none"}.`);
    console.log(`Drafts to receive ${AI_COURSE.code} (${targets.length}): ${targets.map((draft) => draft.programme.name).join(", ") || "none"}.`);
    if (!confirm) {
      console.log("Dry run: nothing written. Pass --confirm to make these changes.");
      return;
    }

    if (!master) {
      await prisma.masterCourse.create({
        data: {
          code: AI_COURSE.code,
          title: AI_COURSE.title,
          units: AI_COURSE.units,
          level: AI_COURSE.level,
          semester: AI_COURSE.semester,
          type: "GST_BU",
          ownership: "INSTITUTIONAL",
          discoverable: true,
          curriculumSource: "Babcock University (DAP, December 2, 2026)",
          description: "Babcock's innovative General Education course on Artificial Intelligence, for every student not in a computing programme.",
        },
      });
      await recordActivity({
        actorId: actor.id,
        action: "MASTER_COURSE_CREATED",
        entityType: "MASTER_COURSE",
        description: `Added ${AI_COURSE.code} ${AI_COURSE.title} to the Course Catalogue (General Education, every student not in computing).`,
      });
    }
    if (toMark.length > 0) {
      await prisma.programme.updateMany({ where: { id: { in: toMark.map((programme) => programme.id) } }, data: { computing: true } });
      for (const programme of toMark) {
        await recordActivity({
          actorId: actor.id,
          action: "PROGRAMME_UPDATED",
          entityType: "PROGRAMME",
          entityId: programme.id,
          description: `Marked ${programme.name} as a computing programme: its students don't take ${AI_COURSE.code}.`,
        });
      }
    }

    const registry = await loadRegistryCourses(prisma, [AI_COURSE.code]);
    let added = 0;
    for (const draft of targets) {
      const plan = planCourseStructure({ levels: [AI_COURSE.level], rows: [], registry, existing: draft.courses });
      plan.courses = plan.courses.filter((course) => course.code === AI_COURSE.code);
      const result = await applyCourseStructure(prisma, { id: draft.id, programmeId: draft.programmeId }, plan);
      if (result.added === 0) continue;
      added += 1;
      await recordActivity({
        actorId: actor.id,
        action: "COURSE_CREATED",
        entityType: "SUBMISSION",
        entityId: draft.id,
        description: `Added ${AI_COURSE.code} ${AI_COURSE.title} (100 level, second semester, 2 units) to ${draft.programme.name}: General Education for every student not in computing.`,
      });
    }
    console.log(`Done: ${AI_COURSE.code} added to ${added} draft${added === 1 ? "" : "s"}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
