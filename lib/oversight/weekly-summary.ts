/**
 * Task L2: a weekly summary for the Deputy Director (who handles the AVP's
 * tasks), sent every Monday at the morning
 * run, from the control tower's figures. Who gets it is a setting DAP
 * changes on the control tower (babcock.edu.ng addresses only, kept out of
 * the code); with nobody set, nothing is sent. One summary per week.
 */
import prisma from "@/lib/prisma";
import { DEADLINE_STATUS_LABELS } from "@/lib/calendar/countdown";
import { dateKeyAt, formatLongDate, weekdayOf } from "@/lib/calendar/dates";
import { isEmailConfigured, sendEmail } from "@/lib/email/resend";
import { renderEmail } from "@/lib/email/notifications";
import { getSiteUrl } from "@/lib/site-url";
import { controlTower, currentPhaseLine, type ControlTower } from "@/lib/oversight/control-tower";

export const SUMMARY_RECIPIENTS_KEY = "weeklySummaryRecipients";
export const MAX_RECIPIENTS = 10;

/** The summary's recipients, as DAP set them. */
export async function summaryRecipients(): Promise<string[]> {
  const row = await prisma.appSetting.findUnique({ where: { key: SUMMARY_RECIPIENTS_KEY } });
  return Array.isArray(row?.value) ? (row.value as unknown[]).filter((item): item is string => typeof item === "string") : [];
}

/** Reads a list of babcock.edu.ng addresses; returns them or the message to show. */
export function readRecipients(value: unknown): { ok: true; emails: string[] } | { ok: false; message: string } {
  if (!Array.isArray(value)) return { ok: false, message: "List the email addresses." };
  const emails = [...new Set(value.map((item) => (typeof item === "string" ? item.trim().toLowerCase() : "")).filter(Boolean))];
  if (emails.length > MAX_RECIPIENTS) return { ok: false, message: `At most ${MAX_RECIPIENTS} people.` };
  const wrong = emails.filter((email) => !/^[a-z0-9._%+-]+@babcock\.edu\.ng$/.test(email));
  if (wrong.length) return { ok: false, message: `Use babcock.edu.ng addresses only: ${wrong.join(", ")}.` };
  return { ok: true, emails };
}

/** The Monday of the week a moment falls in (Lagos), as YYYY-MM-DD. */
export function weekOf(now: Date): string {
  let key = dateKeyAt(now);
  for (let guard = 0; guard < 7 && weekdayOf(key) !== "MON"; guard += 1) {
    const [y, m, d] = key.split("-").map(Number);
    key = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  }
  return key;
}

/** The summary's lines, as label and value. */
export function summaryDetails(tower: ControlTower): Array<[string, string]> {
  const desks = tower.desks.counts;
  const graceChecked = tower.grace.reduce((sum, row) => sum + row.checked, 0);
  const gracePassed = tower.grace.reduce((sum, row) => sum + row.passed, 0);
  return [
    ["Where the cycle is", currentPhaseLine(tower)],
    [
      "Heads of Department's desks",
      (["OVERDUE", "AT_RISK", "KEEP_AN_EYE", "ON_TRACK"] as const).map((status) => `${desks[status]} ${DEADLINE_STATUS_LABELS[status].toLowerCase()}`).join(", "),
    ],
    [
      "DAP officers' vetting queues",
      tower.officers.length
        ? `${tower.officers.reduce((sum, row) => sum + row.waiting, 0)} programmes waiting; ${tower.officers
            .map((row) => `${row.name}: ${row.waiting} waiting, ${row.label.toLowerCase()}`)
            .join("; ")}`
        : "No programme has reached vetting yet",
    ],
    ["Missed checkpoints", `${tower.missedCheckpoints.length} programme${tower.missedCheckpoints.length === 1 ? "" : "s"}`],
    ["Drafts untouched for 7 days or more", String(tower.untouched.length)],
    ["Never signed in", `${tower.neverSignedIn.length} ${tower.neverSignedIn.length === 1 ? "person" : "people"}`],
    ["GRACE pass rate", graceChecked ? `${Math.round((gracePassed / graceChecked) * 100)}% of ${graceChecked} checked descriptions` : "No descriptions checked yet"],
    [
      "Ask DAP",
      `${tower.askDap.open} open, ${tower.askDap.overdue} past one working day${tower.askDap.medianReplyHours !== null ? `; typical reply ${tower.askDap.medianReplyHours} hours` : ""}`,
    ],
    ["Reminder agent (14 days)", Object.entries(tower.agent.byStatus).map(([status, count]) => `${count} ${status.toLowerCase()}`).join(", ") || "No messages"],
  ];
}

/**
 * Sends this week's summary when it is due: on a Monday (or with force),
 * once per week, to the recipients DAP set.
 */
export async function sendWeeklySummary(now: Date, options: { force?: boolean } = {}): Promise<{ sent: number; recipients: number; skipped?: string }> {
  if (!options.force && weekdayOf(dateKeyAt(now)) !== "MON") return { sent: 0, recipients: 0, skipped: "not Monday" };
  const week = weekOf(now);
  const already = await prisma.weeklySummary.findUnique({ where: { weekOf: new Date(`${week}T00:00:00.000Z`) } });
  if (already && !options.force) return { sent: 0, recipients: 0, skipped: "already sent this week" };
  const recipients = await summaryRecipients();
  if (recipients.length === 0) return { sent: 0, recipients: 0, skipped: "nobody to send it to" };
  if (!isEmailConfigured()) return { sent: 0, recipients: recipients.length, skipped: "email isn't set up" };

  const tower = await controlTower(now);
  const content = renderEmail({
    heading: `Academic bulletin: the week of ${formatLongDate(week)}`,
    intro: `Where the 2027-2031 bulletin review stands${tower.cycle ? ` (${tower.cycle.name})` : ""}, from the control tower.`,
    details: summaryDetails(tower),
    link: `${getSiteUrl()}/control-tower`,
    linkLabel: "Open the control tower",
  });
  let sent = 0;
  for (const email of recipients) {
    if (await sendEmail({ to: [email], subject: `Bulletin review: week of ${formatLongDate(week)}`, ...content })) sent += 1;
  }
  await prisma.weeklySummary.upsert({
    where: { weekOf: new Date(`${week}T00:00:00.000Z`) },
    create: { weekOf: new Date(`${week}T00:00:00.000Z`), recipients: recipients.length, sent },
    update: { sentAt: new Date(), recipients: recipients.length, sent },
  });
  return { sent, recipients: recipients.length };
}
