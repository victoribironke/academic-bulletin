/**
 * Release R5: the final sign-off by Heads of Department and Deans in
 * Consolidation and Sign-off (Phase 5; work order sections 4.3 and 7.1).
 *
 * - The window opens on the first working day after DAP's content edit
 *   (checkpoint CONTENT_EDIT, Friday, May 14, 2027, so Tuesday, May 18 with
 *   Eid al-Adha on the Monday) and is due on CONTENT_SIGNOFF (Wednesday,
 *   May 19, 2027). A late sign-off still counts until DAP approves.
 * - The programme's Head of Department and its school's Dean each confirm the
 *   final text. The sign-off keeps the text's fingerprint: if the text
 *   changes afterwards, it no longer counts and they sign again.
 * - Approve for Senate needs both, or a reason from Academic Planning, kept
 *   with the decision.
 */
import type { UserRole } from "@prisma/client";
import prisma from "@/lib/prisma";
import { recordActivity } from "@/lib/activity-log";
import { calendarNow } from "@/lib/clock";
import { type CycleCalendar, loadActiveCycleCalendar } from "@/lib/calendar/desk";
import { type DateKey, addDays, dateKeyAt, formatLongDate, isWorkingDay } from "@/lib/calendar/dates";
import { bulletinContentHash } from "@/lib/submissions/ledger";
import { sendEmail } from "@/lib/email/resend";
import { SHELL_END, SHELL_START, escapeHtml } from "@/lib/email/notifications";
import { getSiteUrl } from "@/lib/site-url";
import { CONSOLIDATION_PHASE } from "@/lib/submissions/workflow";

export const SIGN_OFF_CHECKPOINT = "CONTENT_SIGNOFF";
const CONTENT_EDIT_CHECKPOINT = "CONTENT_EDIT";
export const SIGN_OFF_OVERRIDE_MIN = 20;
export const SIGN_OFF_NOTE_MAX = 500;

export type SignOffRole = "HOD" | "DEAN";
export const SIGN_OFF_ROLES: SignOffRole[] = ["HOD", "DEAN"];
export const SIGN_OFF_ROLE_LABELS: Record<SignOffRole, string> = { HOD: "Head of Department", DEAN: "Dean" };

export class SignOffError extends Error {
  constructor(message: string, public status = 400, public code?: string) {
    super(message);
  }
}

/** When the final sign-off opens and when it is due, from the cycle's calendar. */
export function signOffWindow(calendar: CycleCalendar): { opensOn: DateKey; dueOn: DateKey } | null {
  const due = calendar.checkpoints.find((checkpoint) => checkpoint.code === SIGN_OFF_CHECKPOINT);
  if (!due) return null;
  const edit = calendar.checkpoints.find((checkpoint) => checkpoint.code === CONTENT_EDIT_CHECKPOINT);
  let opensOn = due.dueAt;
  if (edit && edit.dueAt < due.dueAt) {
    opensOn = addDays(edit.dueAt, 1);
    // The first working day after the content edit (never after the due date).
    while (!isWorkingDay(opensOn, calendar.calendar) && opensOn < due.dueAt) opensOn = addDays(opensOn, 1);
  }
  return { opensOn, dueOn: due.dueAt };
}

export type SignOffEntry = {
  role: SignOffRole;
  label: string;
  /** Who signed (the latest sign-off for the role), when, and whether the text is still the one signed. */
  signed: { name: string; signedAt: string; current: boolean; note: string | null } | null;
};

const fullName = (person: { title: string | null; firstName: string; lastName: string }) =>
  [person.title, person.firstName, person.lastName].filter(Boolean).join(" ");

/** The latest sign-off for each role, checked against the text as it is now. */
export async function signOffState(submissionId: string): Promise<{ hash: string; entries: SignOffEntry[]; missing: SignOffRole[] }> {
  const [hash, rows] = await Promise.all([
    bulletinContentHash(prisma, submissionId),
    prisma.programmeSignOff.findMany({
      where: { submissionId },
      orderBy: { signedAt: "desc" },
      select: { role: true, contentHash: true, note: true, signedAt: true, user: { select: { title: true, firstName: true, lastName: true } } },
    }),
  ]);
  const entries = SIGN_OFF_ROLES.map((role) => {
    const latest = rows.find((row) => row.role === role);
    return {
      role,
      label: SIGN_OFF_ROLE_LABELS[role],
      signed: latest
        ? { name: fullName(latest.user), signedAt: latest.signedAt.toISOString(), current: latest.contentHash === hash, note: latest.note }
        : null,
    };
  });
  return { hash, entries, missing: entries.filter((entry) => !entry.signed?.current).map((entry) => entry.role) };
}

/** Whether this person signs for the programme: its department's Head, or its school's Dean. */
export async function signOffRoleFor(
  user: { id: string; role: UserRole; departmentId: string | null; schoolId: string | null },
  submissionId: string,
): Promise<SignOffRole | null> {
  if (user.role !== "HOD" && user.role !== "DEAN") return null;
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: { programme: { select: { departmentId: true, department: { select: { schoolId: true } } } } },
  });
  if (!submission) return null;
  if (user.role === "HOD" && user.departmentId === submission.programme.departmentId) return "HOD";
  if (user.role === "DEAN" && user.schoolId === submission.programme.department.schoolId) return "DEAN";
  return null;
}

export type SignOffView = {
  window: { opensOn: string; dueOn: string; open: boolean; opens: string; due: string } | null;
  entries: SignOffEntry[];
  missing: SignOffRole[];
  /** The role this person signs for, when they may sign now. */
  canSign: SignOffRole | null;
  /** Why they can't sign now, when they would sign for the programme. */
  notYet: string | null;
};

/** What the sign-off card shows this person. */
export async function signOffView(
  user: { id: string; role: UserRole; departmentId: string | null; schoolId: string | null },
  submissionId: string,
): Promise<SignOffView> {
  const [calendar, now, submission, role] = await Promise.all([
    loadActiveCycleCalendar(),
    calendarNow(),
    prisma.submission.findUnique({ where: { id: submissionId }, select: { currentPhase: true, status: true } }),
    signOffRoleFor(user, submissionId),
  ]);
  const state = await signOffState(submissionId);
  const window = calendar ? signOffWindow(calendar) : null;
  const today = dateKeyAt(now);
  const open = Boolean(window && today >= window.opensOn);
  const inPhase = submission?.currentPhase === CONSOLIDATION_PHASE && submission.status === "IN_REVIEW";
  const notYet = !role
    ? null
    : !inPhase
      ? "The final sign-off is for programmes in Consolidation and Sign-off."
      : !window
        ? "The cycle's calendar has no final sign-off date."
        : !open
          ? `The final sign-off opens on ${formatLongDate(window.opensOn)}.`
          : null;
  return {
    window: window && {
      opensOn: window.opensOn,
      dueOn: window.dueOn,
      open,
      opens: formatLongDate(window.opensOn),
      due: formatLongDate(window.dueOn),
    },
    entries: state.entries,
    missing: state.missing,
    canSign: role && inPhase && open ? role : null,
    notYet,
  };
}

/** Records this person's sign-off of the programme's text as it is now. */
export async function signOff(
  user: { id: string; role: UserRole; departmentId: string | null; schoolId: string | null },
  submissionId: string,
  note: string | null,
) {
  const view = await signOffView(user, submissionId);
  const role = await signOffRoleFor(user, submissionId);
  if (!role) throw new SignOffError("Only the programme's Head of Department and its school's Dean sign off its final text.", 403);
  if (!view.canSign) throw new SignOffError(view.notYet ?? "The final sign-off isn't open for this programme.", 409, "SIGN_OFF_CLOSED");
  const text = note?.trim() || null;
  if (text && text.length > SIGN_OFF_NOTE_MAX) throw new SignOffError(`Keep the note under ${SIGN_OFF_NOTE_MAX} characters.`);
  const submission = await prisma.submission.findUniqueOrThrow({ where: { id: submissionId }, select: { programme: { select: { name: true } } } });
  await prisma.$transaction(async (tx) => {
    const contentHash = await bulletinContentHash(tx, submissionId);
    await tx.programmeSignOff.create({ data: { submissionId, role, userId: user.id, contentHash, note: text } });
    await recordActivity(
      {
        actorId: user.id,
        action: "FINAL_SIGN_OFF",
        entityType: "SUBMISSION",
        entityId: submissionId,
        description: `Signed off the final text of ${submission.programme.name} as ${SIGN_OFF_ROLE_LABELS[role]}.${text ? ` Note: ${text}` : ""}`,
        metadata: { role, contentHash },
      },
      tx,
    );
  });
  return signOffView(user, submissionId);
}

/**
 * The sign-off gate on Approve for Senate: the roles still missing (or signed
 * for an earlier text), and the record kept with the decision.
 */
export async function signOffGate(submissionId: string) {
  const state = await signOffState(submissionId);
  return {
    missing: state.missing,
    record: {
      contentHash: state.hash,
      signOffs: state.entries.map((entry) => ({ role: entry.role, signedBy: entry.signed?.name ?? null, signedAt: entry.signed?.signedAt ?? null, current: entry.signed?.current ?? false })),
    },
  };
}

/** "the Head of Department and the Dean", "the Dean". */
export const missingWords = (missing: SignOffRole[]) =>
  missing.map((role) => `the ${SIGN_OFF_ROLE_LABELS[role]}`).join(" and ");

/** The programmes waiting for this Head's or Dean's sign-off, once the window is open. */
export async function signOffsWaiting(
  user: { id: string; role: UserRole; departmentId: string | null; schoolId: string | null },
  now: Date,
): Promise<{ submissionId: string; programme: string; dueOn: DateKey; stale: boolean }[]> {
  if ((user.role !== "HOD" || !user.departmentId) && (user.role !== "DEAN" || !user.schoolId)) return [];
  const calendar = await loadActiveCycleCalendar();
  const window = calendar ? signOffWindow(calendar) : null;
  if (!calendar || !window || dateKeyAt(now) < window.opensOn) return [];
  const role: SignOffRole = user.role === "HOD" ? "HOD" : "DEAN";
  const drafts = await prisma.submission.findMany({
    where: {
      cycleId: calendar.cycleId,
      currentPhase: CONSOLIDATION_PHASE,
      status: "IN_REVIEW",
      programme: role === "HOD" ? { departmentId: user.departmentId! } : { department: { schoolId: user.schoolId! } },
    },
    select: { id: true, programme: { select: { name: true } } },
    orderBy: { programme: { name: "asc" } },
  });
  const waiting = [];
  for (const draft of drafts) {
    const state = await signOffState(draft.id);
    if (!state.missing.includes(role)) continue;
    const signed = state.entries.find((entry) => entry.role === role)?.signed;
    waiting.push({ submissionId: draft.id, programme: draft.programme.name, dueOn: window.dueOn, stale: Boolean(signed) });
  }
  return waiting;
}

/** The setting that marks the cycle's "Final sign-off is open" email as sent. */
const noticeKey = (cycleId: string) => `signOffOpenNotice:${cycleId}`;

/**
 * The work order's notifications table: "Final sign-off opens" to the Heads and Deans
 * whose programmes are in Consolidation and Sign-off, once, on the morning the
 * window opens (the daily job's 8:00 am run). Later arrivals see it on their desk.
 */
export async function sendSignOffOpenNotice(now: Date): Promise<{ sent: number; because: string | null }> {
  const calendar = await loadActiveCycleCalendar();
  const window = calendar ? signOffWindow(calendar) : null;
  if (!calendar || !window) return { sent: 0, because: "No final sign-off on the calendar." };
  if (dateKeyAt(now) < window.opensOn) return { sent: 0, because: `It opens on ${formatLongDate(window.opensOn)}.` };
  const key = noticeKey(calendar.cycleId);
  if (await prisma.appSetting.findUnique({ where: { key } })) return { sent: 0, because: "Already sent." };
  // Claim the notice first, so two runs never both send it.
  try {
    await prisma.appSetting.create({ data: { key, value: { startedAt: now.toISOString() } } });
  } catch {
    return { sent: 0, because: "Already sent." };
  }
  const drafts = await prisma.submission.findMany({
    where: { cycleId: calendar.cycleId, currentPhase: CONSOLIDATION_PHASE, status: "IN_REVIEW" },
    select: { id: true, programme: { select: { name: true, departmentId: true, department: { select: { schoolId: true } } } } },
    orderBy: { programme: { name: "asc" } },
  });
  const people = drafts.length
    ? await prisma.user.findMany({
        where: {
          isActive: true,
          OR: [
            { role: "HOD", departmentId: { in: [...new Set(drafts.map((draft) => draft.programme.departmentId))] } },
            { role: "DEAN", schoolId: { in: [...new Set(drafts.map((draft) => draft.programme.department.schoolId))] } },
          ],
        },
        select: { email: true, role: true, title: true, firstName: true, lastName: true, departmentId: true, schoolId: true },
      })
    : [];
  const site = getSiteUrl();
  let sent = 0;
  for (const person of people) {
    const own = drafts.filter((draft) =>
      person.role === "HOD" ? draft.programme.departmentId === person.departmentId : draft.programme.department.schoolId === person.schoolId,
    );
    if (own.length === 0) continue;
    const greeting = person.title ? `${person.title} ${person.lastName}` : `${person.firstName} ${person.lastName}`;
    const lines = [
      `Good morning, ${greeting}.`,
      `The final sign-off is open. Please read the final text of ${own.length === 1 ? "your programme" : `your ${own.length} programmes`} and confirm it for Senate by ${formatLongDate(window.dueOn)}. If anything is wrong, use Ask DAP on that section instead of signing.`,
      ...own.map((draft) => `${draft.programme.name}: ${site}/submissions/${draft.id}`),
      "Thank you for your work on the bulletin.\nDirectorate of Academic Planning",
    ];
    const html = `${SHELL_START}${lines
      .map((line) => `<p style="margin:0 0 12px;color:#334155;line-height:1.5">${escapeHtml(line).replace(/\n/g, "<br>").replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#003cbb">$1</a>')}</p>`)
      .join("")}${SHELL_END}`;
    const ok = await sendEmail({
      to: [person.email],
      subject: `Final sign-off is open: confirm the final text by ${formatLongDate(window.dueOn)}`,
      html,
      text: lines.join("\n\n"),
      fromName: "Academic Planning",
    }).catch(() => false);
    if (ok) sent += 1;
  }
  await prisma.appSetting.update({ where: { key }, data: { value: { sentAt: now.toISOString(), sent, programmes: drafts.length } } });
  await recordActivity({
    action: "SIGN_OFF_OPEN_NOTICE",
    entityType: "CYCLE",
    entityId: calendar.cycleId,
    description: `Told ${sent} Head${sent === 1 ? "" : "s"} of Department and Dean${sent === 1 ? "" : "s"} that the final sign-off is open (${drafts.length} programme${drafts.length === 1 ? "" : "s"} in Consolidation and Sign-off).`,
    metadata: { sent, programmes: drafts.length },
  });
  return { sent, because: null };
}
