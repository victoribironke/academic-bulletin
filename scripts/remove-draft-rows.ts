/**
 * Removes named course rows from one programme's draft, the way Course
 * Structure's delete does (lib/courses/delete-course-rows.ts): each row goes
 * to the Archive with its description, so it can be restored, and one
 * activity log entry says who removed what and why. R1: the Artificial
 * Intelligence rows from the AI Handbook that its approved proposal (the IBE
 * form) does not have.
 *
 *   DATABASE_URL_FILE=<file holding the database URL> \
 *     npx tsx scripts/remove-draft-rows.ts --programme <code> --codes "<code>,<code>" \
 *       --cycle "<cycle name>" --reason "<why>" --by <admin email> [--confirm]
 *
 * A dry run unless --confirm; rows already gone are left out, so running it
 * again finds nothing to do. The General Education block is never removed.
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const programmeCode = option("--programme")?.trim().toUpperCase();
const codes = (option("--codes") ?? "").split(",").map((code) => code.trim()).filter(Boolean);
const cycleName = option("--cycle")?.trim();
const reason = option("--reason")?.trim();
const by = option("--by")?.trim().toLowerCase();
const confirm = args.includes("--confirm");
if (!programmeCode || codes.length === 0 || !cycleName || !reason || reason.length < 20 || !by) {
  console.error('Usage: npx tsx scripts/remove-draft-rows.ts --programme <code> --codes "<code>,<code>" --cycle "<cycle name>" --reason "<at least 20 characters>" --by <admin email> [--confirm]');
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
  const { applyCourseRowDelete, loadRows } = await import("../lib/courses/delete-course-rows");
  const { courseCodeKey } = await import("../lib/courses/code-key");
  const { isGeneralEducationCourse } = await import("../lib/courses/general-education");
  try {
    const actor = await prisma.user.findUnique({ where: { email: by }, select: { id: true, role: true } });
    if (!actor || !["ADMIN", "SUPER_ADMIN"].includes(actor.role)) throw new Error(`${by} is not an Academic Planning admin on ${host}.`);
    const draft = await prisma.submission.findFirst({
      where: { programme: { code: programmeCode }, cycle: { name: cycleName, archivedAt: null } },
      select: { id: true, programme: { select: { name: true } } },
    });
    if (!draft) throw new Error(`${programmeCode} has no draft in "${cycleName}" on ${host}.`);
    const wanted = new Set(codes.map(courseCodeKey));
    const candidates = await prisma.course.findMany({ where: { submissionId: draft.id }, select: { id: true, code: true } });
    const rows = await loadRows(candidates.filter((row) => wanted.has(courseCodeKey(row.code))).map((row) => row.id));
    const general = rows.filter((row) => isGeneralEducationCourse(row));
    if (general.length) throw new Error(`Refused: ${general.map((row) => row.code).join(", ")} belong to the General Education block.`);
    const missing = codes.filter((code) => !rows.some((row) => courseCodeKey(row.code) === courseCodeKey(code)));
    console.log(JSON.stringify({ host, programme: programmeCode, draft: draft.programme.name, toRemove: rows.map((row) => `${row.code} ${row.title} (${row.units})`), notInDraft: missing }));
    if (rows.length === 0) {
      console.log("Nothing to remove.");
      return;
    }
    if (!confirm) {
      console.log("Dry run: nothing written. Pass --confirm to remove them (each goes to the Archive).");
      return;
    }
    // The same archive, delete and log as Course Structure's delete; DAP's reason is recorded.
    const plan = { submissionId: draft.id, programmeName: draft.programme.name, needsReason: true, rows };
    const result = await applyCourseRowDelete(plan, actor.id, reason ?? null);
    console.log(`Removed ${result.deleted} rows from ${draft.programme.name}; each can be restored from the Archive.`);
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
