/**
 * Whose deadline is whose (tasks C2, C3 and the basic "My desk" of T1).
 *
 * - A Head of Department or programme coordinator: Departmental Drafting
 *   (Phase 1) and its checkpoints, CP1 to CP4.
 * - A Dean: School Board Harmonisation (Phase 2) and its checkpoints, plus
 *   the deadline of each programme in the school.
 * - Academic Planning (admins): every phase, with dates and days left.
 *
 * Release R4 (section 7.1): a Head's desk also has Departmental Revision
 * (Phase 4), and a DAP officer's desk is Academic Planning Vetting (Phase 3).
 * The big number is the soonest deadline of a phase where the desk has work
 * now; with none, the desk's next deadline. DAP leadership (Super
 * Administrators) keeps every phase: the next one still to close.
 *
 * An extension for the person, their department or their programme always
 * takes precedence over the cycle's date.
 */
import type { UserRole } from "@prisma/client";
import prisma from "@/lib/prisma";
import { type Countdown, buildCountdown } from "@/lib/calendar/countdown";
import {
  type DateKey,
  type Weekday,
  type WorkingCalendar,
  dateKeyAt,
  daysBetween,
  formatLongDate,
} from "@/lib/calendar/dates";

type PhaseRow = {
  phase: number;
  name: string;
  label: string;
  desk: string;
  scope: string;
  opensAt: DateKey | null;
  formalOpensAt: DateKey | null;
  dueAt: DateKey | null;
  hardStop: boolean;
};

type CheckpointRow = {
  phase: number;
  code: string;
  name: string;
  type: string;
  dueAt: DateKey;
  desks: string[];
  /** Draft sections (1 to 8) that should be done by then. */
  sections: number[];
  /** What else should be true, e.g. COURSE_LIST_CONFIRMED (section 4.6). */
  requires: string[];
};

type ExtensionRow = { scope: string; targetId: string; phase: number | null; newDueAt: DateKey };

export type CycleCalendar = {
  cycleId: string;
  cycleName: string;
  dueTime: string;
  calendar: WorkingCalendar;
  phases: PhaseRow[];
  checkpoints: CheckpointRow[];
  extensions: ExtensionRow[];
};

const key = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);

/** The active cycle's calendar, or null when no cycle has one loaded. */
export async function loadActiveCycleCalendar(): Promise<CycleCalendar | null> {
  const cycle = await prisma.reviewCycle.findFirst({
    where: { isActive: true, archivedAt: null, phases: { some: {} } },
    orderBy: { startedAt: "desc" },
    include: { phases: true, checkpoints: true, holidays: true, quietPeriods: true, extensions: true },
  });
  if (!cycle || cycle.phases.length === 0) return null;
  return {
    cycleId: cycle.id,
    cycleName: cycle.name,
    dueTime: cycle.defaultDueTime,
    calendar: {
      workingWeek: (cycle.workingWeek.length ? cycle.workingWeek : ["MON", "TUE", "WED", "THU", "FRI"]) as Weekday[],
      holidays: cycle.holidays.map((holiday) => key(holiday.date)!),
      // No working days in a quiet period (the Christmas break, section 4.5).
      breaks: cycle.quietPeriods.map((period) => ({ from: key(period.fromDate)!, to: key(period.toDate)! })),
    },
    phases: cycle.phases
      .map((phase) => ({
        phase: phase.phase,
        name: phase.name,
        label: phase.label,
        desk: phase.desk,
        scope: phase.scope,
        opensAt: key(phase.opensAt ?? phase.baselineOpensAt),
        formalOpensAt: key(phase.formalOpensAt),
        dueAt: key(phase.dueAt ?? phase.baselineDueAt),
        hardStop: phase.hardStop,
      }))
      .sort((a, b) => a.phase - b.phase),
    checkpoints: cycle.checkpoints
      .map((checkpoint) => ({
        phase: checkpoint.phase,
        code: checkpoint.code,
        name: checkpoint.name,
        type: checkpoint.type,
        dueAt: key(checkpoint.dueAt)!,
        desks: checkpoint.desks,
        sections: checkpoint.sections,
        requires: checkpoint.requires,
      }))
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt)),
    extensions: cycle.extensions.map((extension) => ({
      scope: extension.scope,
      targetId: extension.targetId,
      phase: extension.phase,
      newDueAt: key(extension.newDueAt)!,
    })),
  };
}

/** The latest extension of a phase for any of these people or units, if any. */
export function extensionFor(
  calendar: CycleCalendar,
  phase: number,
  targets: { userIds?: string[]; departmentIds?: string[]; programmeIds?: string[] },
): DateKey | null {
  const matches = calendar.extensions.filter(
    (extension) =>
      extension.phase === phase &&
      ((extension.scope === "USER" && targets.userIds?.includes(extension.targetId)) ||
        (extension.scope === "DEPARTMENT" && targets.departmentIds?.includes(extension.targetId)) ||
        (extension.scope === "PROGRAMME" && targets.programmeIds?.includes(extension.targetId))),
  );
  if (matches.length === 0) return null;
  return matches.map((extension) => extension.newDueAt).sort().at(-1)!;
}

/** The phase's countdown, with its next checkpoint and any extension. */
export function phaseCountdown(
  calendar: CycleCalendar,
  phase: number,
  now: Date,
  extendedTo: DateKey | null = null,
  desk?: string,
): Countdown | null {
  const row = calendar.phases.find((item) => item.phase === phase);
  if (!row?.dueAt) return null;
  const today = dateKeyAt(now);
  const next = calendar.checkpoints.find(
    (checkpoint) =>
      checkpoint.phase === phase &&
      checkpoint.dueAt >= today &&
      checkpoint.dueAt < (extendedTo ?? row.dueAt!) &&
      (checkpoint.desks.length === 0 || !desk || checkpoint.desks.includes(desk)),
  );
  return buildCountdown({
    label: row.name,
    dueDate: row.dueAt,
    dueTime: calendar.dueTime,
    extendedTo,
    nextCheckpoint: next
      ? { code: next.type === "MILESTONE" ? next.name : next.code, name: next.name, dueDate: next.dueAt }
      : null,
    calendar: calendar.calendar,
    now,
  });
}

export type DeskUser = {
  id: string;
  role: UserRole;
  departmentId: string | null;
  schoolId: string | null;
  programmeIds: string[];
};

/** A desk's deadline: a phase's end, or a checkpoint (section 7.1). */
type DeskDeadline = { phase: number } | { checkpoint: string };

/**
 * Each desk's deadlines, in order (section 7.1), and the desk's name on the
 * calendar. Release R5 adds the final sign-off (May 19, 2027) for Heads and
 * Deans, DAP's content edit (May 14), the Registry's Senate dates and Babcock
 * Press's publication date.
 */
const DESK_DEADLINES: Partial<Record<UserRole, { desk: string; deadlines: DeskDeadline[] }>> = {
  HOD: { desk: "HOD", deadlines: [{ phase: 1 }, { phase: 4 }, { checkpoint: "CONTENT_SIGNOFF" }] },
  PROGRAMME_COORDINATOR: { desk: "HOD", deadlines: [{ phase: 1 }, { phase: 4 }] },
  DEAN: { desk: "DEAN", deadlines: [{ phase: 2 }, { checkpoint: "CONTENT_SIGNOFF" }] },
  ADMIN: { desk: "DAP_OFFICER", deadlines: [{ phase: 3 }, { checkpoint: "CONTENT_EDIT" }] },
  REGISTRY: { desk: "REGISTRY", deadlines: [{ checkpoint: "SENATE_PACK" }, { phase: 6 }] },
  PRESS: { desk: "PRESS", deadlines: [{ phase: 9 }] },
};

/**
 * The signed-in person's own deadline. `workIn` lists where the desk has work
 * now, as phase numbers or checkpoint codes (a Head's programmes being drafted
 * or revised, an officer's vetting queue, a sign-off waiting); left out, the
 * desk's next deadline is used.
 */
export function deskCountdown(calendar: CycleCalendar, user: DeskUser, now: Date, workIn?: (number | string)[]): Countdown | null {
  const today = dateKeyAt(now);
  const own = DESK_DEADLINES[user.role];
  if (!own) {
    // DAP leadership and everyone else: the next phase still to close, across the cycle.
    const current = calendar.phases.find((phase) => phase.dueAt && phase.dueAt >= today);
    return current ? phaseCountdown(calendar, current.phase, now) : null;
  }
  const targets =
    own.desk === "HOD"
      ? { userIds: [user.id], departmentIds: user.departmentId ? [user.departmentId] : [], programmeIds: user.programmeIds }
      : { userIds: [user.id] };
  const options = own.deadlines.flatMap((deadline) => {
    if ("checkpoint" in deadline) {
      const checkpoint = calendar.checkpoints.find((row) => row.code === deadline.checkpoint);
      return checkpoint ? [{ key: deadline.checkpoint as number | string, due: checkpoint.dueAt, build: () => checkpointCountdown(calendar, checkpoint, now) }] : [];
    }
    const row = calendar.phases.find((item) => item.phase === deadline.phase);
    if (!row?.dueAt) return [];
    const extendedTo = extensionFor(calendar, deadline.phase, targets);
    return [
      {
        key: deadline.phase as number | string,
        due: extendedTo ?? row.dueAt,
        build: () =>
          own.desk === "PRESS"
            ? deskWideCountdown(calendar, deadline.phase, now, own.desk)
            : phaseCountdown(calendar, deadline.phase, now, extendedTo, own.desk),
      },
    ];
  });
  const soonest = (list: typeof options) => [...list].sort((a, b) => a.due.localeCompare(b.due))[0];
  const pick =
    soonest(options.filter((option) => workIn?.includes(option.key))) ??
    soonest(options.filter((option) => option.due >= today)) ??
    options.at(-1);
  return pick ? pick.build() : null;
}

/** A checkpoint as the desk's deadline (the final sign-off, DAP's content edit, the Senate pack). */
function checkpointCountdown(calendar: CycleCalendar, checkpoint: CheckpointRow, now: Date): Countdown {
  return buildCountdown({ label: checkpoint.name, dueDate: checkpoint.dueAt, dueTime: calendar.dueTime, calendar: calendar.calendar, now });
}

/**
 * A phase's end with the desk's next checkpoint in any phase before it:
 * Babcock Press works to Digital Publication (June 30, 2027) with its proof
 * rounds (June 4 and 11) on the way.
 */
function deskWideCountdown(calendar: CycleCalendar, phase: number, now: Date, desk: string): Countdown | null {
  const row = calendar.phases.find((item) => item.phase === phase);
  if (!row?.dueAt) return null;
  const today = dateKeyAt(now);
  const next = calendar.checkpoints.find(
    (checkpoint) => checkpoint.phase <= phase && checkpoint.desks.includes(desk) && checkpoint.dueAt >= today && checkpoint.dueAt < row.dueAt!,
  );
  return buildCountdown({
    label: row.name,
    dueDate: row.dueAt,
    dueTime: calendar.dueTime,
    // In words: "Press proofs round 1", not its code.
    nextCheckpoint: next ? { code: next.name, name: next.name, dueDate: next.dueAt } : null,
    calendar: calendar.calendar,
    now,
  });
}

export type PhaseListRow = {
  phase: number;
  name: string;
  desk: string;
  opens: string | null;
  due: string | null;
  /** Days left, 0 on the due date, negative once it has passed; null with no date. */
  daysLeft: number | null;
  hardStop: boolean;
};

/** Every phase with its dates and days left (DAP's list, task C3). */
export function phaseList(calendar: CycleCalendar, now: Date): PhaseListRow[] {
  const today = dateKeyAt(now);
  return calendar.phases.map((phase) => ({
    phase: phase.phase,
    name: phase.name,
    desk: phase.desk,
    opens: phase.opensAt ? formatLongDate(phase.formalOpensAt ?? phase.opensAt) : null,
    due: phase.dueAt ? formatLongDate(phase.dueAt) : null,
    daysLeft: phase.dueAt ? daysBetween(today, phase.dueAt) : null,
    hardStop: phase.hardStop,
  }));
}
