/**
 * R1 (B18 and B6): Registry code corrections from a decisions file
 * (lib/courses/recode.ts): renames, draft rows moved to the right course,
 * and owners for courses that have none.
 *
 *   DATABASE_URL_FILE=<file holding the database URL> \
 *     npx tsx scripts/recode-courses.ts --plan <decisions.json> --by <admin email> \
 *       [--report <file.md>] [--confirm]
 *
 * The decisions file is { reason, renames: [{ from, to, owner? }],
 * relinks: [{ programme, from, to: { code, title, units, level, semester, owner } }],
 * owners: [{ code, owner }] }. Without --confirm it is a dry run that writes
 * the report and changes nothing. Running it again after it has been applied
 * finds nothing left to do. Run it on the test site first.
 */
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const planPath = option("--plan");
const by = option("--by")?.trim().toLowerCase();
const reportPath = option("--report");
const confirm = args.includes("--confirm");
if (!planPath || !by) {
  console.error("Usage: npx tsx scripts/recode-courses.ts --plan <decisions.json> --by <admin email> [--report <file.md>] [--confirm]");
  process.exit(1);
}

const databaseUrl = (process.env.DATABASE_URL_FILE
  ? readFileSync(process.env.DATABASE_URL_FILE, "utf8")
  : (process.env.DATABASE_URL ?? "")
).trim();
if (!databaseUrl) {
  console.error("Set DATABASE_URL_FILE (or DATABASE_URL).");
  process.exit(1);
}
process.env.DATABASE_URL = databaseUrl;
const host = new URL(databaseUrl).hostname;

async function main() {
  const { default: prisma } = await import("../lib/prisma");
  const { applyRecode, planRecode, recodeReport } = await import("../lib/courses/recode");
  const { courseCodeKey } = await import("../lib/courses/code-key");
  try {
    const actor = await prisma.user.findUnique({ where: { email: by }, select: { id: true, role: true } });
    if (!actor || !["ADMIN", "SUPER_ADMIN"].includes(actor.role)) {
      throw new Error(`${by} is not an Academic Planning admin on ${host}.`);
    }
    const input = JSON.parse(readFileSync(planPath!, "utf8"));
    // Already applied? A rename whose new code is taken by the same course, and a
    // relink whose rows already point at the new code, are left out.
    const pending = { ...input, renames: [] as typeof input.renames, relinks: [] as typeof input.relinks };
    for (const rename of input.renames ?? []) {
      const done = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM master_courses WHERE upper(regexp_replace(code, '[[:space:]-]+', '', 'g')) = ${courseCodeKey(rename.to)}`;
      const left = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM master_courses WHERE upper(regexp_replace(code, '[[:space:]-]+', '', 'g')) = ${courseCodeKey(rename.from)}`;
      if (done[0].n > 0 && left[0].n === 0) continue;
      pending.renames.push(rename);
    }
    for (const relink of input.relinks ?? []) {
      const rows = await prisma.course.count({
        where: { code: relink.from, submission: { programme: { code: relink.programme }, cycle: { isActive: true } } },
      });
      if (rows === 0) {
        const moved = await prisma.course.count({
          where: { code: relink.to.code, submission: { programme: { code: relink.programme }, cycle: { isActive: true } } },
        });
        if (moved > 0) continue;
      }
      pending.relinks.push(relink);
    }
    const plan = await planRecode(pending, prisma);
    const report = recodeReport(plan, `Registry code corrections (R1): ${confirm ? "applied" : "dry run"} on ${host}, ${new Date().toISOString()}`);
    if (reportPath) writeFileSync(reportPath, report);
    const rows = plan.relinks.reduce((sum, item) => sum + item.rows.length, 0);
    console.log(
      JSON.stringify({
        host,
        renames: plan.renames.length,
        relinks: plan.relinks.length,
        draftRowsToMove: rows,
        owners: plan.owners.length,
        alreadyDone: (input.renames?.length ?? 0) - pending.renames.length + (input.relinks?.length ?? 0) - pending.relinks.length,
        problems: plan.problems,
      }),
    );
    if (!confirm) {
      console.log("Dry run: nothing written. Pass --confirm to apply.");
      return;
    }
    if (plan.problems.length) throw new Error("Not applied: fix the problems first.");
    if (!plan.renames.length && !plan.relinks.length && !plan.owners.length) {
      console.log("Nothing left to do.");
      return;
    }
    console.log("Applied:", JSON.stringify(await applyRecode(prisma, plan, { actorId: actor.id })));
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
