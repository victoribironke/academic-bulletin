/**
 * Release R4 (DAP Vetting): is the site ready for programmes to reach
 * Academic Planning Vetting? Read-only: it never writes.
 *
 *   DATABASE_URL_FILE=<file holding the database URL> \
 *     npx tsx scripts/r4-readiness.ts [--report <file.md>]
 *
 * Checks, on the active cycle:
 * 1. Every programme with a draft has a DAP officer to receive it at vetting
 *    (the one named for it, else its school's), as N1 assigns on arrival.
 * 2. Each officer's load, whether their account is active, and whether they
 *    have signed in (an officer who never has cannot vet).
 * 3. The calendar has Academic Planning Vetting and Departmental Revision with
 *    their dates (section 4.6), so the desks count down correctly.
 * 4. Phases 3 and 4 have owners (who may act on them, task D4).
 * The report names people but holds no email addresses.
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

type Result = { check: string; outcome: "PASS" | "FAIL"; detail: string };

async function main() {
  const { default: prisma } = await import("../lib/prisma");
  const { officerForProgramme } = await import("../lib/people/officers");
  const { loadPhaseOwners } = await import("../lib/submissions/phase-owners");
  const results: Result[] = [];
  const lines: string[] = [];
  try {
    const cycle = await prisma.reviewCycle.findFirst({
      where: { isActive: true, archivedAt: null },
      orderBy: { startedAt: "desc" },
      select: { id: true, name: true, phases: { where: { phase: { in: [3, 4] } }, select: { phase: true, name: true, opensAt: true, formalOpensAt: true, dueAt: true } } },
    });
    if (!cycle) throw new Error(`No active cycle on ${host}.`);
    const drafts = await prisma.submission.findMany({
      where: { cycleId: cycle.id },
      select: { programmeId: true, currentPhase: true, programme: { select: { name: true, department: { select: { school: { select: { name: true } } } } } } },
      orderBy: { programme: { name: "asc" } },
    });

    // 1 and 2: an officer for every programme, and each officer's load.
    const load = new Map<string, { name: string; programmes: string[] }>();
    const missing: string[] = [];
    for (const draft of drafts) {
      const officer = await officerForProgramme(draft.programmeId);
      if (!officer) {
        missing.push(`${draft.programme.name} (${draft.programme.department.school.name})`);
        continue;
      }
      const entry = load.get(officer.id) ?? { name: officer.name, programmes: [] };
      entry.programmes.push(draft.programme.name);
      load.set(officer.id, entry);
    }
    results.push({
      check: "Every programme has a DAP officer to receive it at vetting",
      outcome: missing.length ? "FAIL" : "PASS",
      detail: missing.length ? `${missing.length} without one: ${missing.join("; ")}` : `${drafts.length} programmes, ${load.size} officers`,
    });
    const people = await prisma.user.findMany({
      where: { id: { in: [...load.keys()] } },
      select: { id: true, isActive: true, firstSignInAt: true, lastActiveAt: true, role: true },
    });
    const neverIn = people.filter((person) => !person.firstSignInAt && !person.lastActiveAt);
    results.push({
      check: "Every officer's account is active and has signed in",
      outcome: people.every((person) => person.isActive) && neverIn.length === 0 ? "PASS" : "FAIL",
      detail: neverIn.length ? `Never signed in: ${neverIn.map((person) => load.get(person.id)?.name).join(", ")}` : `${people.length} officers, all signed in`,
    });
    lines.push("| Officer | Programmes | Signed in |", "|---|---|---|");
    for (const [id, entry] of [...load].sort((a, b) => b[1].programmes.length - a[1].programmes.length)) {
      const person = people.find((row) => row.id === id);
      lines.push(`| ${entry.name}${person?.role === "SUPER_ADMIN" ? " (Super Administrator)" : ""} | ${entry.programmes.length} | ${person?.lastActiveAt || person?.firstSignInAt ? "yes" : "not yet"} |`);
    }

    // 3: the calendar's Phase 3 and 4.
    const key = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : "none");
    const phase = (no: number) => cycle.phases.find((row) => row.phase === no);
    const three = phase(3);
    const four = phase(4);
    const datesOk = three?.dueAt && four?.dueAt && key(three.dueAt) === "2027-03-25" && key(four.dueAt) === "2027-04-16";
    results.push({
      check: "The calendar has Academic Planning Vetting and Departmental Revision with the section 4.6 dates",
      outcome: datesOk ? "PASS" : "FAIL",
      detail: [three, four]
        .map((row, index) => (row ? `Phase ${row.phase} ${row.name}: opens ${key(row.opensAt)} (formally ${key(row.formalOpensAt)}), due ${key(row.dueAt)}` : `Phase ${index + 3} missing`))
        .join("; "),
    });

    // 4: who may act on Phases 3 and 4.
    const owners = await loadPhaseOwners();
    const ownersOf = (no: number) => owners.filter((owner) => owner.phase === no).map((owner) => owner.role ?? "a named person");
    results.push({
      check: "Phases 3 and 4 have owners",
      outcome: ownersOf(3).length && ownersOf(4).length ? "PASS" : "FAIL",
      detail: `Phase 3: ${ownersOf(3).join(", ") || "none"}; Phase 4: ${ownersOf(4).join(", ") || "none"}`,
    });

    const byPhase = drafts.reduce<Record<number, number>>((counts, draft) => ({ ...counts, [draft.currentPhase]: (counts[draft.currentPhase] ?? 0) + 1 }), {});
    const report = [
      `# R4 readiness: ${host.startsWith("autorack") ? "live site" : host.startsWith("roundhouse") ? "test site" : host}`,
      "",
      `Cycle: ${cycle.name}. Programmes by phase: ${Object.entries(byPhase).map(([no, count]) => `Phase ${no}: ${count}`).join(", ")}.`,
      "",
      "| Check | Result | Detail |",
      "|---|---|---|",
      ...results.map((row) => `| ${row.check} | ${row.outcome} | ${row.detail.replace(/\|/g, "/")} |`),
      "",
      "## Vetting load by officer",
      "",
      ...lines,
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
