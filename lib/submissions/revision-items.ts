/**
 * Task D7: a Dean's return creates revision items, each tied to a section and
 * field, with a turnaround for the Head of Department (3 working days by
 * default) shown as a small countdown. After DCP2 (Tuesday, March 23, 2027)
 * a Dean can return a programme only while DAP allows it, so every regular
 * turnaround ends by Tuesday, March 30, 2027, two working days before the Deans finish
 * (Good Friday and Easter Monday, March 26 and 29, are holidays; DAP, December 18, 2026).
 *
 * Revision items are comments of type REVISION: they show in the comments
 * view, count as open comments (V13) until the Head marks each one done, and
 * mark their section in the draft's list.
 */
import type { Prisma, SubmissionStatus, UserRole } from "@prisma/client";
import prisma from "@/lib/prisma";
import { recordActivity } from "@/lib/activity-log";
import { calendarNow } from "@/lib/clock";
import { loadActiveCycleCalendar, type CycleCalendar } from "@/lib/calendar/desk";
import {
  type DateKey,
  type WorkingCalendar,
  DEFAULT_WORKING_WEEK,
  addDays,
  dateKeyAt,
  deadlineInstant,
  formatLongDate,
  isWorkingDay,
} from "@/lib/calendar/dates";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import { bulletinContentHash, linkStateChangeToLedger } from "@/lib/submissions/ledger";
import { loadPhaseOwners } from "@/lib/submissions/phase-owners";
import { EDITION_FIRST_PHASE, getWorkflowAccess, readOverrideReason } from "@/lib/submissions/workflow";
import { takeSnapshot } from "@/lib/submissions/snapshots";

/** Default turnaround for the Head of Department, in working days. */
export const REVISION_TURNAROUND_WORKING_DAYS = 3;
/** The Dean's last day to send a programme back (section 4.3). */
export const LAST_RETURN_CHECKPOINT = "DCP2";
export const REVISION_ITEM_LIMITS = { maxItems: 30, field: 120, noteMin: 5, noteMax: 1000, remarks: 2000 } as const;
/** How long DAP's permission for a late return lasts. */
export const LATE_RETURN_WINDOW_DAYS = 7;
export const LATE_RETURN_REASON_LENGTH = { min: 20, max: 500 } as const;
/** Stage 3: the Super Administrator's written reason for reopening a Consolidated programme. */
export const LATE_REOPEN_REASON_LENGTH = { min: 20, max: 500 } as const;
/** A send-back's chosen due date can be at most this far ahead. */
const LONGEST_SEND_BACK_DAYS = 120;

export type RevisionItemInput = { section: string; field: string; note: string };

export class RevisionError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Reads and checks the items sent with a return; throws RevisionError. */
export function readRevisionItems(value: unknown): RevisionItemInput[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new RevisionError("Add at least one revision item: the section, the field and what should change.", 400, "REVISION_ITEMS_REQUIRED");
  }
  if (value.length > REVISION_ITEM_LIMITS.maxItems) {
    throw new RevisionError(`Send at most ${REVISION_ITEM_LIMITS.maxItems} revision items at once.`);
  }
  return value.map((raw, index) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const section = typeof item.section === "string" ? item.section.trim() : "";
    const field = typeof item.field === "string" ? item.field.replace(/\s+/g, " ").trim() : "";
    const note = typeof item.note === "string" ? item.note.trim() : "";
    const which = `Revision item ${index + 1}`;
    if (!(section in SECTION_TITLES)) throw new RevisionError(`${which}: choose the section it is about.`);
    if (!field) throw new RevisionError(`${which}: name the field, for example "Mission" or "COS 201 learning outcomes".`);
    if (field.length > REVISION_ITEM_LIMITS.field) throw new RevisionError(`${which}: keep the field name under ${REVISION_ITEM_LIMITS.field} characters.`);
    if (note.length < REVISION_ITEM_LIMITS.noteMin) throw new RevisionError(`${which}: say what should change.`);
    if (note.length > REVISION_ITEM_LIMITS.noteMax) throw new RevisionError(`${which}: keep it under ${REVISION_ITEM_LIMITS.noteMax} characters.`);
    return { section, field, note };
  });
}

/**
 * A due date chosen for a send-back (an officer at Consolidation, or the
 * Super Administrator): a working day after today and within four months.
 * Null when none was given; throws RevisionError when it can't be used.
 */
export function readChosenDueDate(value: unknown, now: Date, calendar: CycleCalendar | null, required = false): DateKey | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    if (required) throw new RevisionError("Choose the date it is due back.", 400, "DUE_DATE_REQUIRED");
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
    throw new RevisionError("Give the due date as a calendar date.");
  }
  const today = dateKeyAt(now);
  if (raw <= today) throw new RevisionError("The due date must be after today.");
  if (raw > addDays(today, LONGEST_SEND_BACK_DAYS)) throw new RevisionError("Choose a due date within four months.");
  if (!isWorkingDay(raw as DateKey, calendar?.calendar ?? WEEKDAYS_ONLY)) throw new RevisionError("Choose a working day for the due date.");
  return raw as DateKey;
}

const WEEKDAYS_ONLY: WorkingCalendar = { workingWeek: DEFAULT_WORKING_WEEK, holidays: [], breaks: [] };

/** The working day `days` working days after `from` (not counting `from` itself). */
export function addWorkingDays(from: DateKey, days: number, calendar: WorkingCalendar): DateKey {
  let key = from;
  let counted = 0;
  for (let guard = 0; counted < days && guard < 400; guard += 1) {
    key = addDays(key, 1);
    if (isWorkingDay(key, calendar)) counted += 1;
  }
  return key;
}

/** When a turnaround that starts now ends: the end of the due day, in Lagos. */
export function turnaroundDue(now: Date, calendar: CycleCalendar | null, days = REVISION_TURNAROUND_WORKING_DAYS) {
  const dueDate = addWorkingDays(dateKeyAt(now), days, calendar?.calendar ?? WEEKDAYS_ONLY);
  return { dueDate, dueAt: deadlineInstant(dueDate, calendar?.dueTime) };
}

/** DCP2's date in the active cycle, when the calendar has it. */
export function lastReturnDate(calendar: CycleCalendar | null): DateKey | null {
  return calendar?.checkpoints.find((checkpoint) => checkpoint.code === LAST_RETURN_CHECKPOINT)?.dueAt ?? null;
}

/** True while DAP's permission for a late return still holds. */
export function lateReturnAllowed(allowedAt: Date | null | undefined, now: Date): boolean {
  return Boolean(allowedAt && now.getTime() - allowedAt.getTime() <= LATE_RETURN_WINDOW_DAYS * 86_400_000);
}

/**
 * Whether a return at School Board Harmonisation is closed now: past the end
 * of DCP2 and without DAP's permission. Returns the message to show, or null.
 */
export function lateReturnBlock(input: {
  now: Date;
  calendar: CycleCalendar | null;
  lateReturnAllowedAt: Date | null | undefined;
}): string | null {
  const last = lastReturnDate(input.calendar);
  if (!last) return null;
  if (input.now.getTime() <= deadlineInstant(last, input.calendar?.dueTime).getTime()) return null;
  if (lateReturnAllowed(input.lateReturnAllowedAt, input.now)) return null;
  return `${formatLongDate(last)} (DCP2) was the last day to send a programme back to its Head of Department. Ask Academic Planning to allow a late return if this one must go back.`;
}

/** What the page needs to offer a Dean's return now. */
export async function returnRulesFor(submission: { lateReturnAllowedAt: Date | null }) {
  const [calendar, now] = await Promise.all([loadActiveCycleCalendar(), calendarNow()]);
  const { dueDate } = turnaroundDue(now, calendar);
  return {
    turnaroundDays: REVISION_TURNAROUND_WORKING_DAYS,
    dueDate,
    due: formatLongDate(dueDate),
    closed: lateReturnBlock({ now, calendar, lateReturnAllowedAt: submission.lateReturnAllowedAt }),
    lateReturnAllowed: lateReturnAllowed(submission.lateReturnAllowedAt, now),
  };
}

type Actor = { id: string; role: UserRole };

/** N2: DAP's revision items are due at the end of Departmental Revision (Thursday, April 29, 2027). */
export const REVISION_FALLBACK_WORKING_DAYS = 10;

export function departmentalRevisionDue(now: Date, calendar: CycleCalendar | null) {
  const phase = calendar?.phases.find((row) => row.phase === 4);
  if (phase?.dueAt && deadlineInstant(phase.dueAt, calendar?.dueTime).getTime() > now.getTime()) {
    return { dueDate: phase.dueAt, dueAt: deadlineInstant(phase.dueAt, calendar?.dueTime) };
  }
  return turnaroundDue(now, calendar, REVISION_FALLBACK_WORKING_DAYS);
}

type SendBackMode = "DEAN_RETURN" | "DAP_REVISION" | "LATE_REOPEN";

/**
 * Sends a programme back with revision items, each tied to a section and a
 * field:
 * - DEAN_RETURN (D7): from School Board Harmonisation to the department, with
 *   a 3-working-day turnaround; after DCP2 only with DAP's permission.
 * - DAP_REVISION (N2): Academic Planning's "Request revision" from Phases 3
 *   to 5 to Departmental Revision, due at the end of that phase, with the
 *   check report kept on the decision (N1).
 * - LATE_REOPEN (Stage 3): the Super Administrator alone reopens a
 *   Consolidated programme for a late need, with a written reason and a due
 *   date, before Senate's decision is recorded. It goes to Departmental
 *   Revision, then back to DAP to verify, and is consolidated again; the
 *   Senate pack, if locked, is unlocked to be locked again.
 * Each way the text as it stands is kept (N3), so the reviewer later sees
 * only what changed, and the department may change only the flagged sections
 * (lib/submissions/revision-scope.ts). The Dean's bulk return (L1) uses the
 * same. An officer sending a programme back from Consolidation may choose
 * the due date; otherwise it is the end of Departmental Revision, or ten
 * working days once that has passed.
 */
async function sendBackWithItems(
  user: Actor,
  submissionId: string,
  mode: SendBackMode,
  input: { items: unknown; remarks?: unknown; override?: unknown; checkReport?: Prisma.InputJsonValue | null; dueDate?: unknown; reason?: unknown },
) {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: {
      id: true,
      cycleId: true,
      currentPhase: true,
      status: true,
      lateReturnAllowedAt: true,
      programme: { select: { name: true } },
      cycle: { select: { archivedAt: true } },
    },
  });
  if (!submission) throw new RevisionError("That programme wasn't found.", 404);
  if (submission.cycle?.archivedAt) throw new RevisionError("This programme belongs to an archived cycle, so it can't change.", 409);
  const fromPhase = submission.currentPhase;
  if (mode === "DEAN_RETURN" && (fromPhase !== 2 || submission.status !== "IN_REVIEW")) {
    throw new RevisionError(`${submission.programme.name} isn't waiting at School Board Harmonisation.`, 409);
  }
  if (mode === "DAP_REVISION" && (fromPhase < 3 || fromPhase > 5 || submission.status !== "IN_REVIEW")) {
    throw new RevisionError(`${submission.programme.name} isn't waiting for Academic Planning.`, 409);
  }
  let reopenReason: string | null = null;
  let edition: { id: string; senatePackLockedAt: Date | null } | null = null;
  if (mode === "LATE_REOPEN") {
    if (user.role !== "SUPER_ADMIN") throw new RevisionError("Only the Super Administrator can reopen a Consolidated programme.", 403);
    if (submission.status !== "APPROVED" || fromPhase < EDITION_FIRST_PHASE) {
      throw new RevisionError(`${submission.programme.name} isn't Consolidated, so there is nothing to reopen; DAP can request revision instead.`, 409);
    }
    const found = submission.cycleId
      ? await prisma.bulletinEdition.findFirst({
          where: { cycleId: submission.cycleId },
          select: { id: true, senatePackLockedAt: true, senateRecordedAt: true },
        })
      : null;
    if (found?.senateRecordedAt) {
      throw new RevisionError("Senate's decision is recorded, so programmes can't be reopened now. Changes go through DAP as errata on the Bulletin Edition.", 409, "SENATE_RECORDED");
    }
    edition = found ? { id: found.id, senatePackLockedAt: found.senatePackLockedAt } : null;
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (reason.length < LATE_REOPEN_REASON_LENGTH.min) {
      throw new RevisionError(`Say why it must be reopened, in at least ${LATE_REOPEN_REASON_LENGTH.min} characters; the reason is kept on the programme and in the Activity Log.`, 400, "REOPEN_REASON_REQUIRED");
    }
    if (reason.length > LATE_REOPEN_REASON_LENGTH.max) throw new RevisionError(`Keep the reason under ${LATE_REOPEN_REASON_LENGTH.max} characters.`);
    reopenReason = reason;
  }
  const action = mode === "DEAN_RETURN" ? "RETURN" : mode === "LATE_REOPEN" ? "REOPEN" : "REJECT";

  const access =
    mode === "LATE_REOPEN"
      ? { actions: ["REOPEN"], viaOverride: false }
      : getWorkflowAccess({
          role: user.role,
          userId: user.id,
          currentPhase: fromPhase,
          currentStatus: submission.status as SubmissionStatus,
          owners: await loadPhaseOwners(),
        });
  if (!(access.actions as string[]).includes(action)) {
    throw new RevisionError("This action is not available to your role at the current phase.", 403);
  }
  let phaseOverride: { reason: string; role: string } | null = null;
  if (access.viaOverride) {
    const override = readOverrideReason(input.override);
    if (!override.ok) throw new RevisionError(override.message, 403, "OVERRIDE_REASON_REQUIRED");
    phaseOverride = { reason: override.reason, role: user.role };
  }

  const items = readRevisionItems(input.items);
  const remarks = typeof input.remarks === "string" ? input.remarks.trim().slice(0, REVISION_ITEM_LIMITS.remarks) : "";

  const [calendar, now] = await Promise.all([loadActiveCycleCalendar(), calendarNow()]);
  if (mode === "DEAN_RETURN") {
    const closed = lateReturnBlock({ now, calendar, lateReturnAllowedAt: submission.lateReturnAllowedAt });
    if (closed) throw new RevisionError(closed, 409, "LAST_RETURN_DAY_PASSED");
  }
  // The due date: the Dean's three working days; one chosen at Consolidation
  // or for a reopening; otherwise the end of Departmental Revision.
  const chosen =
    mode === "LATE_REOPEN"
      ? readChosenDueDate(input.dueDate, now, calendar, true)
      : mode === "DAP_REVISION" && fromPhase === 5
        ? readChosenDueDate(input.dueDate, now, calendar)
        : null;
  const { dueDate, dueAt } = chosen
    ? { dueDate: chosen, dueAt: deadlineInstant(chosen, calendar?.dueTime) }
    : mode === "DEAN_RETURN"
      ? turnaroundDue(now, calendar)
      : departmentalRevisionDue(now, calendar);
  const toPhase = mode === "DEAN_RETURN" ? 1 : 4;
  const listed = items.map((item) => `${SECTION_TITLES[item.section]}, ${item.field}: ${item.note}`).join("\n");
  const summary = (reopenReason ? `Reopened for a late need: ${reopenReason}${remarks ? `\n${remarks}` : ""}` : remarks || listed).slice(
    0,
    REVISION_ITEM_LIMITS.remarks,
  );

  return prisma.$transaction(async (tx) => {
    const transition = await tx.phaseTransition.create({
      data: {
        submissionId,
        fromPhase,
        toPhase,
        action,
        remarks: summary,
        actorRole: user.role,
        contentHash: await bulletinContentHash(tx, submissionId),
        ...(phaseOverride && { phaseOverride }),
        ...(input.checkReport && { checkReport: input.checkReport }),
        dueAt: new Date(`${dueDate}T00:00:00.000Z`),
        performedById: user.id,
      },
    });
    await linkStateChangeToLedger(tx, transition.id);
    await tx.submission.update({
      where: { id: submissionId },
      data: {
        currentPhase: toPhase,
        status: "CORRECTIONS_REQUIRED",
        // A late return uses up DAP's permission.
        ...(mode === "DEAN_RETURN" && { lateReturnAllowedAt: null, lateReturnAllowedById: null, lateReturnReason: null }),
        ...(mode === "LATE_REOPEN" && { approvedAt: null }),
      },
    });
    // The locked Senate pack no longer matches: DAP locks it again once the
    // programme is Consolidated again (as for Senate's referral).
    if (mode === "LATE_REOPEN" && edition?.senatePackLockedAt) {
      await tx.bulletinEdition.update({
        where: { id: edition.id },
        data: { senatePackVersionId: null, senatePackLockedAt: null, senatePackLockedById: null, registryReceivedAt: null, registryReceivedById: null },
      });
    }
    await tx.comment.createMany({
      data: items.map((item) => ({
        submissionId,
        authorId: user.id,
        phase: fromPhase,
        type: "REVISION" as const,
        section: item.section,
        field: item.field,
        content: item.note,
        dueAt,
        transitionId: transition.id,
      })),
    });
    // N3: the text as it stands, to compare the resubmission with.
    await takeSnapshot(tx, submissionId, transition.id);
    const verb = mode === "DEAN_RETURN" ? "Returned" : mode === "LATE_REOPEN" ? "Reopened" : "Requested revision of";
    await recordActivity(
      {
        actorId: user.id,
        action: `SUBMISSION_${action}`,
        entityType: "SUBMISSION",
        entityId: submissionId,
        description: [
          `${verb} ${submission.programme.name} with ${items.length} revision item${items.length === 1 ? "" : "s"}, due ${formatLongDate(dueDate)}.`,
          reopenReason ? `Reason: ${reopenReason}` : "",
          mode === "LATE_REOPEN" && edition?.senatePackLockedAt ? "The Senate pack was unlocked, to be locked again once the programme is Consolidated." : "",
          phaseOverride ? `Phase override: acted on Phase ${fromPhase}, which the ${phaseOverride.role.replaceAll("_", " ").toLowerCase()} role does not own. Reason: ${phaseOverride.reason}` : "",
        ]
          .filter(Boolean)
          .join(" "),
        metadata: {
          transitionId: transition.id,
          fromPhase,
          toPhase,
          status: "CORRECTIONS_REQUIRED",
          revisionItems: items.length,
          dueDate,
          ...(remarks && { remarks }),
          ...(reopenReason && { reason: reopenReason, flagged: true }),
          ...(phaseOverride && { phaseOverride, flagged: true }),
        } as Prisma.InputJsonValue,
      },
      tx,
    );
    return { transitionId: transition.id, items: items.length, dueDate, programme: submission.programme.name };
  });
}

/** N2: what the page needs to offer Academic Planning's "Request revision". */
export async function requestRulesFor() {
  const [calendar, now] = await Promise.all([loadActiveCycleCalendar(), calendarNow()]);
  const { dueDate } = departmentalRevisionDue(now, calendar);
  return { dueDate, due: formatLongDate(dueDate) };
}

/** D7: the Dean returns a programme from School Board Harmonisation. */
export function returnWithRevisionItems(user: Actor, submissionId: string, input: { items: unknown; remarks?: unknown; override?: unknown }) {
  return sendBackWithItems(user, submissionId, "DEAN_RETURN", input);
}

/** N2: Academic Planning requests revision (Phases 3 to 5 to Departmental Revision). */
export function requestRevisionWithItems(
  user: Actor,
  submissionId: string,
  input: { items: unknown; remarks?: unknown; override?: unknown; checkReport?: Prisma.InputJsonValue | null; dueDate?: unknown },
) {
  return sendBackWithItems(user, submissionId, "DAP_REVISION", input);
}

/** Stage 3: the Super Administrator reopens a Consolidated programme for a late need. */
export function reopenForLateNeed(user: Actor, submissionId: string, input: { items: unknown; reason: unknown; dueDate: unknown; remarks?: unknown }) {
  return sendBackWithItems(user, submissionId, "LATE_REOPEN", input);
}

/** Open revision items, soonest due first, for a Head's desk or a page. */
export async function openRevisionItems(where: Prisma.CommentWhereInput) {
  return prisma.comment.findMany({
    where: { ...where, type: "REVISION", status: "OPEN" },
    orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      section: true,
      field: true,
      content: true,
      dueAt: true,
      submissionId: true,
      submission: { select: { programme: { select: { name: true } } } },
    },
  });
}
