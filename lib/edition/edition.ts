/**
 * Release R5 (Publication): the whole bulletin's Phases 6 to 10, once for
 * the cycle, not programme by programme (work order N4).
 *
 * - Phase 6, Senate Approval (N6, D10): DAP locks the Senate pack (the
 *   Consolidated programmes and a summary of changes by school); the
 *   DAP records its receipt (the Registry desk was retired on December 2, 2026) and the vote: meeting date,
 *   resolution number, minutes and the numbered amendments. Recording the
 *   vote makes the approved master and re-plans Babcock Press's phases (C7).
 *   If Senate refers programmes back, DAP returns them to Consolidation.
 * - Phases 7 to 9, Babcock Press (D8, N7, N8): proofs are uploaded and
 *   commented on; text changes only through a Senate amendment or a
 *   correction DAP approved; DAP signs off the final proof; Press records
 *   the publication. Each phase closes with its evidence (Appendix B).
 * - Phase 10 (N9): numbered errata (Press proposes or applies, DAP
 *   approves), print runs, and DAP locks the cycle; the final text is kept
 *   as the next cycle's starting point.
 *
 * Each desk acts on its own steps; a Super Administrator may act on any of
 * them only through an override with a reason of at least 20 characters,
 * flagged in the record and the Activity Log (D4).
 */
import { createHash } from "node:crypto";
import type { BulletinEdition, Prisma, UserRole } from "@prisma/client";
import prisma from "@/lib/prisma";
import { recordActivity } from "@/lib/activity-log";
import type { ApiUser } from "@/lib/api-auth";
import { type DateKey, type Weekday, type WorkingCalendar, dateKeyAt, daysBetween, formatLongDate, isDateKey } from "@/lib/calendar/dates";
import { planPressPhases, type PressPlan } from "@/lib/edition/plan";
import { applyTextChange, applyTextChanges, changeName, compareTexts, findProgramme, stableJson, type EditionText, type TextChange } from "@/lib/edition/text";
import { ADVANCE_LABELS, EDITION_PHASES, PUBLICATION_LINKS, editionPhaseName } from "@/lib/edition/labels";
import { EDITION_FILE_MAX_BYTES, type EditionFileKind, editionFileKeyFor, isEditionFileKeyFor } from "@/lib/edition/files";
import { generateInstitutionBulletin, type BulletinData } from "@/lib/bulletin/generation";
import { cleanText } from "@/lib/bulletin/document-utils";
import { isEmailConfigured, sendEmail } from "@/lib/email/resend";
import { renderEmail } from "@/lib/email/notifications";
import { getSiteUrl } from "@/lib/site-url";
import { bulletinContentHash, linkStateChangeToLedger } from "@/lib/submissions/ledger";
import { looksLikePdf } from "@/lib/submissions/school-board";
import { getFile, putFile } from "@/lib/storage";
import { PHASE_OVERRIDE_REASON_LENGTH } from "@/lib/submissions/workflow";

export const SENATE_PHASE = 6;
export const COPY_EDITING_PHASE = 7;
export const TYPESETTING_PHASE = 8;
export const PUBLICATION_PHASE = 9;
export const ERRATA_PHASE = 10;
/** Fixed in the work order (section 4.4): digital copies by this date. */
const PUBLICATION_DUE_DEFAULT: DateKey = "2027-06-30";
const OLDEST_MEETING_DAYS = 366;
const REASON_MIN = 10;
export const LOCK_WORD = "LOCK";

export class EditionError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** The desks of the whole bulletin's phases. */
type Desk = "DAP" | "PRESS" | "REGISTRY";
const DESK_ROLE: Record<Desk, UserRole> = { DAP: "ADMIN", PRESS: "PRESS", REGISTRY: "REGISTRY" };
/** The Registry's desk was retired on December 2, 2026 (site restructure, Stage 2): it has no operational role here, and Academic Planning records the pack's receipt. */
export const EDITION_ROLES: UserRole[] = ["ADMIN", "SUPER_ADMIN", "PRESS"];

export type EditionAction =
  | "LOCK_SENATE_PACK"
  | "CONFIRM_RECEIPT"
  | "RECORD_SENATE_DECISION"
  | "REFER_BACK"
  | "COMMENT"
  | "RESOLVE_COMMENT"
  | "PROPOSE_CORRECTION"
  | "DECIDE_CHANGE"
  | "APPLY_CHANGE"
  | "SIGN_OFF_FINAL_PROOF"
  | "ADVANCE"
  | "SEND_BACK"
  | "RECORD_PUBLICATION"
  | "PROPOSE_ERRATUM"
  | "RECORD_PRINT_RUN"
  | "LOCK_CYCLE";

const ALL_PHASES = [6, 7, 8, 9, 10];
/** Who takes each step, and in which phases (Appendix B). */
const ACTIONS: Record<EditionAction, { desks: Desk[]; phases: number[] }> = {
  LOCK_SENATE_PACK: { desks: ["DAP"], phases: [6] },
  CONFIRM_RECEIPT: { desks: ["DAP"], phases: [6] },
  RECORD_SENATE_DECISION: { desks: ["DAP"], phases: [6] },
  REFER_BACK: { desks: ["DAP"], phases: [6] },
  COMMENT: { desks: ["DAP", "PRESS"], phases: ALL_PHASES },
  RESOLVE_COMMENT: { desks: ["DAP", "PRESS"], phases: ALL_PHASES },
  PROPOSE_CORRECTION: { desks: ["PRESS", "DAP"], phases: [7, 8, 9] },
  DECIDE_CHANGE: { desks: ["DAP"], phases: [7, 8, 9, 10] },
  APPLY_CHANGE: { desks: ["PRESS"], phases: [7, 8, 9, 10] },
  SIGN_OFF_FINAL_PROOF: { desks: ["DAP"], phases: [8] },
  ADVANCE: { desks: ["PRESS"], phases: [7, 8, 9] },
  SEND_BACK: { desks: ["DAP"], phases: [8, 9, 10] },
  RECORD_PUBLICATION: { desks: ["PRESS", "DAP"], phases: [9, 10] },
  PROPOSE_ERRATUM: { desks: ["PRESS", "DAP"], phases: [10] },
  RECORD_PRINT_RUN: { desks: ["PRESS", "DAP"], phases: [9, 10] },
  LOCK_CYCLE: { desks: ["DAP"], phases: [10] },
};

/** Who uploads each kind of file, and when. */
const UPLOADS: Record<EditionFileKind, { desks: Desk[]; phases: number[] }> = {
  SENATE_MINUTES: { desks: ["DAP"], phases: [6] },
  // DEC14: Press starts on the Senate pack before the vote (proofs June 4 and 11).
  PROOF: { desks: ["PRESS"], phases: [6, 7, 8] },
  FINAL_PROOF: { desks: ["PRESS"], phases: [8] },
  PUBLISHED: { desks: ["PRESS"], phases: [9, 10] },
};

/** Who may read each kind of file. */
const FILE_READERS: Record<EditionFileKind, Desk[]> = {
  SENATE_MINUTES: ["DAP"],
  PROOF: ["DAP", "PRESS"],
  FINAL_PROOF: ["DAP", "PRESS"],
  PUBLISHED: ["DAP", "PRESS"],
};

function deskOf(role: UserRole): Desk | null {
  if (role === "ADMIN" || role === "SUPER_ADMIN") return "DAP";
  if (role === "PRESS") return "PRESS";
  if (role === "REGISTRY") return "REGISTRY";
  return null;
}

/** Steps that aren't a phase's work: a Super Administrator takes them as Academic Planning. */
const NO_OVERRIDE: EditionAction[] = ["COMMENT", "RESOLVE_COMMENT"];

/**
 * Site restructure, Stage 2 (December 2, 2026; decision 4): the bulletin's
 * milestones are the Super Administrator's to confirm. Officers prepare them;
 * Babcock Press keeps its own steps.
 */
export const DIRECTOR_MILESTONES: EditionAction[] = [
  "LOCK_SENATE_PACK",
  "RECORD_SENATE_DECISION",
  "REFER_BACK",
  "SIGN_OFF_FINAL_PROOF",
  "RECORD_PUBLICATION",
  "LOCK_CYCLE",
];

/** OWNER when it's the user's desk; OVERRIDE for a Super Administrator otherwise. */
function standing(role: UserRole, desks: Desk[], action?: EditionAction): "OWNER" | "OVERRIDE" | null {
  if (action && DIRECTOR_MILESTONES.includes(action) && desks.includes("DAP")) {
    if (role === "SUPER_ADMIN") return "OWNER";
    if (role === "ADMIN") return null;
  }
  if (desks.some((desk) => DESK_ROLE[desk] === role)) return "OWNER";
  if (role === "SUPER_ADMIN") return action && NO_OVERRIDE.includes(action) && desks.includes("DAP") ? "OWNER" : "OVERRIDE";
  return null;
}

function readReason(value: unknown, min: number, what: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < min) throw new EditionError(`Give ${what} of at least ${min} characters.`);
  return text.slice(0, 500);
}

function readText(value: unknown, what: string, { min = 1, max = 4000, required = true } = {}): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) {
    if (required) throw new EditionError(`Enter ${what}.`);
    return null;
  }
  if (text.length < min) throw new EditionError(`Enter ${what} (at least ${min} characters).`);
  if (text.length > max) throw new EditionError(`Keep ${what} under ${max} characters.`);
  return text;
}

function readPastDate(value: unknown, what: string, now: Date): DateKey {
  if (!isDateKey(value)) throw new EditionError(`Enter ${what}.`);
  const today = dateKeyAt(now);
  if (value > today) throw new EditionError(`${what[0].toUpperCase()}${what.slice(1)} can't be in the future.`);
  if (daysBetween(value, today) > OLDEST_MEETING_DAYS) throw new EditionError(`Check ${what}: it is more than a year ago.`);
  return value;
}

const dateOnly = (key: DateKey) => new Date(`${key}T00:00:00.000Z`);
const keyOf = (date: Date | null | undefined) => (date ? date.toISOString().slice(0, 10) : null);
const hashOf = (data: unknown) => createHash("sha256").update(stableJson(data)).digest("hex");
/** Plain JSON for a Json column (dates become ISO strings, as they read back). */
const toJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

/** The cycle the edition belongs to: the running one, or the last with an edition. */
async function currentCycle() {
  const running = await prisma.reviewCycle.findFirst({
    where: { isActive: true, archivedAt: null },
    orderBy: { startedAt: "desc" },
    select: { id: true, name: true, closedAt: true },
  });
  if (running) return running;
  const last = await prisma.bulletinEdition.findFirst({
    where: { cycle: { archivedAt: null } },
    orderBy: { createdAt: "desc" },
    select: { cycle: { select: { id: true, name: true, closedAt: true } } },
  });
  return last?.cycle ?? null;
}

async function cycleCalendar(cycleId: string): Promise<WorkingCalendar> {
  const cycle = await prisma.reviewCycle.findUniqueOrThrow({
    where: { id: cycleId },
    select: { workingWeek: true, holidays: { select: { date: true } }, quietPeriods: { select: { fromDate: true, toDate: true } } },
  });
  return {
    workingWeek: (cycle.workingWeek.length ? cycle.workingWeek : ["MON", "TUE", "WED", "THU", "FRI"]) as Weekday[],
    holidays: cycle.holidays.map((holiday) => keyOf(holiday.date)!),
    breaks: cycle.quietPeriods.map((period) => ({ from: keyOf(period.fromDate)!, to: keyOf(period.toDate)! })),
  };
}

/** "2027-2031" from "2027-2031 Bulletin Development Cycle". */
export function editionYears(cycleName: string): string | null {
  const match = cycleName.match(/(\d{4})\s*[-–]\s*(\d{4})/);
  return match ? `${match[1]}–${match[2]}` : null;
}

// ---------------------------------------------------------------------------
// Versions and the text

/** A fixed version's data: the whole bulletin, and what Senate decided. */
export type VersionData = {
  bulletin: BulletinData;
  /** N6: the summary of changes by school that goes with the Senate pack. */
  changesBySchool: SchoolChanges[];
  senate?: { meetingDate: DateKey; resolution: string };
  amendments?: { number: number; programme: string | null; location: string | null; description: string }[];
  /** FINAL: the changes applied since the approved master (names, and ids). */
  applied?: string[];
  appliedIds?: string[];
};
export type SchoolChanges = { school: string; schoolCode: string; programmes: { code: string; name: string; summary: string | null }[] };

function summaryOfChanges(data: BulletinData): SchoolChanges[] {
  const schools = new Map<string, SchoolChanges>();
  for (const programme of data.programmes) {
    const school = schools.get(programme.schoolCode) ?? { school: programme.school, schoolCode: programme.schoolCode, programmes: [] };
    const summary = cleanText(programme.content?.sectionG?.content ?? "") || null;
    school.programmes.push({ code: programme.code, name: programme.name, summary });
    schools.set(programme.schoolCode, school);
  }
  return [...schools.values()];
}

/** BulletinData back from JSON (generatedAt is a string there). */
export function bulletinFrom(json: unknown): BulletinData {
  const data = json as BulletinData & { generatedAt: string | Date };
  return { ...data, generatedAt: new Date(data.generatedAt) };
}

const toChange = (row: { kind: string; number: number; programme: string | null; before: string | null; after: string | null }): TextChange => ({
  kind: row.kind,
  number: row.number,
  programme: row.programme,
  before: row.before,
  after: row.after,
});

type Db = Prisma.TransactionClient | typeof prisma;

async function latestVersion(db: Db, editionId: string, kind: string) {
  return db.editionVersion.findFirst({ where: { editionId, kind }, orderBy: { createdAt: "desc" } });
}

/**
 * The text as it stands: the last final version (or, before the final
 * sign-off, the approved master) with every change applied after it.
 */
export async function currentText(db: Db, editionId: string) {
  const final = await latestVersion(db, editionId, "FINAL");
  const master = await latestVersion(db, editionId, "APPROVED_MASTER");
  const base = final ?? master;
  if (!base) return null;
  const data = base.data as unknown as VersionData;
  // A final already holds the changes applied before it.
  const included = new Set(data.appliedIds ?? []);
  const applied = (
    await db.editionChange.findMany({
      where: { editionId, status: "APPLIED" },
      orderBy: [{ appliedAt: "asc" }, { kind: "asc" }, { number: "asc" }],
    })
  ).filter((change) => !included.has(change.id));
  const result = applyTextChanges(data.bulletin as unknown as EditionText, applied.map(toChange));
  if (!result.ok) throw new EditionError(`The current text can't be worked out: ${result.message}`, 409);
  return { base, data, text: result.text as unknown as BulletinData, applied };
}

// ---------------------------------------------------------------------------
// Email

async function emailPeople(
  roles: UserRole[],
  heading: string,
  intro: string,
  details: [string, string][],
): Promise<number> {
  if (!isEmailConfigured()) return 0;
  const people = await prisma.user.findMany({ where: { isActive: true, role: { in: roles } }, select: { email: true, firstName: true } });
  let sent = 0;
  for (const person of people) {
    const content = renderEmail({
      heading,
      intro: `Hello ${person.firstName}, ${intro}`,
      details,
      link: `${getSiteUrl()}/edition`,
      linkLabel: "Open the Bulletin Edition",
    });
    if (await sendEmail({ to: [person.email], subject: heading, ...content }).catch(() => false)) sent += 1;
  }
  return sent;
}

// ---------------------------------------------------------------------------
// What the page shows

type Names = Map<string, string>;
async function namesOf(ids: (string | null | undefined)[]): Promise<Names> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return new Map();
  const people = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, firstName: true, lastName: true } });
  return new Map(people.map((person) => [person.id, `${person.firstName} ${person.lastName}`.trim()]));
}

export async function editionView(user: ApiUser, now = new Date()) {
  const desk = deskOf(user.role);
  if (!desk) throw new EditionError("Only Academic Planning and Babcock Press use the Bulletin Edition.", 403);
  const cycle = await currentCycle();
  if (!cycle) return { cycle: null, desk };
  const edition = await prisma.bulletinEdition.findUnique({
    where: { cycleId: cycle.id },
    include: {
      versions: { select: { id: true, kind: true, label: true, hash: true, createdAt: true, createdById: true }, orderBy: { createdAt: "asc" } },
      events: { orderBy: { at: "desc" }, take: 80 },
      changes: { orderBy: [{ kind: "asc" }, { number: "asc" }] },
      files: { orderBy: { uploadedAt: "desc" } },
      comments: { orderBy: { createdAt: "asc" } },
      publications: { orderBy: { createdAt: "desc" } },
      printRuns: { orderBy: { createdAt: "desc" } },
    },
  });
  const phase = edition?.phase ?? SENATE_PHASE;
  const locked = Boolean(edition?.lockedAt);
  const voted = Boolean(edition?.senateRecordedAt);
  const today = dateKeyAt(now);

  const [cyclePhases, drafts] = await Promise.all([
    prisma.cyclePhase.findMany({ where: { cycleId: cycle.id, phase: { gte: SENATE_PHASE } }, orderBy: { phase: "asc" } }),
    prisma.submission.findMany({
      where: { cycleId: cycle.id },
      select: {
        id: true,
        currentPhase: true,
        status: true,
        programme: { select: { name: true, code: true, department: { select: { name: true, school: { select: { name: true, code: true } } } } } },
      },
    }),
  ]);
  const consolidated = drafts.filter((draft) => draft.currentPhase >= SENATE_PHASE && draft.status === "APPROVED");
  const notYet = drafts
    .filter((draft) => !(draft.currentPhase >= SENATE_PHASE && draft.status === "APPROVED"))
    .sort((a, b) => b.currentPhase - a.currentPhase || a.programme.name.localeCompare(b.programme.name));

  const names = await namesOf([
    edition?.senatePackLockedById,
    edition?.registryReceivedById,
    edition?.senateRecordedById,
    edition?.finalProofSignedOffById,
    edition?.lockedById,
    ...(edition?.versions.map((version) => version.createdById) ?? []),
    ...(edition?.events.map((event) => event.actorId) ?? []),
    ...(edition?.changes.flatMap((change) => [change.proposedById, change.decidedById, change.appliedById]) ?? []),
    ...(edition?.files.map((file) => file.uploadedById) ?? []),
    ...(edition?.comments.map((comment) => comment.authorId) ?? []),
    ...(edition?.publications.map((publication) => publication.recordedById) ?? []),
    ...(edition?.printRuns.map((run) => run.recordedById) ?? []),
  ]);
  const nameOf = (id: string | null | undefined) => (id ? (names.get(id) ?? "Someone") : null);

  const can = (action: EditionAction) => {
    const spec = ACTIONS[action];
    if (locked || !spec.phases.includes(phase)) return false;
    return standing(user.role, spec.desks) !== null;
  };
  const canUpload = (kind: EditionFileKind) => !locked && UPLOADS[kind].phases.includes(phase) && standing(user.role, UPLOADS[kind].desks) !== null;
  const seesFile = (kind: string) => FILE_READERS[kind as EditionFileKind]?.includes(desk) ?? false;
  const versionVisible = (kind: string) =>
    desk === "DAP" || kind === "SENATE_PACK" || (desk === "PRESS" && voted);

  const phaseRows = EDITION_PHASES.map((item) => {
    const row = cyclePhases.find((candidate) => candidate.phase === item.phase);
    const opensAt = keyOf(row?.opensAt ?? row?.baselineOpensAt);
    const dueAt = keyOf(row?.dueAt ?? row?.baselineDueAt);
    return {
      phase: item.phase,
      name: item.name,
      owner: item.owner,
      opensAt,
      dueAt,
      daysLeft: dueAt ? daysBetween(today, dueAt) : null,
      state: locked || item.phase < phase ? "DONE" : item.phase === phase ? "CURRENT" : "LATER",
    };
  });

  const changes = (edition?.changes ?? []).map((change) => ({
    id: change.id,
    kind: change.kind,
    number: change.number,
    name: changeName(change),
    programme: change.programme,
    location: change.location,
    description: change.description,
    before: change.before,
    after: change.after,
    status: change.status,
    response: change.response,
    proposedBy: nameOf(change.proposedById),
    decidedBy: nameOf(change.decidedById),
    decidedAt: change.decidedAt?.toISOString() ?? null,
    appliedBy: nameOf(change.appliedById),
    appliedAt: change.appliedAt?.toISOString() ?? null,
  }));
  const files = (edition?.files ?? [])
    .filter((file) => seesFile(file.kind))
    .map((file) => ({
      id: file.id,
      kind: file.kind,
      round: file.round,
      name: file.name,
      size: file.size,
      note: file.note,
      uploadedBy: nameOf(file.uploadedById),
      uploadedAt: file.uploadedAt.toISOString(),
      comments: desk === "REGISTRY" ? [] : (edition?.comments ?? [])
        .filter((comment) => comment.fileId === file.id)
        .map((comment) => ({ id: comment.id, body: comment.body, author: nameOf(comment.authorId), at: comment.createdAt.toISOString(), resolved: Boolean(comment.resolvedAt) })),
    }));
  const minutes = edition?.senateMinutesFileKey
    ? (edition.files.find((file) => file.fileKey === edition.senateMinutesFileKey) ?? null)
    : null;

  const view = {
    cycle: { id: cycle.id, name: cycle.name, years: editionYears(cycle.name) },
    desk,
    override: user.role === "SUPER_ADMIN",
    edition: {
      exists: Boolean(edition),
      phase,
      phaseName: editionPhaseName(phase),
      locked,
      lockedAt: edition?.lockedAt?.toISOString() ?? null,
      lockedBy: nameOf(edition?.lockedById),
    },
    phases: phaseRows,
    programmes: {
      consolidated: consolidated.length,
      total: drafts.length,
      notYet:
        desk === "DAP"
          ? notYet.slice(0, 120).map((draft) => ({
              id: draft.id,
              programme: draft.programme.name,
              code: draft.programme.code,
              school: draft.programme.department.school.name,
              phase: draft.currentPhase,
              status: draft.status,
            }))
          : [],
      consolidatedList:
        desk === "DAP"
          ? consolidated
              .map((draft) => ({ id: draft.id, programme: draft.programme.name, code: draft.programme.code, school: draft.programme.department.school.name }))
              .sort((a, b) => a.school.localeCompare(b.school) || a.programme.localeCompare(b.programme))
          : [],
      schools: [...new Map(consolidated.map((draft) => [draft.programme.department.school.code, draft.programme.department.school.name])).entries()]
        .map(([code, name]) => ({ code, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    },
    senatePack: edition?.senatePackVersionId
      ? {
          versionId: edition.senatePackVersionId,
          lockedAt: edition.senatePackLockedAt?.toISOString() ?? null,
          lockedBy: nameOf(edition.senatePackLockedById),
          receivedAt: edition.registryReceivedAt?.toISOString() ?? null,
          receivedBy: nameOf(edition.registryReceivedById),
        }
      : null,
    senate: voted
      ? {
          meetingDate: keyOf(edition!.senateMeetingDate),
          resolution: edition!.senateResolution,
          minutesFileId: minutes && seesFile("SENATE_MINUTES") ? minutes.id : null,
          recordedAt: edition!.senateRecordedAt!.toISOString(),
          recordedBy: nameOf(edition!.senateRecordedById),
          replannedAt: edition!.replannedAt?.toISOString() ?? null,
          shortBy: edition!.replanShortBy,
        }
      : null,
    finalProof: edition?.finalProofSignedOffAt
      ? { signedOffAt: edition.finalProofSignedOffAt.toISOString(), signedOffBy: nameOf(edition.finalProofSignedOffById) }
      : null,
    versions: (edition?.versions ?? [])
      .filter((version) => versionVisible(version.kind))
      .map((version) => ({ id: version.id, kind: version.kind, label: version.label, hash: version.hash, createdAt: version.createdAt.toISOString(), createdBy: nameOf(version.createdById) })),
    amendments: voted || desk === "DAP" ? changes.filter((change) => change.kind === "AMENDMENT") : [],
    corrections: desk === "REGISTRY" ? [] : changes.filter((change) => change.kind === "CORRECTION"),
    errata: changes.filter((change) => change.kind === "ERRATUM"),
    files,
    generalComments:
      desk === "REGISTRY"
        ? []
        : (edition?.comments ?? [])
            .filter((comment) => !comment.fileId)
            .map((comment) => ({ id: comment.id, body: comment.body, author: nameOf(comment.authorId), at: comment.createdAt.toISOString(), resolved: Boolean(comment.resolvedAt) })),
    publications: (edition?.publications ?? []).map((publication) => ({
      id: publication.id,
      version: publication.version,
      publishedOn: keyOf(publication.publishedOn),
      links: publication.links as Record<string, string>,
      recipients: publication.recipients,
      recordedBy: nameOf(publication.recordedById),
    })),
    printRuns: (edition?.printRuns ?? []).map((run) => ({ id: run.id, copies: run.copies, printedOn: keyOf(run.printedOn), note: run.note, recordedBy: nameOf(run.recordedById) })),
    events:
      desk === "REGISTRY"
        ? []
        : (edition?.events ?? []).map((event) => ({
            id: event.id,
            phase: event.phase,
            action: event.action,
            note: event.note,
            actor: nameOf(event.actorId),
            at: event.at.toISOString(),
            flagged: Boolean((event.details as { override?: unknown } | null)?.override),
          })),
    advance: ADVANCE_LABELS[phase] ?? null,
    publicationLinks: PUBLICATION_LINKS,
    can: Object.fromEntries((Object.keys(ACTIONS) as EditionAction[]).map((action) => [action, can(action)])) as Record<EditionAction, boolean>,
    /** Steps the caller takes only through an override (a Super Administrator on another desk's step). */
    viaOverride: Object.fromEntries(
      (Object.keys(ACTIONS) as EditionAction[]).map((action) => [action, standing(user.role, ACTIONS[action].desks, action) === "OVERRIDE"]),
    ) as Record<EditionAction, boolean>,
    uploadViaOverride: user.role === "SUPER_ADMIN",
    canUpload: {
      SENATE_MINUTES: canUpload("SENATE_MINUTES"),
      PROOF: canUpload("PROOF"),
      FINAL_PROOF: canUpload("FINAL_PROOF"),
      PUBLISHED: canUpload("PUBLISHED"),
    },
    canExport: {
      draft: desk === "DAP",
      package: desk !== "REGISTRY",
    },
  };
  return view;
}
export type EditionView = Awaited<ReturnType<typeof editionView>>;

// ---------------------------------------------------------------------------
// Steps

type Body = Record<string, unknown>;
type Context = {
  user: ApiUser;
  edition: BulletinEdition;
  cycle: { id: string; name: string };
  override: string | null;
  now: Date;
};

async function event(
  tx: Prisma.TransactionClient,
  context: Context,
  action: string,
  note: string,
  details: Record<string, unknown> = {},
  phase = context.edition.phase,
) {
  await tx.editionEvent.create({
    data: {
      editionId: context.edition.id,
      phase,
      action,
      note,
      details: { ...details, ...(context.override && { override: context.override }) } as Prisma.InputJsonValue,
      actorId: context.user.id,
      actorRole: context.user.role,
    },
  });
  await recordActivity(
    {
      actorId: context.user.id,
      action: `EDITION_${action}`,
      entityType: "REVIEW_CYCLE",
      entityId: context.cycle.id,
      description: `${note}${context.override ? ` Override: ${context.override}` : ""}`,
      metadata: { editionId: context.edition.id, phase, ...details, ...(context.override && { override: context.override, flagged: true }) },
      cycleId: context.cycle.id,
    },
    tx,
  );
}

function readChangeInput(body: Body) {
  return {
    programme: readText(body.programme, "the programme's code", { required: false, max: 40 })?.toUpperCase() ?? null,
    location: readText(body.location, "where it is", { required: false, max: 200 }),
    description: readText(body.description, "what changes", { min: 3, max: 2000 })!,
    before: typeof body.before === "string" && body.before.length > 0 ? body.before.slice(0, 4000) : null,
    after: typeof body.after === "string" ? body.after.slice(0, 4000) : null,
  };
}

function checkTextChange(text: EditionText, change: ReturnType<typeof readChangeInput> & { kind: string; number: number }) {
  if (change.programme && !findProgramme(text, change.programme)) {
    throw new EditionError(`${changeName(change)}: ${change.programme} isn't a programme in this bulletin. Use the programme's code.`);
  }
  if (change.before !== null) {
    if (!change.programme) throw new EditionError(`${changeName(change)}: name the programme whose text it changes.`);
    const result = applyTextChange(text, { ...change, after: change.after ?? "" });
    if (!result.ok) throw new EditionError(result.message);
  }
}

async function nextNumber(tx: Prisma.TransactionClient, editionId: string, kind: string) {
  const last = await tx.editionChange.findFirst({ where: { editionId, kind }, orderBy: { number: "desc" }, select: { number: true } });
  return (last?.number ?? 0) + 1;
}

async function lockSenatePack(context: Context, body: Body) {
  const { edition, cycle } = context;
  if (edition.senateRecordedAt) throw new EditionError("Senate's decision is recorded; the pack can't change now.", 409);
  const bulletin = await generateInstitutionBulletin({ cycleId: cycle.id, consolidatedOnly: true });
  if (bulletin.programmes.length === 0) {
    throw new EditionError("No programme is Consolidated yet. Programmes are Consolidated when DAP approves them for Senate at Phase 5.", 409);
  }
  const years = editionYears(cycle.name);
  bulletin.title = `Babcock University Academic Bulletin${years ? ` ${years}` : ""}`;
  const data: VersionData = { bulletin, changesBySchool: summaryOfChanges(bulletin) };
  const note = readText(body.note, "a note", { required: false, max: 500 });
  const notConsolidated = await prisma.submission.count({
    where: { cycleId: cycle.id, NOT: { currentPhase: { gte: SENATE_PHASE }, status: "APPROVED" } },
  });
  const relock = Boolean(edition.senatePackVersionId);
  const label = `Senate pack, ${formatLongDate(dateKeyAt(context.now))}${relock ? " (locked again)" : ""}`;
  await prisma.$transaction(async (tx) => {
    const version = await tx.editionVersion.create({
      data: { editionId: edition.id, kind: "SENATE_PACK", label, data: toJson(data), hash: hashOf(data), createdById: context.user.id },
    });
    await tx.bulletinEdition.update({
      where: { id: edition.id },
      data: {
        senatePackVersionId: version.id,
        senatePackLockedAt: context.now,
        senatePackLockedById: context.user.id,
        registryReceivedAt: null,
        registryReceivedById: null,
      },
    });
    await event(
      tx,
      context,
      "SENATE_PACK_LOCKED",
      `Locked the Senate pack: ${bulletin.programmes.length} Consolidated programmes${notConsolidated ? `; ${notConsolidated} not Consolidated left out` : ""}.${note ? ` Note: ${note}` : ""}`,
      { versionId: version.id, programmes: bulletin.programmes.length, notConsolidated, relock },
    );
  });
  // Appendix C: Babcock Press hears when the Senate pack is ready.
  await emailPeople(["PRESS"], "The Senate pack is ready", "Academic Planning has locked the Senate pack of the bulletin.", [
    ["Programmes", String(bulletin.programmes.length)],
    ["Locked", formatLongDate(dateKeyAt(context.now))],
  ]);
  return { message: `The Senate pack is locked with ${bulletin.programmes.length} programmes.` };
}

async function confirmReceipt(context: Context) {
  const { edition } = context;
  if (!edition.senatePackVersionId) throw new EditionError("There's no Senate pack to receive yet.", 409);
  if (edition.registryReceivedAt) throw new EditionError("The pack's receipt is already recorded.", 409);
  await prisma.$transaction(async (tx) => {
    await tx.bulletinEdition.update({ where: { id: edition.id }, data: { registryReceivedAt: context.now, registryReceivedById: context.user.id } });
    await event(tx, context, "SENATE_PACK_RECEIVED", "Recorded that the Senate pack was received.", { versionId: edition.senatePackVersionId });
  });
  return { message: "Receipt confirmed." };
}

async function recordSenateDecision(context: Context, body: Body) {
  const { edition, cycle, now } = context;
  if (!edition.senatePackVersionId) throw new EditionError("Lock the Senate pack first.", 409);
  if (edition.senateRecordedAt) throw new EditionError("Senate's decision is already recorded.", 409);
  const meetingDate = readPastDate(body.meetingDate, "the date of the Senate meeting", now);
  const resolution = readText(body.resolution, "the Senate resolution number", { max: 200 })!;
  const minutesFileId = typeof body.minutesFileId === "string" ? body.minutesFileId : "";
  const minutes = await prisma.editionFile.findFirst({ where: { id: minutesFileId, editionId: edition.id, kind: "SENATE_MINUTES" } });
  if (!minutes) throw new EditionError("Upload the Senate minutes (PDF) first, then record the decision.", 400, "EVIDENCE_REQUIRED");
  const pack = await prisma.editionVersion.findUniqueOrThrow({ where: { id: edition.senatePackVersionId } });
  const packData = pack.data as unknown as VersionData;
  const rawAmendments = Array.isArray(body.amendments) ? (body.amendments as Body[]) : [];
  if (rawAmendments.length > 300) throw new EditionError("Record at most 300 amendments at once.");
  const amendments = rawAmendments.map((raw, index) => ({ ...readChangeInput(raw), kind: "AMENDMENT", number: index + 1 }));
  for (const amendment of amendments) checkTextChange(packData.bulletin as unknown as EditionText, amendment);

  const calendar = await cycleCalendar(cycle.id);
  const publicationRow = await prisma.cyclePhase.findUnique({ where: { cycleId_phase: { cycleId: cycle.id, phase: PUBLICATION_PHASE } } });
  const publicationDue = keyOf(publicationRow?.dueAt ?? publicationRow?.baselineDueAt) ?? PUBLICATION_DUE_DEFAULT;
  const plan = planPressPhases(meetingDate, publicationDue, calendar);

  const master: VersionData = {
    ...packData,
    senate: { meetingDate, resolution },
    amendments: amendments.map(({ number, programme, location, description }) => ({ number, programme, location, description })),
  };
  await prisma.$transaction(async (tx) => {
    const version = await tx.editionVersion.create({
      data: {
        editionId: edition.id,
        kind: "APPROVED_MASTER",
        label: `Approved master (Senate ${resolution}, ${formatLongDate(meetingDate)})`,
        data: toJson(master),
        hash: hashOf(master),
        createdById: context.user.id,
      },
    });
    for (const amendment of amendments) {
      await tx.editionChange.create({
        data: {
          editionId: edition.id,
          kind: "AMENDMENT",
          number: amendment.number,
          programme: amendment.programme,
          location: amendment.location,
          description: amendment.description,
          before: amendment.before,
          after: amendment.before !== null ? (amendment.after ?? "") : null,
          // Senate approved them; Babcock Press applies them.
          status: "APPROVED",
          proposedById: context.user.id,
          decidedById: context.user.id,
          decidedAt: now,
        },
      });
    }
    await tx.bulletinEdition.update({
      where: { id: edition.id },
      data: {
        phase: COPY_EDITING_PHASE,
        senateMeetingDate: dateOnly(meetingDate),
        senateResolution: resolution,
        senateMinutesFileKey: minutes.fileKey,
        senateRecordedAt: now,
        senateRecordedById: context.user.id,
        approvedMasterVersionId: version.id,
        replannedAt: now,
        replanShortBy: plan.short ? plan.shortBy : null,
      },
    });
    await replanPressPhases(tx, cycle.id, plan);
    await event(
      tx,
      context,
      "SENATE_DECISION_RECORDED",
      `Recorded Senate's approval: resolution ${resolution} of ${formatLongDate(meetingDate)}, with ${amendments.length} amendment${amendments.length === 1 ? "" : "s"}.`,
      { meetingDate, resolution, amendments: amendments.length, versionId: version.id },
      SENATE_PHASE,
    );
    await event(tx, context, "PRESS_REPLANNED", describePlan(plan), { plan }, COPY_EDITING_PHASE);
  });

  const details: [string, string][] = [
    ["Senate vote", formatLongDate(meetingDate)],
    ["Resolution", resolution],
    ["Amendments", String(amendments.length)],
    ...plan.phases.map((item): [string, string] => [
      editionPhaseName(item.phase),
      `${formatLongDate(item.opensAt)} to ${formatLongDate(item.dueAt)} (${item.workingDays} working day${item.workingDays === 1 ? "" : "s"})`,
    ]),
  ];
  // Appendix C: Babcock Press hears of the vote with the re-planned dates.
  await emailPeople(["PRESS"], "Senate has approved the bulletin", "Senate's decision is recorded and Babcock Press's dates are re-planned from the vote.", details);
  // C7: fewer than 6 working days left: DAP and Babcock Press are alerted at once.
  if (plan.short) {
    await emailPeople(
      ["ADMIN", "SUPER_ADMIN", "PRESS"],
      "Alert: too few working days before June 30",
      `only ${plan.workingDays} working day${plan.workingDays === 1 ? "" : "s"} remain between the Senate vote and the publication date, fewer than the 6 Babcock Press needs.`,
      details,
    );
  }
  return { message: "Senate's decision is recorded. Copy-Editing has started.", plan };
}

export function describePlan(plan: PressPlan): string {
  const parts = plan.phases.map(
    (item) => `${editionPhaseName(item.phase)} ${formatLongDate(item.opensAt)} to ${formatLongDate(item.dueAt)} (${item.workingDays} working days)`,
  );
  return `Re-planned Babcock Press from the vote of ${formatLongDate(plan.voteDate)}: ${parts.join("; ")}.${plan.short ? ` Only ${plan.workingDays} working days remain: DAP and Babcock Press alerted.` : ""}`;
}

/** C7: writes the re-planned dates of Phases 7 to 9 into the cycle's calendar. */
async function replanPressPhases(tx: Prisma.TransactionClient, cycleId: string, plan: PressPlan) {
  for (const item of plan.phases) {
    await tx.cyclePhase.updateMany({
      where: { cycleId, phase: item.phase },
      data: { opensAt: dateOnly(item.opensAt), dueAt: dateOnly(item.dueAt) },
    });
  }
}

/** A referral's due date: optional, a calendar date after today. */
function readReferralDueDate(value: unknown, now: Date): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
    throw new EditionError("Give the due date as a calendar date.");
  }
  if (raw <= now.toISOString().slice(0, 10)) throw new EditionError("The due date must be after today.");
  return raw;
}

async function referBack(context: Context, body: Body) {
  const { edition, cycle } = context;
  if (edition.senateRecordedAt) throw new EditionError("Senate's decision is recorded; programmes can't be referred back now.", 409);
  const reason = readReason(body.reason, REASON_MIN, "what Senate asked for");
  // Stage 3: the Super Administrator sets when the referred programmes are due back.
  const dueDate = readReferralDueDate(body.dueDate, context.now);
  const ids = Array.isArray(body.submissionIds) ? body.submissionIds.filter((id): id is string => typeof id === "string") : [];
  if (ids.length === 0) throw new EditionError("Choose the programmes Senate referred back.");
  const drafts = await prisma.submission.findMany({
    where: { id: { in: ids }, cycleId: cycle.id, currentPhase: SENATE_PHASE, status: "APPROVED" },
    select: { id: true, programme: { select: { name: true } } },
  });
  if (drafts.length !== new Set(ids).size) throw new EditionError("Only Consolidated programmes of this cycle can be referred back.", 409);
  await prisma.$transaction(async (tx) => {
    for (const draft of drafts) {
      const transition = await tx.phaseTransition.create({
        data: {
          submissionId: draft.id,
          fromPhase: SENATE_PHASE,
          toPhase: SENATE_PHASE - 1,
          action: "RETURN",
          remarks: `Referred back by Senate: ${reason}`,
          ...(dueDate && { dueAt: new Date(`${dueDate}T00:00:00.000Z`) }),
          actorRole: context.user.role,
          contentHash: await bulletinContentHash(tx, draft.id),
          ...(context.override && { phaseOverride: { reason: context.override, role: context.user.role } }),
          performedById: context.user.id,
        },
      });
      await linkStateChangeToLedger(tx, transition.id);
      await tx.submission.update({ where: { id: draft.id }, data: { currentPhase: SENATE_PHASE - 1, status: "IN_REVIEW", approvedAt: null } });
    }
    // The locked pack no longer matches: DAP locks it again once they are back.
    await tx.bulletinEdition.update({
      where: { id: edition.id },
      data: { senatePackVersionId: null, senatePackLockedAt: null, senatePackLockedById: null, registryReceivedAt: null, registryReceivedById: null },
    });
    await event(
      tx,
      context,
      "SENATE_REFERRED_BACK",
      `Senate referred ${drafts.length} programme${drafts.length === 1 ? "" : "s"} back to Consolidation (${drafts.map((draft) => draft.programme.name).join(", ")})${dueDate ? `, due back ${dueDate}` : ""}. ${reason}`,
      { submissionIds: drafts.map((draft) => draft.id), reason, ...(dueDate && { dueDate }) },
    );
  });
  return { message: `${drafts.length} programme${drafts.length === 1 ? " is" : "s are"} back at Consolidation. Lock the Senate pack again once they are Consolidated.` };
}

async function comment(context: Context, body: Body) {
  const text = readText(body.body, "the comment", { min: 2, max: 2000 })!;
  const fileId = typeof body.fileId === "string" && body.fileId ? body.fileId : null;
  if (fileId) {
    const file = await prisma.editionFile.findFirst({ where: { id: fileId, editionId: context.edition.id, kind: { in: ["PROOF", "FINAL_PROOF"] } } });
    if (!file) throw new EditionError("Comments go on a proof of this edition.", 404);
  }
  await prisma.$transaction(async (tx) => {
    await tx.editionComment.create({ data: { editionId: context.edition.id, fileId, authorId: context.user.id, body: text } });
    await event(tx, context, "COMMENTED", `Commented${fileId ? " on a proof" : ""}: ${text.slice(0, 140)}`, { fileId });
  });
  return { message: "Comment added." };
}

async function resolveComment(context: Context, body: Body) {
  const found = await prisma.editionComment.findFirst({ where: { id: String(body.commentId ?? ""), editionId: context.edition.id } });
  if (!found) throw new EditionError("That comment isn't on this edition.", 404);
  if (found.resolvedAt) return { message: "Already resolved." };
  await prisma.editionComment.update({ where: { id: found.id }, data: { resolvedAt: context.now } });
  return { message: "Marked resolved." };
}

async function proposeChange(context: Context, body: Body, kind: "CORRECTION" | "ERRATUM") {
  const { edition } = context;
  const input = readChangeInput(body);
  const current = await currentText(prisma, edition.id);
  if (!current) throw new EditionError("There's no approved text yet.", 409);
  // DAP's own correction or erratum needs no second approval.
  const byDap = deskOf(context.user.role) === "DAP" && !context.override;
  const created = await prisma.$transaction(async (tx) => {
    const number = await nextNumber(tx, edition.id, kind);
    checkTextChange(current.text as unknown as EditionText, { ...input, kind, number });
    const row = await tx.editionChange.create({
      data: {
        editionId: edition.id,
        kind,
        number,
        ...input,
        after: input.before !== null ? (input.after ?? "") : null,
        status: byDap ? "APPROVED" : "PROPOSED",
        proposedById: context.user.id,
        ...(byDap && { decidedById: context.user.id, decidedAt: context.now }),
      },
    });
    await event(tx, context, `${kind}_PROPOSED`, `${changeName(row)} ${byDap ? "recorded by DAP" : "proposed"}: ${input.description.slice(0, 160)}`, { changeId: row.id });
    return row;
  });
  return { message: `${changeName(created)} ${byDap ? "is approved; Babcock Press applies it." : "is waiting for DAP's approval."}` };
}

async function decideChange(context: Context, body: Body) {
  const change = await prisma.editionChange.findFirst({ where: { id: String(body.changeId ?? ""), editionId: context.edition.id } });
  if (!change) throw new EditionError("That change isn't on this edition.", 404);
  if (change.status !== "PROPOSED") throw new EditionError(`${changeName(change)} is already decided.`, 409);
  const approve = body.decision === "APPROVE";
  if (!approve && body.decision !== "DECLINE") throw new EditionError("Approve or decline the change.");
  const response = approve
    ? readText(body.response, "a note", { required: false, max: 1000 })
    : readReason(body.response, REASON_MIN, "the reason for declining");
  await prisma.$transaction(async (tx) => {
    await tx.editionChange.update({
      where: { id: change.id },
      data: { status: approve ? "APPROVED" : "DECLINED", response, decidedById: context.user.id, decidedAt: context.now },
    });
    await event(tx, context, approve ? "CHANGE_APPROVED" : "CHANGE_DECLINED", `${approve ? "Approved" : "Declined"} ${changeName(change)}.${response ? ` ${response}` : ""}`, { changeId: change.id });
  });
  return { message: `${changeName(change)} ${approve ? "approved" : "declined"}.` };
}

async function applyChange(context: Context, body: Body) {
  const { edition } = context;
  const change = await prisma.editionChange.findFirst({ where: { id: String(body.changeId ?? ""), editionId: edition.id } });
  if (!change) throw new EditionError("That change isn't on this edition.", 404);
  if (change.status === "APPLIED") throw new EditionError(`${changeName(change)} is already applied.`, 409);
  if (change.status !== "APPROVED") throw new EditionError(`${changeName(change)} needs DAP's approval before it is applied.`, 409);
  if (change.kind === "ERRATUM" && edition.phase !== ERRATA_PHASE) throw new EditionError("Errata are applied in Errata and Archiving.", 409);
  if (change.kind !== "ERRATUM" && edition.phase === ERRATA_PHASE) {
    throw new EditionError("The bulletin is published; a change now is an erratum.", 409);
  }
  const current = await currentText(prisma, edition.id);
  if (!current) throw new EditionError("There's no approved text yet.", 409);
  const result = applyTextChange(current.text as unknown as EditionText, toChange(change));
  if (!result.ok) throw new EditionError(result.message, 409);
  await prisma.$transaction(async (tx) => {
    await tx.editionChange.update({ where: { id: change.id }, data: { status: "APPLIED", appliedById: context.user.id, appliedAt: context.now } });
    await event(tx, context, "CHANGE_APPLIED", `Applied ${changeName(change)}${change.before !== null ? " to the text" : ""}.`, { changeId: change.id });
  });
  return { message: `${changeName(change)} applied.` };
}

/** N7: the approved master against the text as it stands, each difference with its authority. */
export async function compareMasterWithFinal(editionId: string) {
  const master = await latestVersion(prisma, editionId, "APPROVED_MASTER");
  if (!master) return null;
  const current = await currentText(prisma, editionId);
  if (!current) return null;
  const applied = await prisma.editionChange.findMany({ where: { editionId, status: "APPLIED" }, orderBy: { appliedAt: "asc" } });
  const masterText = (master.data as unknown as VersionData).bulletin as unknown as EditionText;
  const differences = compareTexts(masterText, current.text as unknown as EditionText, applied.map(toChange));
  return {
    master: { id: master.id, label: master.label, hash: master.hash },
    against: { id: current.base.id, label: current.base.label, kind: current.base.kind, pendingApplied: current.applied.length },
    differences,
    unauthorised: differences.filter((difference) => difference.authorisedBy.length === 0).length,
    applied: applied.map(changeName),
  };
}

async function signOffFinalProof(context: Context, body: Body) {
  const { edition } = context;
  if (edition.finalProofSignedOffAt) throw new EditionError("The final proof is already signed off.", 409);
  const finalProof = await prisma.editionFile.findFirst({ where: { editionId: edition.id, kind: "FINAL_PROOF" }, orderBy: { uploadedAt: "desc" } });
  if (!finalProof) throw new EditionError("Babcock Press uploads the final proof first.", 409, "EVIDENCE_REQUIRED");
  const open = await prisma.editionChange.findMany({
    where: { editionId: edition.id, kind: { in: ["AMENDMENT", "CORRECTION"] }, status: { in: ["PROPOSED", "APPROVED"] } },
    select: { kind: true, number: true, status: true },
  });
  if (open.length > 0) {
    throw new EditionError(
      `Settle these first: ${open.map((change) => `${changeName(change)} (${change.status === "PROPOSED" ? "waiting for DAP" : "not applied"})`).join(", ")}.`,
      409,
      "CHANGES_OPEN",
    );
  }
  const comparison = await compareMasterWithFinal(edition.id);
  if (comparison && comparison.unauthorised > 0) {
    throw new EditionError(`${comparison.unauthorised} text difference${comparison.unauthorised === 1 ? " has" : "s have"} no amendment or correction behind ${comparison.unauthorised === 1 ? "it" : "them"}.`, 409, "UNAUTHORISED_CHANGES");
  }
  const current = await currentText(prisma, edition.id);
  if (!current) throw new EditionError("There's no approved text yet.", 409);
  const note = readText(body.note, "a note", { required: false, max: 500 });
  const data: VersionData = {
    ...current.data,
    bulletin: current.text,
    applied: comparison?.applied ?? [],
    appliedIds: [...(current.data.appliedIds ?? []), ...current.applied.map((change) => change.id)],
  };
  await prisma.$transaction(async (tx) => {
    const version = await tx.editionVersion.create({
      data: {
        editionId: edition.id,
        kind: "FINAL",
        label: `Final, signed off ${formatLongDate(dateKeyAt(context.now))}`,
        data: toJson(data),
        hash: hashOf(data),
        createdById: context.user.id,
      },
    });
    await tx.bulletinEdition.update({ where: { id: edition.id }, data: { finalProofSignedOffAt: context.now, finalProofSignedOffById: context.user.id } });
    await event(tx, context, "FINAL_PROOF_SIGNED_OFF", `Signed off the final proof (${finalProof.name}).${note ? ` ${note}` : ""}`, { versionId: version.id, fileId: finalProof.id });
  });
  await emailPeople(["PRESS"], "The final proof is signed off", "Academic Planning has signed off the bulletin's final proof.", [["Final proof", finalProof.name]]);
  return { message: "The final proof is signed off." };
}

async function advance(context: Context) {
  const { edition } = context;
  const phase = edition.phase;
  if (phase === COPY_EDITING_PHASE) {
    const unapplied = await prisma.editionChange.findMany({ where: { editionId: edition.id, kind: "AMENDMENT", status: { not: "APPLIED" } }, select: { kind: true, number: true } });
    if (unapplied.length > 0) {
      throw new EditionError(`Apply every Senate amendment first: ${unapplied.map(changeName).join(", ")}.`, 409, "EVIDENCE_REQUIRED");
    }
  } else if (phase === TYPESETTING_PHASE) {
    if (!edition.finalProofSignedOffAt) throw new EditionError("DAP signs off the final proof first.", 409, "EVIDENCE_REQUIRED");
  } else if (phase === PUBLICATION_PHASE) {
    if ((await prisma.editionPublication.count({ where: { editionId: edition.id } })) === 0) {
      throw new EditionError("Record the publication first: version, links, date and recipients.", 409, "EVIDENCE_REQUIRED");
    }
  } else {
    throw new EditionError("This phase doesn't close this way.", 409);
  }
  await prisma.$transaction(async (tx) => {
    await tx.bulletinEdition.update({ where: { id: edition.id }, data: { phase: phase + 1 } });
    await event(tx, context, "PHASE_CLOSED", `Closed ${editionPhaseName(phase)}; the bulletin is at ${editionPhaseName(phase + 1)}.`, { from: phase, to: phase + 1 }, phase);
  });
  return { message: `On to ${editionPhaseName(phase + 1)}.` };
}

async function sendBack(context: Context, body: Body) {
  const { edition } = context;
  const reason = readReason(body.reason, REASON_MIN, "a reason");
  const to = edition.phase - 1;
  await prisma.$transaction(async (tx) => {
    await tx.bulletinEdition.update({
      where: { id: edition.id },
      // Back to Typesetting or earlier: the final proof is signed off again.
      data: { phase: to, ...(to <= TYPESETTING_PHASE && { finalProofSignedOffAt: null, finalProofSignedOffById: null }) },
    });
    await event(tx, context, "SENT_BACK", `Sent the bulletin back to ${editionPhaseName(to)}. ${reason}`, { from: edition.phase, to, reason });
  });
  await emailPeople(["PRESS"], `The bulletin is back at ${editionPhaseName(to)}`, `Academic Planning sent the bulletin back to ${editionPhaseName(to)}.`, [["Why", reason]]);
  return { message: `Back at ${editionPhaseName(to)}.` };
}

function readLink(value: unknown, label: string): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new EditionError(`${label}: enter a full web address starting with https://.`);
  }
  if (url.protocol !== "https:") throw new EditionError(`${label}: use an https:// address.`);
  return url.toString().slice(0, 1000);
}

async function recordPublication(context: Context, body: Body) {
  const version = readText(body.version, "the version published", { max: 120 })!;
  const publishedOn = readPastDate(body.publishedOn, "the date the copies went out", context.now);
  const raw = (body.links && typeof body.links === "object" ? body.links : {}) as Record<string, unknown>;
  const links: Record<string, string> = {};
  for (const item of PUBLICATION_LINKS) {
    const link = readLink(raw[item.key], item.label);
    if (link) links[item.key] = link;
  }
  if (!links.fullPdf && !links.webEdition) throw new EditionError("Give at least the full bulletin's PDF or the web edition's address.");
  const recipients = readText(body.recipients, "who received the copies", { min: 5, max: 2000 })!;
  await prisma.$transaction(async (tx) => {
    const row = await tx.editionPublication.create({
      data: { editionId: context.edition.id, version, publishedOn: dateOnly(publishedOn), links, recipients, recordedById: context.user.id },
    });
    await event(tx, context, "PUBLICATION_RECORDED", `Recorded the digital publication of ${version} on ${formatLongDate(publishedOn)}.`, { publicationId: row.id });
  });
  return { message: "Publication recorded." };
}

async function recordPrintRun(context: Context, body: Body) {
  const copies = Number(body.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 1_000_000) throw new EditionError("Enter how many copies were printed.");
  const printedOn = readPastDate(body.printedOn, "the date printed", context.now);
  const note = readText(body.note, "a note", { required: false, max: 500 });
  await prisma.$transaction(async (tx) => {
    await tx.editionPrintRun.create({ data: { editionId: context.edition.id, copies, printedOn: dateOnly(printedOn), note, recordedById: context.user.id } });
    await event(tx, context, "PRINT_RUN_RECORDED", `Recorded a print run of ${copies} copies on ${formatLongDate(printedOn)}.`, { copies });
  });
  return { message: "Print run recorded." };
}

async function lockCycle(context: Context, body: Body) {
  const { edition, cycle } = context;
  if (body.confirm !== LOCK_WORD) throw new EditionError(`Type ${LOCK_WORD} to lock the cycle.`);
  const open = await prisma.editionChange.findMany({
    where: { editionId: edition.id, status: { in: ["PROPOSED", "APPROVED"] } },
    select: { kind: true, number: true },
  });
  if (open.length > 0) throw new EditionError(`Settle these first: ${open.map(changeName).join(", ")}.`, 409, "CHANGES_OPEN");
  const current = await currentText(prisma, edition.id);
  if (!current) throw new EditionError("There's no final text to keep.", 409);
  await prisma.$transaction(async (tx) => {
    let finalId = current.base.id;
    // Errata applied since the final sign-off: keep the text with them.
    if (current.base.kind !== "FINAL" || current.applied.length > 0) {
      const data: VersionData = {
        ...current.data,
        bulletin: current.text,
        applied: [...(current.data.applied ?? []), ...current.applied.map(changeName)],
        appliedIds: [...(current.data.appliedIds ?? []), ...current.applied.map((change) => change.id)],
      };
      const version = await tx.editionVersion.create({
        data: { editionId: edition.id, kind: "FINAL", label: "Final, as locked", data: toJson(data), hash: hashOf(data), createdById: context.user.id },
      });
      finalId = version.id;
    }
    await tx.bulletinEdition.update({ where: { id: edition.id }, data: { lockedAt: context.now, lockedById: context.user.id } });
    await tx.reviewCycle.update({ where: { id: cycle.id }, data: { closedAt: context.now } });
    await event(tx, context, "CYCLE_LOCKED", "Locked the cycle. Its final text is kept as the starting point for the next cycle.", { finalVersionId: finalId });
  });
  return { message: "The cycle is locked. Its final text is kept for the next cycle." };
}

/** N9: the last locked edition's final text, the next cycle's starting point. */
export async function nextCycleStartingPoint() {
  const edition = await prisma.bulletinEdition.findFirst({ where: { lockedAt: { not: null } }, orderBy: { lockedAt: "desc" }, select: { id: true } });
  if (!edition) return null;
  const final = await latestVersion(prisma, edition.id, "FINAL");
  return final ? { versionId: final.id, label: final.label, data: final.data as unknown as VersionData } : null;
}

/** Loads the edition for a step, checks who may take it and the override reason. */
async function contextFor(user: ApiUser, desks: Desk[], phases: number[], body: Body, now: Date, action?: EditionAction): Promise<Context> {
  const who = standing(user.role, desks, action);
  if (!who) throw new EditionError("That step isn't yours.", 403);
  const cycle = await currentCycle();
  if (!cycle) throw new EditionError("There's no review cycle running.", 409);
  const edition = await prisma.bulletinEdition.upsert({ where: { cycleId: cycle.id }, create: { cycleId: cycle.id }, update: {} });
  if (edition.lockedAt) throw new EditionError("The cycle is locked; nothing changes now.", 409);
  if (!phases.includes(edition.phase)) {
    throw new EditionError(`That step isn't taken at ${editionPhaseName(edition.phase)}.`, 409, "WRONG_PHASE");
  }
  let override: string | null = null;
  if (who === "OVERRIDE") {
    const reason = typeof body.overrideReason === "string" ? body.overrideReason.trim() : "";
    if (reason.length < PHASE_OVERRIDE_REASON_LENGTH.min) {
      throw new EditionError(
        `This step belongs to ${desks.map((desk) => (desk === "DAP" ? "Academic Planning" : desk === "PRESS" ? "Babcock Press" : "the Registry")).join(" or ")}. Acting on it is an override: give a reason of at least ${PHASE_OVERRIDE_REASON_LENGTH.min} characters; it is flagged.`,
        400,
        "OVERRIDE_REASON_REQUIRED",
      );
    }
    override = reason.slice(0, PHASE_OVERRIDE_REASON_LENGTH.max);
  }
  return { user, edition, cycle, override, now };
}

export async function runEditionAction(user: ApiUser, body: Body, now = new Date()) {
  const action = body.action as EditionAction;
  const spec = ACTIONS[action];
  if (!spec) throw new EditionError("Unknown step.");
  const context = await contextFor(user, spec.desks, spec.phases, body, now, action);
  switch (action) {
    case "LOCK_SENATE_PACK":
      return lockSenatePack(context, body);
    case "CONFIRM_RECEIPT":
      return confirmReceipt(context);
    case "RECORD_SENATE_DECISION":
      return recordSenateDecision(context, body);
    case "REFER_BACK":
      return referBack(context, body);
    case "COMMENT":
      return comment(context, body);
    case "RESOLVE_COMMENT":
      return resolveComment(context, body);
    case "PROPOSE_CORRECTION":
      return proposeChange(context, body, "CORRECTION");
    case "PROPOSE_ERRATUM":
      return proposeChange(context, body, "ERRATUM");
    case "DECIDE_CHANGE":
      return decideChange(context, body);
    case "APPLY_CHANGE":
      return applyChange(context, body);
    case "SIGN_OFF_FINAL_PROOF":
      return signOffFinalProof(context, body);
    case "ADVANCE":
      return advance(context);
    case "SEND_BACK":
      return sendBack(context, body);
    case "RECORD_PUBLICATION":
      return recordPublication(context, body);
    case "RECORD_PRINT_RUN":
      return recordPrintRun(context, body);
    case "LOCK_CYCLE":
      return lockCycle(context, body);
  }
}

// ---------------------------------------------------------------------------
// Files

export async function uploadEditionFile(
  user: ApiUser,
  input: { kind: unknown; round?: unknown; note?: unknown; overrideReason?: unknown; file: File },
  now = new Date(),
) {
  const kind = input.kind as EditionFileKind;
  const rule = UPLOADS[kind];
  if (!rule) throw new EditionError("Choose what the file is.");
  const context = await contextFor(user, rule.desks, rule.phases, { overrideReason: input.overrideReason }, now);
  if (input.file.size > EDITION_FILE_MAX_BYTES) throw new EditionError("The file is larger than 60 MB. Upload a smaller PDF.", 413);
  const data = Buffer.from(await input.file.arrayBuffer());
  if (!looksLikePdf(data)) throw new EditionError("Upload a PDF file.");
  const round = kind === "PROOF" ? Number(input.round) : null;
  if (kind === "PROOF" && (!Number.isInteger(round) || round! < 1 || round! > 9)) throw new EditionError("Say which round of proofs this is.");
  const note = readText(input.note, "a note", { required: false, max: 500 });
  const key = editionFileKeyFor(context.edition.id);
  await putFile(key, data, "application/pdf");
  const name = (input.file.name || "file.pdf").replace(/[^\w .()-]+/g, "").slice(0, 120) || "file.pdf";
  const file = await prisma.$transaction(async (tx) => {
    const row = await tx.editionFile.create({
      data: { editionId: context.edition.id, kind, round, name, fileKey: key, size: data.length, note, uploadedById: user.id },
    });
    const what = kind === "PROOF" ? `round ${round} proof` : kind === "FINAL_PROOF" ? "final proof" : kind === "PUBLISHED" ? "published file" : "Senate minutes";
    await event(tx, context, "FILE_UPLOADED", `Uploaded the ${what}: ${name}.`, { fileId: row.id, kind, round });
    return row;
  });
  if (kind === "PROOF" || kind === "FINAL_PROOF") {
    await emailPeople(["ADMIN"], kind === "PROOF" ? `Proofs, round ${round}, are in` : "The final proof is in", "Babcock Press has uploaded proofs of the bulletin for your comments.", [["File", name]]);
  }
  return { id: file.id, name: file.name };
}

export async function readEditionFile(user: ApiUser, fileId: string) {
  const desk = deskOf(user.role);
  if (!desk) throw new EditionError("Not found", 404);
  const file = await prisma.editionFile.findUnique({ where: { id: fileId } });
  if (!file || !FILE_READERS[file.kind as EditionFileKind]?.includes(desk) || !isEditionFileKeyFor(file.editionId, file.fileKey)) {
    throw new EditionError("Not found", 404);
  }
  const stored = await getFile(file.fileKey);
  if (!stored) throw new EditionError("Not found", 404);
  return { name: file.name, data: stored.data };
}

// ---------------------------------------------------------------------------
// Copies of the bulletin (N5)

/**
 * The whole bulletin's data for a copy: a fixed version, the text as it
 * stands, or (DAP only) the consolidated draft made now from the
 * Consolidated programmes.
 */
export async function bulletinForCopy(user: ApiUser, which: string) {
  const desk = deskOf(user.role);
  if (!desk) throw new EditionError("Not found", 404);
  const cycle = await currentCycle();
  if (!cycle) throw new EditionError("There's no review cycle running.", 409);
  const years = editionYears(cycle.name);
  if (which === "draft") {
    if (desk !== "DAP") throw new EditionError("The consolidated draft is Academic Planning's.", 403);
    const bulletin = await generateInstitutionBulletin({ cycleId: cycle.id, consolidatedOnly: true });
    if (bulletin.programmes.length === 0) throw new EditionError("No programme is Consolidated yet.", 409);
    bulletin.title = `Babcock University Academic Bulletin${years ? ` ${years}` : ""}`;
    return { bulletin, label: "Consolidated draft", kind: "DRAFT", years, changes: [] as unknown[], versionData: null };
  }
  const edition = await prisma.bulletinEdition.findUnique({ where: { cycleId: cycle.id } });
  if (!edition) throw new EditionError("Not found", 404);
  const voted = Boolean(edition.senateRecordedAt);
  const changes = await prisma.editionChange.findMany({
    where: { editionId: edition.id },
    orderBy: [{ kind: "asc" }, { number: "asc" }],
    select: { kind: true, number: true, programme: true, location: true, description: true, before: true, after: true, status: true },
  });
  if (which === "current") {
    if (desk === "REGISTRY" || (desk === "PRESS" && !voted)) throw new EditionError("Not found", 404);
    const current = await currentText(prisma, edition.id);
    if (!current) throw new EditionError("There's no approved text yet.", 409);
    return { bulletin: current.text, label: "Current text", kind: "CURRENT", years, changes, versionData: current.data };
  }
  const version = await prisma.editionVersion.findFirst({ where: { id: which, editionId: edition.id } });
  if (!version) throw new EditionError("Not found", 404);
  const visible = desk === "DAP" || version.kind === "SENATE_PACK" || (desk === "PRESS" && voted);
  if (!visible) throw new EditionError("Not found", 404);
  const data = version.data as unknown as VersionData;
  return {
    bulletin: bulletinFrom(data.bulletin),
    label: version.label,
    kind: version.kind,
    years,
    hash: version.hash,
    changes: desk === "REGISTRY" ? [] : version.kind === "SENATE_PACK" ? [] : changes,
    versionData: data,
  };
}

export async function compareForUser(user: ApiUser) {
  const desk = deskOf(user.role);
  if (desk !== "DAP" && desk !== "PRESS") throw new EditionError("Not found", 404);
  const cycle = await currentCycle();
  const edition = cycle ? await prisma.bulletinEdition.findUnique({ where: { cycleId: cycle.id }, select: { id: true, senateRecordedAt: true } }) : null;
  if (!edition?.senateRecordedAt) throw new EditionError("The comparison starts once Senate's decision is recorded.", 409);
  return compareMasterWithFinal(edition.id);
}
