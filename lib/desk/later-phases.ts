/**
 * Release R4: the desks of Academic Planning Vetting (Phase 3) and
 * Departmental Revision (Phase 4), by the section 7.1 and 7.2 rules.
 *
 * - A programme in Departmental Revision is the Head's work until it is
 *   resubmitted. Its work is the revision items of DAP's latest request; it
 *   is measured from the day the request came, to the end of Departmental
 *   Revision (or the programme's or department's extension).
 * - A DAP officer's desk is their vetting queue: the programmes given to them
 *   that wait for a decision (arrived for vetting, or resubmitted after a
 *   revision). Its work is all the programmes given to them; its deadline is
 *   the end of Academic Planning Vetting (or the officer's extension).
 */
import prisma from "@/lib/prisma";
import { type CycleCalendar, extensionFor } from "@/lib/calendar/desk";
import { type DateKey, dateKeyAt } from "@/lib/calendar/dates";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import { deskStatus, type DeskStatus } from "@/lib/desk/status";
import { lastWorkedOn, latestSignInByDepartment } from "@/lib/desk/programme-status";
import { vettingQueue, type QueueRow } from "@/lib/vetting/queue";

type Draft = {
  id: string;
  currentPhase: number;
  status: string;
  updatedAt: Date;
  programme: { id: string; departmentId: string; name?: string };
};

export type RevisionWork = {
  /** Items in DAP's latest request, and how many the department has fixed (verified ones included). */
  total: number;
  fixed: number;
  /** The sections still with an open item, in the draft's words. */
  openSections: string[];
  requestedOn: DateKey | null;
  dueDate: DateKey;
};

export type RevisionDesk = { status: DeskStatus; work: RevisionWork };

/** True while a programme in Departmental Revision is with its department (not yet resubmitted). */
export const withDepartmentForRevision = (draft: { currentPhase: number; status: string }) =>
  draft.currentPhase === 4 && draft.status === "CORRECTIONS_REQUIRED";

/** Each programme in Departmental Revision with the department: its status and its revision items. */
export async function revisionDesks(calendar: CycleCalendar, drafts: Draft[], now: Date): Promise<Map<string, RevisionDesk>> {
  const phase = calendar.phases.find((row) => row.phase === 4);
  const revising = drafts.filter(withDepartmentForRevision);
  if (!phase?.dueAt || !phase.opensAt || revising.length === 0) return new Map();
  const ids = revising.map((draft) => draft.id);
  const departmentIds = [...new Set(revising.map((draft) => draft.programme.departmentId))];

  const [requests, activity, people] = await Promise.all([
    prisma.phaseTransition.findMany({
      where: { submissionId: { in: ids }, action: "REJECT", toPhase: 4 },
      orderBy: { transitionedAt: "desc" },
      select: { id: true, submissionId: true, transitionedAt: true },
    }),
    prisma.activityLog.groupBy({ by: ["entityId"], where: { entityId: { in: ids } }, _max: { createdAt: true } }),
    prisma.user.findMany({
      where: { departmentId: { in: departmentIds }, role: { in: ["HOD", "PROGRAMME_COORDINATOR"] }, isActive: true },
      select: { departmentId: true, lastActiveAt: true, firstSignInAt: true },
    }),
  ]);
  // DAP's latest request for each programme, and its items.
  const latest = new Map<string, { id: string; on: Date }>();
  for (const request of requests) if (!latest.has(request.submissionId)) latest.set(request.submissionId, { id: request.id, on: request.transitionedAt });
  const items = await prisma.comment.findMany({
    where: { type: "REVISION", transitionId: { in: [...latest.values()].map((request) => request.id) } },
    select: { submissionId: true, section: true, status: true },
  });
  const worked = lastWorkedOn(revising, activity);
  const signIns = latestSignInByDepartment(people);

  const desks = new Map<string, RevisionDesk>();
  for (const draft of revising) {
    const request = latest.get(draft.id);
    const own = items.filter((item) => item.submissionId === draft.id);
    const fixed = own.filter((item) => item.status === "RESOLVED").length;
    const openSections = [...new Set(own.filter((item) => item.status === "OPEN").map((item) => SECTION_TITLES[item.section ?? ""] ?? item.section ?? "General"))];
    const extendedTo = extensionFor(calendar, 4, { departmentIds: [draft.programme.departmentId], programmeIds: [draft.programme.id] });
    const dueDate = extendedTo ?? phase.dueAt;
    const requestedOn = request ? dateKeyAt(request.on) : null;
    const status = deskStatus({
      now,
      calendar: calendar.calendar,
      // The work opened when DAP's request came (Phase 4 runs programme by programme).
      openedOn: requestedOn ?? phase.opensAt,
      dueDate,
      dueTime: calendar.dueTime,
      doneShare: own.length ? fixed / own.length : 0,
      finished: false,
      lastActivityAt: worked.get(draft.id) ?? null,
      lastSignInAt: signIns.get(draft.programme.departmentId) ?? null,
      missedCheckpoint: null,
    });
    desks.set(draft.id, { status, work: { total: own.length, fixed, openSections, requestedOn, dueDate } });
  }
  return desks;
}

export type OfficerDesk = {
  status: DeskStatus;
  /** The programmes waiting for the officer's decision, oldest first. */
  waiting: QueueRow[];
  /** Programmes given to the officer that have reached vetting, and how many they have decided. */
  given: number;
  decided: number;
  dueDate: DateKey;
};

/** Waiting for the officer: arrived for vetting, or resubmitted after a revision. */
export const waitsForOfficer = (row: { phase: number; status: string }) =>
  (row.phase === 3 || row.phase === 4) && row.status === "IN_REVIEW";

/** A DAP officer's desk (section 7.1): their vetting queue against the end of Academic Planning Vetting. */
export async function officerDesk(calendar: CycleCalendar, officerId: string, now: Date): Promise<OfficerDesk | null> {
  const phase = calendar.phases.find((row) => row.phase === 3);
  if (!phase?.dueAt || !phase.opensAt) return null;
  const [queue, given, lastAction, officer] = await Promise.all([
    vettingQueue({ officerId }),
    prisma.submission.count({ where: { cycleId: calendar.cycleId, vettingOfficerId: officerId, currentPhase: { gte: 3 } } }),
    prisma.activityLog.findFirst({ where: { actorId: officerId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    prisma.user.findUnique({ where: { id: officerId }, select: { lastActiveAt: true, firstSignInAt: true } }),
  ]);
  const waiting = queue
    .filter(waitsForOfficer)
    .sort((a, b) => (a.arrivedAt ?? "").localeCompare(b.arrivedAt ?? "") || a.programme.localeCompare(b.programme));
  const decided = Math.max(0, given - waiting.length);
  const dueDate = extensionFor(calendar, 3, { userIds: [officerId] }) ?? phase.dueAt;
  const status = deskStatus({
    now,
    calendar: calendar.calendar,
    openedOn: phase.opensAt,
    dueDate,
    dueTime: calendar.dueTime,
    doneShare: given ? decided / given : 1,
    finished: waiting.length === 0,
    lastActivityAt: lastAction?.createdAt ?? null,
    lastSignInAt: officer?.lastActiveAt ?? officer?.firstSignInAt ?? null,
    missedCheckpoint: null,
  });
  return { status, waiting, given, decided, dueDate };
}
