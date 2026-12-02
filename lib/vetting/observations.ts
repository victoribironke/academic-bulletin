/**
 * DAP officers watch programmes while the Heads of Department draft them
 * (December 1, 2026): a drafting watch of their programmes, and private
 * notes and observations on each, to bring to vetting.
 *
 * Not disruptive to the department, by design:
 * - Only Academic Planning (admins and Super Administrators) can read or
 *   write observations; the routes refuse everyone else.
 * - Nobody is told: no email, no bell, nothing on the Head's desk, in their
 *   comments or in their readiness.
 * - The draft is untouched: an observation is its own record, so the draft's
 *   last change, progress and desk status stay the department's own. Its log
 *   entry is filed under the observation, not the draft, so it never counts
 *   as work on the draft, and the activity log is Academic Planning's only.
 * - Observations are never deleted; one is settled once dealt with.
 */
import type { Prisma, UserRole } from "@prisma/client";
import prisma from "@/lib/prisma";
import { recordActivity } from "@/lib/activity-log";
import { calendarNow } from "@/lib/clock";
import { loadActiveCycleCalendar } from "@/lib/calendar/desk";
import { programmeDeskStatuses } from "@/lib/desk/programme-status";
import { progressForDrafts } from "@/lib/submissions/section-status";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import { PHASE_NAMES, STATUS_LABELS } from "@/lib/submissions/phases";

export const OBSERVATION_NOTE_MIN = 5;
export const OBSERVATION_NOTE_MAX = 2000;
export const DAP_ROLES: UserRole[] = ["ADMIN", "SUPER_ADMIN"];

export class ObservationError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

type Actor = { id: string; role: UserRole; schoolId: string | null };

export const isAcademicPlanning = (user: { role: UserRole }) => DAP_ROLES.includes(user.role);

const nameOf = (person: { title: string | null; firstName: string; lastName: string } | null) =>
  person ? [person.title, person.firstName, person.lastName].filter(Boolean).join(" ") : null;

export type ObservationRow = {
  id: string;
  section: string | null;
  sectionLabel: string;
  phase: number;
  phaseName: string;
  note: string;
  status: "OPEN" | "SETTLED";
  author: string | null;
  mine: boolean;
  createdAt: string;
  updatedAt: string;
  settledAt: string | null;
  settledBy: string | null;
  /** Early advice: shown quietly to the department on its section (decision 6, December 2, 2026). */
  shared: boolean;
};

/** A programme's observations, open first, newest first. */
export async function listObservations(user: Actor, submissionId: string): Promise<ObservationRow[]> {
  const rows = await prisma.dapObservation.findMany({
    where: { submissionId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      section: true,
      phase: true,
      note: true,
      status: true,
      authorId: true,
      createdAt: true,
      updatedAt: true,
      settledAt: true,
      settledById: true,
      sharedWithHead: true,
      author: { select: { title: true, firstName: true, lastName: true } },
    },
  });
  const settlers = await prisma.user.findMany({
    where: { id: { in: rows.map((row) => row.settledById).filter((id): id is string => Boolean(id)) } },
    select: { id: true, title: true, firstName: true, lastName: true },
  });
  return rows.map((row) => ({
    id: row.id,
    section: row.section,
    sectionLabel: row.section ? (SECTION_TITLES[row.section] ?? row.section) : "The whole programme",
    phase: row.phase,
    phaseName: PHASE_NAMES[row.phase] ?? `Phase ${row.phase}`,
    note: row.note,
    status: row.status === "SETTLED" ? "SETTLED" : "OPEN",
    author: nameOf(row.author),
    mine: row.authorId === user.id,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    settledAt: row.settledAt?.toISOString() ?? null,
    settledBy: nameOf(settlers.find((person) => person.id === row.settledById) ?? null),
    shared: row.sharedWithHead,
  }));
}

export type EarlyAdvice = { id: string; section: string | null; sectionLabel: string; note: string; author: string | null; createdAt: string };

/**
 * Decision 6 (December 2, 2026): the observations an officer chose to share
 * with the department, while they are open. Shown quietly on the section,
 * with no email and no deadline; nothing is blocked by them.
 */
export async function earlyAdvice(submissionId: string): Promise<EarlyAdvice[]> {
  const rows = await prisma.dapObservation.findMany({
    where: { submissionId, sharedWithHead: true, status: "OPEN" },
    orderBy: { createdAt: "desc" },
    select: { id: true, section: true, note: true, createdAt: true, author: { select: { title: true, firstName: true, lastName: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    section: row.section,
    sectionLabel: row.section ? (SECTION_TITLES[row.section] ?? row.section) : "The whole programme",
    note: row.note,
    author: nameOf(row.author),
    createdAt: row.createdAt.toISOString(),
  }));
}

function readNote(value: unknown): string {
  const note = typeof value === "string" ? value.trim() : "";
  if (note.length < OBSERVATION_NOTE_MIN) throw new ObservationError(`Write the observation (at least ${OBSERVATION_NOTE_MIN} characters).`);
  if (note.length > OBSERVATION_NOTE_MAX) throw new ObservationError(`Keep it under ${OBSERVATION_NOTE_MAX} characters.`);
  return note;
}

function readSection(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !SECTION_TITLES[value]) throw new ObservationError("Choose one of the draft's sections, or the whole programme.");
  return value;
}

const log = (tx: Prisma.TransactionClient, actorId: string, action: string, observationId: string, submissionId: string, description: string) =>
  recordActivity(
    // Filed under the observation, never the draft: it isn't work on the draft.
    { actorId, action, entityType: "DAP_OBSERVATION", entityId: observationId, description, metadata: { submissionId } },
    tx,
  );

/** Notes an observation on a programme (Academic Planning only). */
export async function addObservation(user: Actor, submissionId: string, body: { section?: unknown; note?: unknown; shared?: unknown }) {
  if (!isAcademicPlanning(user)) throw new ObservationError("Only Academic Planning keeps observations.", 403);
  const note = readNote(body.note);
  const section = readSection(body.section);
  const submission = await prisma.submission.findUnique({ where: { id: submissionId }, select: { currentPhase: true, programme: { select: { name: true } } } });
  if (!submission) throw new ObservationError("That programme wasn't found.", 404);
  await prisma.$transaction(async (tx) => {
    const row = await tx.dapObservation.create({ data: { submissionId, authorId: user.id, section, phase: submission.currentPhase, note, sharedWithHead: body.shared === true } });
    await log(tx, user.id, "DAP_OBSERVATION_ADDED", row.id, submissionId, `Noted an observation on ${submission.programme.name}${section ? ` (${SECTION_TITLES[section]})` : ""}.`);
  });
  return listObservations(user, submissionId);
}

/** Settles or reopens an observation; its author can also reword it. */
export async function changeObservation(user: Actor, submissionId: string, observationId: string, body: { action?: unknown; note?: unknown }) {
  if (!isAcademicPlanning(user)) throw new ObservationError("Only Academic Planning keeps observations.", 403);
  const row = await prisma.dapObservation.findFirst({ where: { id: observationId, submissionId }, select: { id: true, authorId: true, status: true } });
  if (!row) throw new ObservationError("That observation wasn't found.", 404);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    if (body.action === "settle" || body.action === "reopen") {
      const settle = body.action === "settle";
      if ((row.status === "SETTLED") === settle) return;
      await tx.dapObservation.update({
        where: { id: row.id },
        data: settle ? { status: "SETTLED", settledAt: now, settledById: user.id } : { status: "OPEN", settledAt: null, settledById: null },
      });
      await log(tx, user.id, settle ? "DAP_OBSERVATION_SETTLED" : "DAP_OBSERVATION_REOPENED", row.id, submissionId, settle ? "Settled an observation." : "Reopened an observation.");
      return;
    }
    if (body.action === "share" || body.action === "unshare") {
      const shared = body.action === "share";
      await tx.dapObservation.update({ where: { id: row.id }, data: { sharedWithHead: shared } });
      await log(tx, user.id, shared ? "DAP_OBSERVATION_SHARED" : "DAP_OBSERVATION_UNSHARED", row.id, submissionId, shared ? "Shared an observation with the department as early advice." : "Stopped sharing an observation with the department.");
      return;
    }
    if (body.action === "edit") {
      if (row.authorId !== user.id) throw new ObservationError("Only the officer who wrote it can reword it.", 403);
      await tx.dapObservation.update({ where: { id: row.id }, data: { note: readNote(body.note) } });
      await log(tx, user.id, "DAP_OBSERVATION_EDITED", row.id, submissionId, "Reworded an observation.");
      return;
    }
    throw new ObservationError("Say what to do: settle, reopen, share, unshare or edit.");
  });
  return listObservations(user, submissionId);
}

export type WatchRow = {
  submissionId: string;
  programme: string;
  department: string;
  school: string;
  officer: string | null;
  phase: number;
  stage: string;
  percentage: number;
  sections: { done: number; total: number };
  /** Section 7.2's status while the department drafts. */
  status: { label: string; reason: string; status: string } | null;
  lastWorked: string | null;
  observations: { open: number; total: number };
};

/**
 * The drafting watch: programmes still with the department or the Dean
 * (Phases 1 and 2), with their honest progress, desk status, last work and
 * the officers' observations. "mine" is the programmes the officer is in
 * charge of (else their school's); everything for "all".
 */
export async function draftingWatch(user: Actor, scope: "mine" | "all"): Promise<WatchRow[]> {
  const [calendar, now] = await Promise.all([loadActiveCycleCalendar(), calendarNow()]);
  const cycle = await prisma.reviewCycle.findFirst({ where: { isActive: true, archivedAt: null }, orderBy: { startedAt: "desc" }, select: { id: true } });
  if (!cycle) return [];
  let programmeScope: Prisma.ProgrammeWhereInput = {};
  if (scope === "mine" && user.role === "ADMIN") {
    const inCharge = await prisma.programme.count({ where: { dapOfficerId: user.id } });
    programmeScope = inCharge > 0 ? { dapOfficerId: user.id } : user.schoolId ? { department: { schoolId: user.schoolId } } : { id: "none" };
  }
  const drafts = await prisma.submission.findMany({
    where: { cycleId: cycle.id, currentPhase: { in: [1, 2] }, status: { not: "APPROVED" }, programme: programmeScope },
    select: {
      id: true,
      currentPhase: true,
      status: true,
      updatedAt: true,
      programme: {
        select: {
          id: true,
          name: true,
          departmentId: true,
          dapOfficer: { select: { title: true, firstName: true, lastName: true } },
          department: { select: { name: true, school: { select: { name: true } } } },
        },
      },
    },
    orderBy: { programme: { name: "asc" } },
  });
  const ids = drafts.map((draft) => draft.id);
  const [progress, statuses, activity, notes] = await Promise.all([
    progressForDrafts(ids),
    calendar ? programmeDeskStatuses(calendar, drafts.filter((draft) => draft.currentPhase === 1), now) : Promise.resolve(new Map()),
    prisma.activityLog.groupBy({ by: ["entityId"], where: { entityId: { in: ids } }, _max: { createdAt: true } }),
    prisma.dapObservation.groupBy({ by: ["submissionId", "status"], where: { submissionId: { in: ids } }, _count: { _all: true } }),
  ]);
  const logged = new Map(activity.map((row) => [row.entityId, row._max.createdAt]));
  return drafts.map((draft) => {
    const done = progress.get(draft.id);
    const status = statuses.get(draft.id);
    const worked = [logged.get(draft.id), draft.updatedAt].filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const counts = notes.filter((row) => row.submissionId === draft.id);
    return {
      submissionId: draft.id,
      programme: draft.programme.name,
      department: draft.programme.department.name,
      school: draft.programme.department.school.name,
      officer: nameOf(draft.programme.dapOfficer),
      phase: draft.currentPhase,
      stage: draft.currentPhase === 1 ? `${PHASE_NAMES[1]} (${STATUS_LABELS[draft.status]})` : `With the Dean: ${PHASE_NAMES[2]}`,
      percentage: done?.percentage ?? 0,
      sections: { done: done?.completedSections ?? 0, total: done?.totalSections ?? 0 },
      status: status ? { label: status.label, reason: status.reason, status: status.status } : null,
      lastWorked: worked?.toISOString() ?? null,
      observations: {
        open: counts.find((row) => row.status === "OPEN")?._count._all ?? 0,
        total: counts.reduce((sum, row) => sum + row._count._all, 0),
      },
    };
  });
}
