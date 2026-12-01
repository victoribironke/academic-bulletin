/**
 * Release R5 (Publication): is the site ready for Consolidation and Sign-off
 * and the whole-bulletin phases? Read-only: it never writes.
 *
 *   DATABASE_URL_FILE=<file holding the database URL> \
 *     npx tsx scripts/r5-readiness.ts [--report <file.md>]
 *
 * Checks, on the active cycle:
 * 1. The final sign-off's table exists (the R5 migration ran).
 * 2. Every programme has an active Head of Department and an active Dean to
 *    sign off its final text (May 18 to 19, 2027).
 * 3. The calendar has Phases 5 to 10 and the R5 checkpoints (content edit,
 *    final sign-off, Senate pack, proof rounds, Senate vote, digital release).
 * 4. Babcock Press and the Registry have people on the site (D8, D10; DEC15).
 * 5. Phase 5 has an owner (who approves for Senate).
 * The report names no one's email address.
 */
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const reportPath = (() => {
  const index = args.indexOf("--report");
  return index >= 0 ? args[index + 1] : undefined;
})();
const databaseUrl = (process.env.DATABASE_URL_FILE ? readFileSync(process.env.DATABASE_URL_FILE, "utf8") : (process.env.DATABASE_URL ?? "")).trim();
if (!databaseUrl) {
  console.error("Set DATABASE_URL_FILE (or DATABASE_URL).");
  process.exit(1);
}
process.env.DATABASE_URL = databaseUrl;
const host = new URL(databaseUrl).hostname;

type Result = { check: string; outcome: "PASS" | "FAIL" | "WAITS ON DAP"; detail: string };
const CHECKPOINTS = ["CONTENT_EDIT", "CONTENT_SIGNOFF", "SENATE_PACK", "PRESS_PROOF_1", "PRESS_PROOF_2", "SENATE_VOTE", "DIGITAL_RELEASE"];

async function main() {
  const { default: prisma } = await import("../lib/prisma");
  const { loadPhaseOwners } = await import("../lib/submissions/phase-owners");
  const results: Result[] = [];
  try {
    const table = await prisma.$queryRaw<{ found: string | null }[]>`select to_regclass('public.programme_sign_offs')::text as found`;
    results.push({
      check: "The final sign-off's table exists",
      outcome: table[0]?.found ? "PASS" : "FAIL",
      detail: table[0]?.found ? "programme_sign_offs" : "Run prisma/migrations/20261201090000_r5_final_sign_off first",
    });

    const cycle = await prisma.reviewCycle.findFirst({
      where: { isActive: true, archivedAt: null },
      orderBy: { startedAt: "desc" },
      select: {
        id: true,
        name: true,
        phases: { where: { phase: { gte: 5 } }, select: { phase: true, name: true, dueAt: true, baselineDueAt: true } },
        checkpoints: { select: { code: true, dueAt: true } },
      },
    });
    if (!cycle) throw new Error(`No active cycle on ${host}.`);

    // 2: a Head and a Dean for every programme.
    const drafts = await prisma.submission.findMany({
      where: { cycleId: cycle.id },
      select: { programme: { select: { name: true, departmentId: true, department: { select: { name: true, schoolId: true, school: { select: { name: true } } } } } } },
      orderBy: { programme: { name: "asc" } },
    });
    const signers = await prisma.user.findMany({ where: { isActive: true, role: { in: ["HOD", "DEAN"] } }, select: { role: true, departmentId: true, schoolId: true } });
    const noHead = new Set<string>();
    const noDean = new Set<string>();
    for (const draft of drafts) {
      if (!signers.some((person) => person.role === "HOD" && person.departmentId === draft.programme.departmentId)) noHead.add(draft.programme.department.name);
      if (!signers.some((person) => person.role === "DEAN" && person.schoolId === draft.programme.department.schoolId)) noDean.add(draft.programme.department.school.name);
    }
    results.push({
      check: "Every programme has a Head of Department and a Dean to sign off its final text",
      outcome: noHead.size || noDean.size ? "FAIL" : "PASS",
      detail:
        noHead.size || noDean.size
          ? [noHead.size ? `No active Head: ${[...noHead].join(", ")}` : "", noDean.size ? `No active Dean: ${[...noDean].join(", ")}` : ""].filter(Boolean).join("; ")
          : `${drafts.length} programmes`,
    });

    // 3: the calendar from Phase 5 on.
    const key = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
    const phases = [5, 6, 7, 8, 9, 10].map((no) => cycle.phases.find((row) => row.phase === no));
    const missingCheckpoints = CHECKPOINTS.filter((code) => !cycle.checkpoints.some((row) => row.code === code));
    results.push({
      check: "The calendar has Phases 5 to 10 and the R5 checkpoints",
      outcome: phases.every(Boolean) && missingCheckpoints.length === 0 ? "PASS" : "FAIL",
      detail: [
        phases.map((row, index) => (row ? `${row.phase} due ${key(row.dueAt) ?? `${key(row.baselineDueAt)} (re-planned from the Senate vote)`}` : `${index + 5} missing`)).join("; "),
        missingCheckpoints.length ? `missing checkpoints: ${missingCheckpoints.join(", ")}` : `checkpoints: ${CHECKPOINTS.map((code) => `${code} ${key(cycle.checkpoints.find((row) => row.code === code)!.dueAt)}`).join(", ")}`,
      ].join(". "),
    });

    // 4: Babcock Press and the Registry.
    const desks = await prisma.user.findMany({
      where: { isActive: true, role: { in: ["PRESS", "REGISTRY"] } },
      select: { role: true, title: true, firstName: true, lastName: true, firstSignInAt: true, lastActiveAt: true },
    });
    for (const role of ["PRESS", "REGISTRY"] as const) {
      const people = desks.filter((person) => person.role === role);
      results.push({
        check: role === "PRESS" ? "Babcock Press has people on the site (D8, DEC15)" : "The Registry has someone on the site (D10)",
        outcome: people.length ? "PASS" : "WAITS ON DAP",
        detail: people.length
          ? people.map((person) => `${[person.title, person.firstName, person.lastName].filter(Boolean).join(" ")}${person.firstSignInAt || person.lastActiveAt ? "" : " (not signed in yet)"}`).join(", ")
          : "Nobody yet: DAP names them (needed by May 21, 2027)",
      });
    }

    // 5: who approves for Senate.
    const owners = (await loadPhaseOwners()).filter((owner) => owner.phase === 5).map((owner) => owner.role ?? "a named person");
    results.push({ check: "Phase 5 has an owner", outcome: owners.length ? "PASS" : "FAIL", detail: owners.join(", ") || "none" });

    const report = [
      `# R5 readiness: ${host.startsWith("autorack") ? "live site" : host.startsWith("roundhouse") ? "test site" : host}`,
      "",
      `Cycle: ${cycle.name}. ${drafts.length} programmes.`,
      "",
      "| Check | Result | Detail |",
      "|---|---|---|",
      ...results.map((row) => `| ${row.check} | ${row.outcome} | ${row.detail.replace(/\|/g, "/")} |`),
      "",
    ].join("\n");
    console.log(report);
    if (reportPath) writeFileSync(reportPath, report);
    if (results.some((row) => row.outcome === "FAIL")) process.exitCode = 2;
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
