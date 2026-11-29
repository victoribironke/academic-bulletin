/**
 * Task N1: DAP vetting queues.
 *
 * - Each programme that reaches Academic Planning Vetting (Phase 3) is given
 *   to its school's DAP officer (the roster's Academic Planning admin for
 *   that school); DAP can hand it to any officer.
 * - The officer works through a checklist: Academic Policy, GRACE, national
 *   curriculum, notes on local arrangements and benchmarking, each OK, a
 *   concern or not applicable, with a note. It must be complete to approve.
 * - Every DAP decision keeps a check report: the checks and the checklist as
 *   they stood (on the phase change).
 */
import type { Prisma, SubmissionStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { runChecks } from "@/lib/checks/run";

export const CHECKLIST_ITEMS = [
  { key: "policy", label: "Academic Policy", hint: "Credits, semester loads, length and graduation rules" },
  { key: "grace", label: "GRACE", hint: "Course descriptions and philosophy pass, or have a DAP exemption" },
  { key: "curriculum", label: "National curriculum", hint: "CCMAS courses and minimum content are covered" },
  { key: "local", label: "Local arrangements", hint: "Notes on arrangements particular to Babcock" },
  { key: "benchmarking", label: "Benchmarking", hint: "Compared with similar programmes elsewhere" },
] as const;
export type ChecklistKey = (typeof CHECKLIST_ITEMS)[number]["key"];
export const CHECKLIST_STATUSES = ["OK", "CONCERN", "NA"] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];
export const CHECKLIST_STATUS_WORDS: Record<ChecklistStatus, string> = { OK: "OK", CONCERN: "Concern", NA: "Not applicable" };
export type Checklist = Record<ChecklistKey, { status: ChecklistStatus | null; note: string }>;

export const NOTE_MAX = 1000;
export const NOTES_MAX = 4000;

export class VettingError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export function emptyChecklist(): Checklist {
  return Object.fromEntries(CHECKLIST_ITEMS.map((item) => [item.key, { status: null, note: "" }])) as Checklist;
}

/** Reads a checklist from a request or the database; unknown keys are dropped. */
export function readChecklist(raw: unknown, strict = true): Checklist {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const checklist = emptyChecklist();
  for (const item of CHECKLIST_ITEMS) {
    const entry = (input[item.key] ?? {}) as { status?: unknown; note?: unknown };
    const status = entry.status === null || entry.status === undefined || entry.status === "" ? null : entry.status;
    if (status !== null && !CHECKLIST_STATUSES.includes(status as ChecklistStatus)) {
      if (strict) throw new VettingError(`${item.label}: choose OK, Concern or Not applicable.`);
      continue;
    }
    const note = typeof entry.note === "string" ? entry.note.trim() : "";
    if (note.length > NOTE_MAX) throw new VettingError(`${item.label}: keep the note under ${NOTE_MAX} characters.`);
    if (strict && status === "CONCERN" && !note) throw new VettingError(`${item.label}: say what the concern is.`);
    checklist[item.key] = { status: status as ChecklistStatus | null, note };
  }
  return checklist;
}

export function checklistDone(checklist: Checklist): { done: number; total: number; complete: boolean } {
  const done = CHECKLIST_ITEMS.filter((item) => checklist[item.key].status).length;
  return { done, total: CHECKLIST_ITEMS.length, complete: done === CHECKLIST_ITEMS.length };
}

/** The school's DAP officer, to give a programme arriving for vetting. */
export async function defaultOfficerId(schoolId: string): Promise<string | null> {
  const officer = await prisma.user.findFirst({
    where: { role: "ADMIN", isActive: true, schoolId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return officer?.id ?? null;
}

/** Gives a programme that has just arrived at vetting to its school's officer, unless it has one. */
export async function assignOnArrival(tx: Prisma.TransactionClient, submissionId: string): Promise<void> {
  const submission = await tx.submission.findUnique({
    where: { id: submissionId },
    select: { vettingOfficerId: true, programme: { select: { department: { select: { schoolId: true } } } } },
  });
  if (!submission || submission.vettingOfficerId) return;
  const officer = await tx.user.findFirst({
    where: { role: "ADMIN", isActive: true, schoolId: submission.programme.department.schoolId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (officer) await tx.submission.update({ where: { id: submissionId }, data: { vettingOfficerId: officer.id, vettingAssignedAt: new Date() } });
}

/** The programme's checklist as saved (or empty). */
export async function loadChecklist(submissionId: string) {
  const review = await prisma.vettingReview.findUnique({ where: { submissionId } });
  return {
    checklist: review ? readChecklist(review.checklist, false) : emptyChecklist(),
    notes: review?.notes ?? "",
    updatedAt: review?.updatedAt.toISOString() ?? null,
    updatedById: review?.updatedById ?? null,
  };
}

/**
 * The check report kept with a DAP decision: the checks (Must fix and Please
 * check, with acceptances) and the checklist as they stood.
 */
export async function buildCheckReport(submissionId: string): Promise<Prisma.InputJsonValue> {
  const [results, saved, submission] = await Promise.all([
    runChecks(submissionId),
    loadChecklist(submissionId),
    prisma.submission.findUnique({
      where: { id: submissionId },
      select: { vettingOfficer: { select: { firstName: true, lastName: true } } },
    }),
  ]);
  const mustFix = results.filter((result) => result.level === "MUST");
  const toCheck = results.filter((result) => result.level === "CHECK" && !result.accepted);
  const accepted = results.filter((result) => result.accepted);
  return {
    at: new Date().toISOString(),
    officer: submission?.vettingOfficer ? `${submission.vettingOfficer.firstName} ${submission.vettingOfficer.lastName}`.trim() : null,
    checks: {
      mustFix: mustFix.length,
      toCheck: toCheck.length,
      accepted: accepted.length,
      findings: [...mustFix, ...toCheck, ...accepted].slice(0, 80).map((result) => ({
        rule: result.rule,
        level: result.level,
        message: result.message,
        ...(result.accepted && { accepted: result.accepted.reason }),
      })),
    },
    checklist: saved.checklist,
    notes: saved.notes || null,
  } as Prisma.InputJsonValue;
}

/** Statuses that are in a vetting queue: waiting at Phase 3, or in Departmental Revision. */
export function inVetting(phase: number, status: SubmissionStatus): boolean {
  return (phase === 3 && status === "IN_REVIEW") || phase === 4;
}
