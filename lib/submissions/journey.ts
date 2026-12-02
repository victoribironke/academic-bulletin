/**
 * The journey strip (site restructure, Stage 3, December 2, 2026): every
 * programme page opens with the five stages a programme goes through, where
 * the draft is, who holds it, since when, when it is due back, and how many
 * times it has been sent back; then, once for the whole bulletin, Senate and
 * the Babcock Press. Below it, the full history: every move, who made it,
 * when and why.
 *
 * journeyFor is pure, so the page and the tests share it; loadJourney reads
 * what it needs.
 */
import type { SubmissionStatus, UserRole } from "@prisma/client";
import prisma from "@/lib/prisma";
import { loadActiveCycleCalendar } from "@/lib/calendar/desk";
import { getRoleDisplayName } from "@/lib/auth";
import { officerForProgramme } from "@/lib/people/officers";
import { PHASE_NAMES } from "@/lib/submissions/phases";
import { EDITION_FIRST_PHASE } from "@/lib/submissions/workflow";

export const JOURNEY_STAGES = [
  { number: 1, name: "Departmental drafting", owner: "Head of Department" },
  { number: 2, name: "School Board harmonisation", owner: "Dean" },
  { number: 3, name: "DAP vetting", owner: "The programme's DAP officer" },
  { number: 4, name: "Departmental revision", owner: "Head, then the officer verifies" },
  { number: 5, name: "Consolidation and sign-off", owner: "DAP, then Heads and Deans sign" },
] as const;

export type JourneyStageState = "done" | "current" | "next" | "skipped";

export type JourneyTransition = {
  id: string;
  action: string;
  fromPhase: number;
  toPhase: number;
  at: string;
  remarks: string | null;
  dueDate: string | null;
  by: { name: string; role: UserRole | null } | null;
};

export type JourneyPeople = { head: string | null; dean: string | null; officer: string | null };

export type Journey = {
  stages: { number: number; name: string; owner: string; state: JourneyStageState }[];
  /** Where the programme is now. */
  now: {
    stage: number | null;
    holder: string;
    since: string | null;
    dueDate: string | null;
    /** True while a send-back is open with the department. */
    sentBack: boolean;
  };
  /** Once Consolidated: where the whole bulletin is (Phases 6 to 10). */
  bulletin: { phase: number; name: string; finished: boolean } | null;
  sentBackCount: number;
  history: { id: string; at: string; label: string; by: string | null; remarks: string | null; dueDate: string | null }[];
};

/** Send-backs: the Dean's return, DAP's request, Senate's referral and a late reopening. */
export function isSendBack(transition: Pick<JourneyTransition, "action" | "fromPhase" | "toPhase">): boolean {
  if (transition.action === "REJECT" || transition.action === "REOPEN") return true;
  return transition.action === "RETURN" && transition.toPhase < transition.fromPhase;
}

/** What a move is called in the history. */
export function moveLabel(transition: Pick<JourneyTransition, "action" | "fromPhase" | "toPhase">): string {
  const { action, fromPhase, toPhase } = transition;
  if (action === "SUBMIT") return fromPhase === 4 ? "Resubmitted to DAP" : fromPhase === 1 ? "Submitted to the School Board" : "Submitted";
  if (action === "RECALL") return "Recalled from the Dean";
  if (action === "REOPEN") return "Reopened for a late need";
  if (action === "REJECT") return "Sent back: revision requested by DAP";
  if (action === "RETURN") {
    if (fromPhase === 2) return "Sent back: returned to the department by the Dean";
    if (fromPhase === EDITION_FIRST_PHASE) return "Referred back by Senate";
    return `Returned to ${PHASE_NAMES[toPhase] ?? "the previous phase"}`;
  }
  if (action === "APPROVE") {
    if (fromPhase === 2) return "Approved to DAP vetting";
    if (fromPhase === 3) return "Approved to Consolidation";
    if (fromPhase === 4) return "Verified to Consolidation";
    if (fromPhase === 5) return "Consolidated: approved for Senate";
    return `Approved to ${PHASE_NAMES[toPhase] ?? "the next phase"}`;
  }
  return action.charAt(0) + action.slice(1).toLowerCase();
}

const holderFor = (phase: number, status: SubmissionStatus, people: JourneyPeople): string => {
  const head = people.head ? `the Head of Department, ${people.head}` : "the Head of Department";
  const officer = people.officer ? `the DAP officer, ${people.officer}` : "the programme's DAP officer";
  if (phase === 1 || (phase === 4 && status === "CORRECTIONS_REQUIRED")) return `With ${head}`;
  if (phase === 2) return people.dean ? `With the Dean, ${people.dean}` : "With the Dean";
  if (phase === 4) return `With ${officer}, to verify`;
  return `With ${officer}`;
};

export function journeyFor(input: {
  currentPhase: number;
  status: SubmissionStatus;
  createdAt: string;
  transitions: JourneyTransition[];
  people: JourneyPeople;
  /** Due dates of the active cycle's phases (YYYY-MM-DD), by phase number. */
  phaseDue: Record<number, string | null>;
  /** The earliest open revision item's due date, when the department has items open. */
  openItemsDue: string | null;
  edition: { phase: number; locked: boolean } | null;
}): Journey {
  const { currentPhase, status, people } = input;
  const transitions = [...input.transitions].sort((a, b) => a.at.localeCompare(b.at));
  const consolidated = status === "APPROVED" && currentPhase >= EDITION_FIRST_PHASE;
  const enteredRevision = transitions.some((transition) => transition.toPhase === 4);
  const stage = consolidated ? null : Math.min(Math.max(currentPhase, 1), 5);

  const stages = JOURNEY_STAGES.map((row) => {
    let state: JourneyStageState;
    if (consolidated) state = row.number === 4 && !enteredRevision ? "skipped" : "done";
    else if (row.number === stage) state = "current";
    else if (row.number < (stage ?? 0)) state = row.number === 4 && !enteredRevision ? "skipped" : "done";
    else state = "next";
    return { number: row.number, name: row.name, owner: row.owner, state };
  });

  const intoNow = [...transitions].reverse().find((transition) => transition.toPhase === currentPhase);
  const sentBack = status === "CORRECTIONS_REQUIRED" && Boolean(intoNow && isSendBack(intoNow));
  const dueDate = consolidated
    ? null
    : sentBack
      ? (intoNow?.dueDate ?? input.openItemsDue)
      : (intoNow?.dueDate ?? input.phaseDue[currentPhase] ?? null);

  const editionPhase = input.edition?.phase ?? EDITION_FIRST_PHASE;
  return {
    stages,
    now: {
      stage,
      holder: consolidated ? "Consolidated: it goes on with the whole bulletin" : holderFor(currentPhase, status, people),
      since: intoNow?.at ?? (currentPhase === 1 ? input.createdAt : null),
      dueDate,
      sentBack,
    },
    bulletin: consolidated
      ? { phase: editionPhase, name: PHASE_NAMES[editionPhase] ?? "", finished: Boolean(input.edition?.locked) }
      : null,
    sentBackCount: transitions.filter(isSendBack).length,
    history: [...transitions].reverse().map((transition) => ({
      id: transition.id,
      at: transition.at,
      label: moveLabel(transition),
      by: transition.by ? `${transition.by.name}${transition.by.role ? `, ${getRoleDisplayName(transition.by.role)}` : ""}` : null,
      remarks: transition.remarks?.trim() || null,
      dueDate: transition.dueDate,
    })),
  };
}

const personName = (person: { title: string | null; firstName: string; lastName: string }) =>
  [person.title, person.firstName, person.lastName].filter(Boolean).join(" ");
const dateKey = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);

/** Everything the strip needs for one programme; null when it doesn't exist. */
export async function loadJourney(submissionId: string): Promise<Journey | null> {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: {
      currentPhase: true,
      status: true,
      createdAt: true,
      cycleId: true,
      programme: { select: { id: true, departmentId: true, department: { select: { schoolId: true } } } },
      phaseTransitions: {
        orderBy: { transitionedAt: "asc" },
        select: {
          id: true,
          action: true,
          fromPhase: true,
          toPhase: true,
          transitionedAt: true,
          remarks: true,
          dueAt: true,
          actorRole: true,
          performedBy: { select: { title: true, firstName: true, lastName: true } },
        },
      },
    },
  });
  if (!submission) return null;
  const [head, dean, officer, calendar, openItem, edition] = await Promise.all([
    prisma.user.findFirst({
      where: { role: "HOD", isActive: true, departmentId: submission.programme.departmentId },
      select: { title: true, firstName: true, lastName: true },
    }),
    prisma.user.findFirst({
      where: { role: "DEAN", isActive: true, schoolId: submission.programme.department.schoolId },
      select: { title: true, firstName: true, lastName: true },
    }),
    officerForProgramme(submission.programme.id),
    loadActiveCycleCalendar(),
    prisma.comment.findFirst({
      where: { submissionId, type: "REVISION", status: "OPEN", dueAt: { not: null } },
      orderBy: { dueAt: "asc" },
      select: { dueAt: true },
    }),
    submission.cycleId
      ? prisma.bulletinEdition.findFirst({ where: { cycleId: submission.cycleId }, select: { phase: true, lockedAt: true } })
      : Promise.resolve(null),
  ]);
  const phaseDue: Record<number, string | null> = {};
  if (calendar && calendar.cycleId === submission.cycleId) {
    for (const row of calendar.phases) phaseDue[row.phase] = row.dueAt;
  }
  return journeyFor({
    currentPhase: submission.currentPhase,
    status: submission.status,
    createdAt: submission.createdAt.toISOString(),
    transitions: submission.phaseTransitions.map((row) => ({
      id: row.id,
      action: row.action,
      fromPhase: row.fromPhase,
      toPhase: row.toPhase,
      at: row.transitionedAt.toISOString(),
      remarks: row.remarks,
      dueDate: dateKey(row.dueAt),
      by: row.performedBy ? { name: personName(row.performedBy), role: row.actorRole } : null,
    })),
    people: {
      head: head ? personName(head) : null,
      dean: dean ? personName(dean) : null,
      officer: officer?.name ?? null,
    },
    phaseDue,
    openItemsDue: dateKey(openItem?.dueAt ?? null),
    edition: edition ? { phase: edition.phase, locked: Boolean(edition.lockedAt) } : null,
  });
}
