/**
 * Sets a programme's length in years (W12, rule V21), with DAP's reason, in
 * the activity log (R1: Toxicology and Environmental Management to 5 years
 * from its handbook). The levels a draft runs, its General Education block
 * and check V21 follow programmes.duration.
 *
 *   DATABASE_URL_FILE=<file holding the database URL> \
 *     npx tsx scripts/set-programme-length.ts --programme <code> --years <n> \
 *       --reason "<why>" --by <admin email> [--confirm]
 *
 * A dry run unless --confirm; running it again changes nothing.
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const code = option("--programme")?.trim().toUpperCase();
const years = Number(option("--years"));
const reason = option("--reason")?.trim();
const by = option("--by")?.trim().toLowerCase();
const confirm = args.includes("--confirm");
if (!code || !Number.isInteger(years) || years < 1 || years > 7 || !reason || reason.length < 20 || !by) {
  console.error('Usage: npx tsx scripts/set-programme-length.ts --programme <code> --years <1-7> --reason "<at least 20 characters>" --by <admin email> [--confirm]');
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
  const { recordActivity } = await import("../lib/activity-log");
  try {
    const actor = await prisma.user.findUnique({ where: { email: by }, select: { id: true, role: true } });
    if (!actor || !["ADMIN", "SUPER_ADMIN"].includes(actor.role)) throw new Error(`${by} is not an Academic Planning admin on ${host}.`);
    const programme = await prisma.programme.findUnique({ where: { code }, select: { id: true, name: true, duration: true } });
    if (!programme) throw new Error(`No programme has the code ${code} on ${host}.`);
    console.log(JSON.stringify({ host, programme: code, name: programme.name, now: programme.duration, to: years }));
    if (programme.duration === years) {
      console.log("Already right: nothing to change.");
      return;
    }
    if (!confirm) {
      console.log("Dry run: nothing written. Pass --confirm to apply.");
      return;
    }
    await prisma.$transaction(async (tx) => {
      await tx.programme.update({ where: { id: programme.id }, data: { duration: years } });
      await recordActivity(
        {
          actorId: actor.id,
          action: "PROGRAMME_LENGTH_CHANGED",
          entityType: "PROGRAMME",
          entityId: programme.id,
          description: `${programme.name}: length ${programme.duration ?? "not set"} to ${years} years. ${reason}`.slice(0, 1000),
          metadata: { from: programme.duration, to: years, reason },
        },
        tx,
      );
    });
    console.log(`Applied: ${code} is now ${years} years.`);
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
