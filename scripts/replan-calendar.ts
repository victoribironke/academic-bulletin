/**
 * Moves a cycle's phase and checkpoint dates to the calendar file's, one at a
 * time, through the calendar screen's own edits (lib/calendar/edit.ts): each
 * change is in the activity log with its reason, and nobody is emailed.
 * Holidays, quiet periods, clinics and DAP's extensions are left alone, so it
 * is safer than reloading the whole calendar (scripts/load-calendar.ts).
 *
 *   DATABASE_URL_FILE=<file holding the database URL> \
 *     npx tsx scripts/replan-calendar.ts --cycle "<cycle name or id>" \
 *       --reason "<why, at least 10 characters>" --by <admin email> \
 *       [--file data/calendar/2027-2031.json] [--confirm]
 *
 * A dry run unless --confirm; running it again finds nothing to change.
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const cycleArg = option("--cycle")?.trim();
const reason = option("--reason")?.trim();
const by = option("--by")?.trim().toLowerCase();
const file = option("--file") ?? "data/calendar/2027-2031.json";
const confirm = args.includes("--confirm");
if (!cycleArg || !reason || reason.length < 10 || !by) {
  console.error('Usage: npx tsx scripts/replan-calendar.ts --cycle "<name or id>" --reason "<why>" --by <admin email> [--file <json>] [--confirm]');
  process.exit(1);
}
const databaseUrl = (process.env.DATABASE_URL_FILE ? readFileSync(process.env.DATABASE_URL_FILE, "utf8") : (process.env.DATABASE_URL ?? "")).trim();
if (!databaseUrl) {
  console.error("Set DATABASE_URL_FILE (or DATABASE_URL).");
  process.exit(1);
}
process.env.DATABASE_URL = databaseUrl;
const host = new URL(databaseUrl).hostname;

type FilePhase = { no: number; name: string; opensAt?: string; formalOpensAt?: string; dueAt?: string };
type FileCheckpoint = { code: string; dueAt: string };

async function main() {
  const { default: prisma } = await import("../lib/prisma");
  const { changeCheckpoint, changePhaseDates } = await import("../lib/calendar/edit");
  const { formatLongDate } = await import("../lib/calendar/dates");
  const settings = JSON.parse(readFileSync(file, "utf8")) as { phases: FilePhase[]; checkpoints: FileCheckpoint[] };
  const key = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
  const words = (date: string | null) => (date ? formatLongDate(date) : "none");
  try {
    const actor = await prisma.user.findUnique({ where: { email: by }, select: { id: true, role: true } });
    if (!actor || !["ADMIN", "SUPER_ADMIN"].includes(actor.role)) throw new Error(`${by} is not an Academic Planning admin on ${host}.`);
    const cycle = await prisma.reviewCycle.findFirst({
      where: { OR: [{ id: cycleArg }, { name: cycleArg }], archivedAt: null },
      select: { id: true, name: true, phases: true, checkpoints: true },
    });
    if (!cycle) throw new Error(`No cycle "${cycleArg}" on ${host}.`);

    const phaseChanges = settings.phases.flatMap((phase) => {
      const row = cycle.phases.find((item) => item.phase === phase.no);
      // Phases worked out from the Senate vote (7 and 8) have no dates of their own here.
      if (!row || !phase.dueAt) return [];
      const now = { opensAt: key(row.opensAt), formalOpensAt: key(row.formalOpensAt), dueAt: key(row.dueAt) };
      const want = { opensAt: phase.opensAt ?? null, formalOpensAt: phase.formalOpensAt ?? null, dueAt: phase.dueAt };
      if (now.opensAt === want.opensAt && now.formalOpensAt === want.formalOpensAt && now.dueAt === want.dueAt) return [];
      return [{ phase: phase.no, name: phase.name, now, want }];
    });
    const checkpointChanges = settings.checkpoints.flatMap((checkpoint) => {
      const row = cycle.checkpoints.find((item) => item.code === checkpoint.code);
      if (!row || key(row.dueAt) === checkpoint.dueAt) return [];
      return [{ code: checkpoint.code, name: row.name, now: key(row.dueAt), want: checkpoint.dueAt }];
    });

    console.log(`${host}: ${cycle.name}`);
    for (const change of phaseChanges) {
      console.log(
        `Phase ${change.phase} ${change.name}: opens ${words(change.now.opensAt)} -> ${words(change.want.opensAt)}; formally ${words(change.now.formalOpensAt)} -> ${words(change.want.formalOpensAt)}; due ${words(change.now.dueAt)} -> ${words(change.want.dueAt)}`,
      );
    }
    for (const change of checkpointChanges) console.log(`${change.code} ${change.name}: ${words(change.now)} -> ${words(change.want)}`);
    if (phaseChanges.length + checkpointChanges.length === 0) {
      console.log("Nothing to change.");
      return;
    }
    if (!confirm) {
      console.log("Dry run: nothing written. Pass --confirm to make these changes (each logged with the reason; nobody is emailed).");
      return;
    }
    for (const change of phaseChanges) {
      await changePhaseDates(cycle.id, change.phase, { opensAt: change.want.opensAt, formalOpensAt: change.want.formalOpensAt, dueAt: change.want.dueAt, reason, notify: false }, actor.id);
    }
    for (const change of checkpointChanges) {
      await changeCheckpoint(cycle.id, change.code, { dueAt: change.want, reason, notify: false }, actor.id);
    }
    console.log(`Changed ${phaseChanges.length} phases and ${checkpointChanges.length} checkpoints.`);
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
