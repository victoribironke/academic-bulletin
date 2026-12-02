/**
 * DAP, December 2, 2026: in every open draft that runs SIWES, the General
 * Education courses in the SIWES semester move to the first semester of the
 * same level and that semester's Citizenship Orientation is dropped (the same
 * move the app makes after any change to the course structure). Each draft
 * changed is in the activity log; nobody is emailed. Running it again changes
 * nothing.
 *
 *   DATABASE_URL_FILE=<file holding the database URL> \
 *     npx tsx scripts/place-siwes-semester.ts --by <admin email> [--skip <programme codes>] [--confirm]
 *
 * --skip takes comma-separated programme codes to leave alone (DAP's test
 * records, such as Nursing Science, keep their deliberate defects).
 * A dry run (nothing written) unless --confirm.
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const by = option("--by")?.trim().toLowerCase();
const confirm = args.includes("--confirm");
const skip = new Set((option("--skip") ?? "").split(",").map((code) => code.trim().toUpperCase()).filter(Boolean));
if (!by) {
  console.error("Usage: npx tsx scripts/place-siwes-semester.ts --by <admin email> [--confirm]");
  process.exit(1);
}
const databaseUrl = (process.env.DATABASE_URL_FILE ? readFileSync(process.env.DATABASE_URL_FILE, "utf8") : (process.env.DATABASE_URL ?? "")).trim();
if (!databaseUrl) {
  console.error("Set DATABASE_URL_FILE (or DATABASE_URL).");
  process.exit(1);
}
process.env.DATABASE_URL = databaseUrl;
const host = new URL(databaseUrl).hostname;

async function main() {
  const { default: prisma } = await import("../lib/prisma");
  const { placeGeneralEducationAroundSiwes } = await import("../lib/courses/siwes-placement");
  const { isCitizenshipOrientation, isGeneralEducationCode, siwesLevelFor } = await import("../lib/courses/general-education");
  const { recordActivity } = await import("../lib/activity-log");
  try {
    const actor = await prisma.user.findUnique({ where: { email: by }, select: { id: true, role: true } });
    if (!actor || !["ADMIN", "SUPER_ADMIN"].includes(actor.role)) throw new Error(`${by} is not an Academic Planning admin on ${host}.`);
    const drafts = await prisma.submission.findMany({
      where: { cycle: { archivedAt: null }, status: { in: ["DRAFT", "CORRECTIONS_REQUIRED", "IN_REVIEW"] } },
      select: {
        id: true,
        programme: { select: { code: true, name: true, duration: true } },
        courses: { select: { code: true, title: true, level: true, semester: true } },
      },
    });
    let withSiwes = 0;
    const plans: { id: string; name: string; move: string[]; drop: string[] }[] = [];
    for (const draft of drafts) {
      if (skip.has(draft.programme.code.toUpperCase())) continue;
      const level = siwesLevelFor(draft.programme.duration, draft.courses);
      if (level === null) continue;
      withSiwes += 1;
      const inSemester = draft.courses.filter((course) => isGeneralEducationCode(course.code) && course.level === level && course.semester === 2);
      if (inSemester.length === 0) continue;
      plans.push({
        id: draft.id,
        name: `${draft.programme.code} ${draft.programme.name}`,
        move: inSemester.filter((course) => !isCitizenshipOrientation(course.title)).map((course) => course.code),
        drop: inSemester.filter((course) => isCitizenshipOrientation(course.title)).map((course) => course.code),
      });
    }
    if (skip.size) console.log(`Leaving alone: ${[...skip].join(", ")}`);
    console.log(`${host}: ${drafts.length} open drafts, ${withSiwes} run SIWES, ${plans.length} have General Education courses in the SIWES semester.`);
    for (const plan of plans) console.log(`- ${plan.name}: move ${plan.move.join(", ") || "nothing"}; drop ${plan.drop.join(", ") || "nothing"}`);
    if (!confirm) {
      console.log("Dry run: nothing written. Pass --confirm to make these changes.");
      return;
    }
    for (const plan of plans) {
      const done = await placeGeneralEducationAroundSiwes(prisma, plan.id);
      await recordActivity({
        actorId: actor.id,
        action: "COURSE_UPDATED",
        entityType: "SUBMISSION",
        entityId: plan.id,
        description: `Moved ${done.moved.join(", ") || "no course"} out of the SIWES semester to the first semester${done.dropped.length ? `, and dropped ${done.dropped.join(", ")} (Citizenship Orientation)` : ""}, as DAP decided on December 2, 2026.`,
      });
    }
    console.log(`Changed ${plans.length} drafts.`);
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
