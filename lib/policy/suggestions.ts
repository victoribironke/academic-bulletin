/**
 * The new Academic Policy, written with the Heads and Deans (site
 * restructure, Stage 3; DAP's decision 8, December 2, 2026).
 *
 * - January 21 to February 25 (re-planned December 15, 2026; DAP, December 2:
 *   January 12 to February 16; first January 5 to March 9): a Head of Department suggests a change to any section of the
 *   Super Administrator's draft (lib/policy/draft.ts; the current policy until
 *   the draft begins), or a new section, with the new wording and the reason. Coordinators suggest through their Head. The school's Dean
 *   endorses (perhaps editing the wording) or declines each, with a note, and
 *   may add the school's own.
 * - February 26 to April 30: DAP accepts, merges or declines each, with a reason
 *   the author sees. Suggestions that change a rule the bulletin's checks use
 *   (credits, loads, programme length) are flagged.
 * - By May 14: the Super Administrator approves the policy the accepted
 *   suggestions make, for the Senate pack; once Senate approves it, it becomes
 *   the current Academic Policy.
 * DAP may make its own suggestions at any time (the SIWES semester rule is
 * the first). The dates are the Super Administrator's to change.
 *
 * Server only.
 */
import type { Prisma, UserRole } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { ApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { getRoleDisplayName } from "@/lib/auth";
import { type DateKey, dateKeyAt, formatLongDate } from "@/lib/calendar/dates";
import { readPolicyBase } from "@/lib/policy/library";
import { type PolicyDocument, type PolicySection, policyAnchor } from "@/lib/policy/sections";

export class PolicySuggestionError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
    readonly code?: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// The calendar

export const POLICY_WINDOW_KEY = "policy:suggestion-window";

export type PolicyWindow = { opens: DateKey; closes: DateKey; consolidationCloses: DateKey; approveBy: DateKey };

// DAP, December 2, 2026: the Super Administrator drafts the policy over the
// Heads' 70 days (December 17 to February 25, re-planned December 15); Heads and
// Deans read, comment and suggest from the midpoint, January 21, to February 25.
export const DEFAULT_POLICY_WINDOW: PolicyWindow = {
  opens: "2027-01-21" as DateKey,
  closes: "2027-02-25" as DateKey,
  consolidationCloses: "2027-04-30" as DateKey,
  approveBy: "2027-05-14" as DateKey,
};

export type PolicyStage = "BEFORE" | "SUGGESTING" | "CONSOLIDATING" | "APPROVING";

export function policyStage(today: string, window: PolicyWindow): PolicyStage {
  if (today < window.opens) return "BEFORE";
  if (today <= window.closes) return "SUGGESTING";
  if (today <= window.consolidationCloses) return "CONSOLIDATING";
  return "APPROVING";
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The dates, as the Super Administrator set them, else the defaults. */
export async function readPolicyWindow(): Promise<PolicyWindow> {
  const row = await prisma.appSetting.findUnique({ where: { key: POLICY_WINDOW_KEY }, select: { value: true } });
  const value = (row?.value ?? {}) as Partial<Record<keyof PolicyWindow, unknown>>;
  const pick = (key: keyof PolicyWindow) => (typeof value[key] === "string" && DATE.test(value[key] as string) ? (value[key] as DateKey) : DEFAULT_POLICY_WINDOW[key]);
  return { opens: pick("opens"), closes: pick("closes"), consolidationCloses: pick("consolidationCloses"), approveBy: pick("approveBy") };
}

export async function savePolicyWindow(input: Partial<Record<keyof PolicyWindow, unknown>>, actor: ApiUser): Promise<PolicyWindow> {
  if (actor.role !== "SUPER_ADMIN") throw new PolicySuggestionError("Only the Super Administrator sets the policy's dates.", 403);
  const keys: (keyof PolicyWindow)[] = ["opens", "closes", "consolidationCloses", "approveBy"];
  const window = {} as PolicyWindow;
  for (const key of keys) {
    const raw = typeof input[key] === "string" ? (input[key] as string).trim() : "";
    if (!DATE.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) throw new PolicySuggestionError("Give every date as a calendar date.");
    window[key] = raw as DateKey;
  }
  if (!(window.opens <= window.closes && window.closes < window.consolidationCloses && window.consolidationCloses <= window.approveBy)) {
    throw new PolicySuggestionError("The dates must run in order: suggestions open, suggestions close, consolidation ends, approval.");
  }
  await prisma.appSetting.upsert({
    where: { key: POLICY_WINDOW_KEY },
    create: { key: POLICY_WINDOW_KEY, value: window, updatedById: actor.id },
    update: { value: window, updatedById: actor.id },
  });
  await recordActivity({
    actorId: actor.id,
    action: "POLICY_WINDOW_SET",
    entityType: "POLICY",
    entityId: null,
    description: `Set the new Academic Policy's dates: suggestions ${formatLongDate(window.opens)} to ${formatLongDate(window.closes)}, consolidation to ${formatLongDate(window.consolidationCloses)}, approval by ${formatLongDate(window.approveBy)}.`,
  });
  return window;
}

// ---------------------------------------------------------------------------
// Suggestions

export const SUGGESTION_LIMITS = { textMin: 20, textMax: 20_000, reasonMin: 20, reasonMax: 2_000, titleMax: 200, noteMax: 2_000, noteMin: 10 } as const;

export const SUGGESTION_STATUS_LABELS: Record<string, string> = {
  SUGGESTED: "With the Dean",
  ENDORSED: "Endorsed, with DAP",
  DEAN_DECLINED: "Declined by the Dean",
  WITHDRAWN: "Withdrawn",
  ACCEPTED: "Accepted",
  MERGED: "Merged",
  DECLINED: "Declined by DAP",
};

/** Words that suggest a change to a rule the bulletin's checks use: flagged for DAP. */
const CHECK_RULE_WORDS =
  /\b(credit units?|credits?|academic load|course load|minimum load|maximum load|semester load|cgpa|grade point average|programme length|duration of (the )?programme|years of study|minimum duration|maximum duration)\b/i;

export const touchesCheckRules = (text: string) => CHECK_RULE_WORDS.test(text);

const DAP_ROLES: UserRole[] = ["ADMIN", "SUPER_ADMIN"];
const isDap = (user: ApiUser) => DAP_ROLES.includes(user.role);

type Row = Prisma.PolicySuggestionGetPayload<{
  include: { author: { select: { id: true; title: true; firstName: true; lastName: true; role: true } }; mergedInto: { select: { id: true; sectionTitle: true } } };
}>;

export type SuggestionView = {
  id: string;
  kind: "CHANGE" | "NEW_SECTION";
  sectionId: string | null;
  sectionTitle: string;
  /** The wording as it stands: DAP's, else the Dean's, else the author's. */
  wording: string;
  proposedText: string;
  reason: string;
  status: string;
  statusLabel: string;
  origin: "HOD" | "DEAN" | "DAP";
  from: string;
  author: string;
  createdAt: string;
  dean: { note: string | null; by: string | null; at: string | null; edited: boolean } | null;
  dap: { note: string | null; by: string | null; at: string | null } | null;
  mergedInto: { id: string; sectionTitle: string } | null;
  touchesChecks: boolean;
  mine: boolean;
  can: { edit: boolean; withdraw: boolean; endorse: boolean; deanDecline: boolean; accept: boolean; merge: boolean; decline: boolean; flag: boolean; reconsider: boolean };
};

const personName = (person: { title: string | null; firstName: string; lastName: string }) =>
  [person.title, person.firstName, person.lastName].filter(Boolean).join(" ");

/** Who sees which suggestions: DAP all; a Dean their school's; a department its own; everyone DAP's own. */
function visibleTo(user: ApiUser): Prisma.PolicySuggestionWhereInput {
  const notWithdrawn: Prisma.PolicySuggestionWhereInput = { OR: [{ status: { not: "WITHDRAWN" } }, { authorId: user.id }] };
  if (isDap(user)) return notWithdrawn;
  const scope: Prisma.PolicySuggestionWhereInput[] = [{ origin: "DAP" }];
  if (user.role === "DEAN" && user.schoolId) scope.push({ schoolId: user.schoolId });
  if ((user.role === "HOD" || user.role === "PROGRAMME_COORDINATOR") && user.departmentId) scope.push({ departmentId: user.departmentId });
  return { AND: [notWithdrawn, { OR: scope }] };
}

function actionsFor(user: ApiUser, row: Row, stage: PolicyStage): SuggestionView["can"] {
  const mine = row.authorId === user.id;
  const undecidedByDap = !row.dapAt;
  const deanOfSchool = user.role === "DEAN" && Boolean(user.schoolId) && user.schoolId === row.schoolId;
  const dapMayDecide = isDap(user) && (row.status === "ENDORSED" || (row.status === "SUGGESTED" && stage !== "SUGGESTING" && stage !== "BEFORE"));
  const ownOpen = mine && undecidedByDap && (row.status === "SUGGESTED" || (row.status === "ENDORSED" && row.origin !== "HOD"));
  return {
    edit: ownOpen && (row.origin === "DAP" || stage === "SUGGESTING"),
    withdraw: ownOpen,
    endorse: deanOfSchool && row.status === "SUGGESTED" && stage === "SUGGESTING",
    deanDecline: deanOfSchool && row.status === "SUGGESTED" && stage === "SUGGESTING",
    accept: dapMayDecide,
    merge: dapMayDecide,
    decline: dapMayDecide,
    flag: isDap(user) && row.status !== "WITHDRAWN",
    reconsider: isDap(user) && ["ACCEPTED", "MERGED", "DECLINED"].includes(row.status),
  };
}

function view(user: ApiUser, row: Row, stage: PolicyStage, names: Map<string, string>, units: Map<string, string>): SuggestionView {
  const from =
    row.origin === "DAP"
      ? "Directorate of Academic Planning"
      : (row.departmentId && units.get(row.departmentId)) || (row.schoolId && units.get(row.schoolId)) || "";
  return {
    id: row.id,
    kind: row.kind === "NEW_SECTION" ? "NEW_SECTION" : "CHANGE",
    sectionId: row.sectionId,
    sectionTitle: row.sectionTitle,
    wording: row.acceptedText ?? row.endorsedText ?? row.proposedText,
    proposedText: row.proposedText,
    reason: row.reason,
    status: row.status,
    statusLabel: SUGGESTION_STATUS_LABELS[row.status] ?? row.status,
    origin: row.origin as SuggestionView["origin"],
    from,
    author: `${personName(row.author)}, ${getRoleDisplayName(row.author.role)}`,
    createdAt: row.createdAt.toISOString(),
    dean: row.deanAt ? { note: row.deanNote, by: row.deanById ? (names.get(row.deanById) ?? null) : null, at: row.deanAt.toISOString(), edited: Boolean(row.endorsedText) } : null,
    dap: row.dapAt ? { note: row.dapNote, by: row.dapById ? (names.get(row.dapById) ?? null) : null, at: row.dapAt.toISOString() } : null,
    mergedInto: row.mergedInto,
    touchesChecks: row.touchesChecks,
    mine: row.authorId === user.id,
    can: actionsFor(user, row, stage),
  };
}

const ROW_INCLUDE = {
  author: { select: { id: true, title: true, firstName: true, lastName: true, role: true } },
  mergedInto: { select: { id: true, sectionTitle: true } },
} as const;

export type SuggestionList = {
  window: PolicyWindow;
  stage: PolicyStage;
  today: string;
  can: { suggest: boolean; approve: boolean; setDates: boolean };
  counts: { total: number; withDeans: number; endorsed: number; accepted: number; merged: number; declined: number };
  suggestions: SuggestionView[];
  approved: { id: string; label: string; at: string; isCurrent: boolean } | null;
};

export async function listSuggestions(user: ApiUser, now: Date): Promise<SuggestionList> {
  const window = await readPolicyWindow();
  const today = dateKeyAt(now);
  const stage = policyStage(today, window);
  const rows = await prisma.policySuggestion.findMany({ where: visibleTo(user), include: ROW_INCLUDE, orderBy: [{ createdAt: "desc" }] });
  const deciders = [...new Set(rows.flatMap((row) => [row.deanById, row.dapById]).filter((id): id is string => Boolean(id)))];
  const unitIds = [...new Set(rows.flatMap((row) => [row.departmentId, row.schoolId]).filter((id): id is string => Boolean(id)))];
  const [people, departments, schools, approved] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: deciders } }, select: { id: true, title: true, firstName: true, lastName: true } }),
    prisma.department.findMany({ where: { id: { in: unitIds } }, select: { id: true, name: true } }),
    prisma.school.findMany({ where: { id: { in: unitIds } }, select: { id: true, name: true } }),
    prisma.policyVersion.findFirst({ where: { approvedForSenateAt: { not: null } }, orderBy: { approvedForSenateAt: "desc" }, select: { id: true, label: true, approvedForSenateAt: true, isCurrent: true } }),
  ]);
  const names = new Map(people.map((person) => [person.id, personName(person)]));
  const units = new Map([...departments, ...schools].map((unit) => [unit.id, unit.name]));
  const counted = rows.filter((row) => row.status !== "WITHDRAWN");
  return {
    window,
    stage,
    today,
    can: {
      suggest: isDap(user) || ((user.role === "HOD" || user.role === "DEAN") && stage === "SUGGESTING"),
      approve: user.role === "SUPER_ADMIN",
      setDates: user.role === "SUPER_ADMIN",
    },
    counts: {
      total: counted.length,
      withDeans: counted.filter((row) => row.status === "SUGGESTED").length,
      endorsed: counted.filter((row) => row.status === "ENDORSED").length,
      accepted: counted.filter((row) => row.status === "ACCEPTED").length,
      merged: counted.filter((row) => row.status === "MERGED").length,
      declined: counted.filter((row) => row.status === "DECLINED" || row.status === "DEAN_DECLINED").length,
    },
    suggestions: rows.map((row) => view(user, row, stage, names, units)),
    approved: approved?.approvedForSenateAt
      ? { id: approved.id, label: approved.label, at: approved.approvedForSenateAt.toISOString(), isCurrent: approved.isCurrent }
      : null,
  };
}

const readText = (value: unknown, what: string, min: number, max: number): string => {
  const text = typeof value === "string" ? value.replace(/\r/g, "").trim() : "";
  if (text.length < min) throw new PolicySuggestionError(`${what} needs at least ${min} characters.`);
  if (text.length > max) throw new PolicySuggestionError(`Keep ${what.toLowerCase()} under ${max.toLocaleString("en-US")} characters.`);
  return text;
};
const readNote = (value: unknown, required: boolean) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (required && text.length < SUGGESTION_LIMITS.noteMin) throw new PolicySuggestionError(`Say why, in at least ${SUGGESTION_LIMITS.noteMin} characters; the author sees it.`);
  if (text.length > SUGGESTION_LIMITS.noteMax) throw new PolicySuggestionError(`Keep the note under ${SUGGESTION_LIMITS.noteMax.toLocaleString("en-US")} characters.`);
  return text || null;
};

function findSection(policy: PolicyDocument, id: unknown): PolicySection | null {
  return typeof id === "string" ? (policy.sections.find((section) => section.id === id) ?? null) : null;
}

/** A Head, Dean or DAP suggests a change to a section, or a new section. */
export async function createSuggestion(user: ApiUser, input: Record<string, unknown>, now: Date) {
  const window = await readPolicyWindow();
  const stage = policyStage(dateKeyAt(now), window);
  const origin = isDap(user) ? "DAP" : user.role === "DEAN" ? "DEAN" : user.role === "HOD" ? "HOD" : null;
  if (!origin) throw new PolicySuggestionError("Heads of Department, Deans and Academic Planning make suggestions. Programme coordinators suggest through their Head.", 403);
  if (origin !== "DAP" && stage !== "SUGGESTING") {
    throw new PolicySuggestionError(
      stage === "BEFORE"
        ? `Suggestions open on ${formatLongDate(window.opens)}.`
        : `Suggestions closed on ${formatLongDate(window.closes)}; Academic Planning is consolidating them.`,
      409,
      "POLICY_WINDOW_CLOSED",
    );
  }
  if (origin === "HOD" && !user.departmentId) throw new PolicySuggestionError("Your account has no department, so it can't suggest for one.", 409);
  if (origin === "DEAN" && !user.schoolId) throw new PolicySuggestionError("Your account has no school, so it can't suggest for one.", 409);
  const policy = await readPolicyBase();
  if (!policy) throw new PolicySuggestionError("The Academic Policy couldn't be read.", 500);

  const kind = input.kind === "NEW_SECTION" ? "NEW_SECTION" : "CHANGE";
  const section = findSection(policy, input.sectionId);
  if (kind === "CHANGE" && !section) throw new PolicySuggestionError("Choose the section to change.");
  if (kind === "NEW_SECTION" && input.sectionId && !section) throw new PolicySuggestionError("Choose the section the new one follows.");
  const sectionTitle = kind === "CHANGE" ? section!.title : readText(input.title, "The new section's title", 3, SUGGESTION_LIMITS.titleMax);
  const proposedText = readText(input.text, "The new wording", SUGGESTION_LIMITS.textMin, SUGGESTION_LIMITS.textMax);
  const reason = readText(input.reason, "The reason", SUGGESTION_LIMITS.reasonMin, SUGGESTION_LIMITS.reasonMax);
  if (kind === "CHANGE" && proposedText === section!.body.trim()) throw new PolicySuggestionError("The wording is the same as the current policy; change it before suggesting.");

  const department = origin === "HOD" ? await prisma.department.findUnique({ where: { id: user.departmentId! }, select: { schoolId: true, name: true } }) : null;
  const created = await prisma.policySuggestion.create({
    data: {
      kind,
      sectionId: section?.id ?? null,
      sectionTitle,
      proposedText,
      reason,
      origin,
      status: origin === "HOD" ? "SUGGESTED" : "ENDORSED",
      schoolId: origin === "HOD" ? (department?.schoolId ?? null) : origin === "DEAN" ? user.schoolId : null,
      departmentId: origin === "HOD" ? user.departmentId : null,
      authorId: user.id,
      ...(origin === "DEAN" && { deanById: user.id, deanAt: now }),
      touchesChecks: touchesCheckRules(`${proposedText}\n${reason}`),
      baseVersionId: policy.version.id,
    },
  });
  await recordActivity({
    actorId: user.id,
    action: "POLICY_SUGGESTED",
    entityType: "POLICY_SUGGESTION",
    entityId: created.id,
    description: `Suggested ${kind === "NEW_SECTION" ? `a new section, "${sectionTitle}"` : `a change to "${sectionTitle}"`} for the new Academic Policy.`,
  });
  return { id: created.id };
}

/** Every step after a suggestion: its author's edit or withdrawal, the Dean's decision, DAP's. */
export async function actOnSuggestion(user: ApiUser, id: string, input: Record<string, unknown>, now: Date) {
  const stage = policyStage(dateKeyAt(now), await readPolicyWindow());
  const row = await prisma.policySuggestion.findUnique({ where: { id }, include: ROW_INCLUDE });
  if (!row) throw new PolicySuggestionError("That suggestion wasn't found.", 404);
  const can = actionsFor(user, row, stage);
  const action = String(input.action ?? "");
  const refuse = () => new PolicySuggestionError("That isn't open to you for this suggestion now.", 403);
  let data: Prisma.PolicySuggestionUpdateInput;
  let said: string;

  switch (action) {
    case "EDIT": {
      if (!can.edit) throw refuse();
      const proposedText = readText(input.text, "The new wording", SUGGESTION_LIMITS.textMin, SUGGESTION_LIMITS.textMax);
      const reason = readText(input.reason, "The reason", SUGGESTION_LIMITS.reasonMin, SUGGESTION_LIMITS.reasonMax);
      data = { proposedText, reason, touchesChecks: row.touchesChecks || touchesCheckRules(`${proposedText}\n${reason}`) };
      said = "Edited";
      break;
    }
    case "WITHDRAW":
      if (!can.withdraw) throw refuse();
      data = { status: "WITHDRAWN" };
      said = "Withdrew";
      break;
    case "ENDORSE": {
      if (!can.endorse) throw refuse();
      const edited = typeof input.text === "string" && input.text.trim() && input.text.trim() !== row.proposedText.trim()
        ? readText(input.text, "The wording", SUGGESTION_LIMITS.textMin, SUGGESTION_LIMITS.textMax)
        : null;
      data = { status: "ENDORSED", endorsedText: edited, deanNote: readNote(input.note, false), deanById: user.id, deanAt: now };
      said = edited ? "Endorsed, with edits," : "Endorsed";
      break;
    }
    case "DEAN_DECLINE":
      if (!can.deanDecline) throw refuse();
      data = { status: "DEAN_DECLINED", deanNote: readNote(input.note, true), deanById: user.id, deanAt: now };
      said = "Declined (Dean)";
      break;
    case "ACCEPT": {
      if (!can.accept) throw refuse();
      const current = row.endorsedText ?? row.proposedText;
      const edited = typeof input.text === "string" && input.text.trim() && input.text.trim() !== current.trim()
        ? readText(input.text, "The wording", SUGGESTION_LIMITS.textMin, SUGGESTION_LIMITS.textMax)
        : null;
      data = { status: "ACCEPTED", acceptedText: edited ?? current, dapNote: readNote(input.note, false), dapById: user.id, dapAt: now, mergedInto: { disconnect: true } };
      said = "Accepted";
      break;
    }
    case "MERGE": {
      if (!can.merge) throw refuse();
      const intoId = typeof input.intoId === "string" ? input.intoId : "";
      const into = intoId && intoId !== id ? await prisma.policySuggestion.findUnique({ where: { id: intoId }, select: { id: true, status: true, sectionTitle: true } }) : null;
      if (!into || !["ENDORSED", "ACCEPTED"].includes(into.status)) throw new PolicySuggestionError("Choose an endorsed or accepted suggestion to merge it into.");
      data = { status: "MERGED", mergedInto: { connect: { id: into.id } }, dapNote: readNote(input.note, true), dapById: user.id, dapAt: now };
      said = `Merged into the suggestion on "${into.sectionTitle}"`;
      break;
    }
    case "DECLINE":
      if (!can.decline) throw refuse();
      data = { status: "DECLINED", dapNote: readNote(input.note, true), dapById: user.id, dapAt: now };
      said = "Declined (DAP)";
      break;
    case "FLAG":
      if (!can.flag) throw refuse();
      data = { touchesChecks: input.touchesChecks === true };
      said = input.touchesChecks === true ? "Flagged as changing a rule the checks use:" : "Cleared the checks flag on";
      break;
    case "RECONSIDER":
      if (!can.reconsider) throw refuse();
      data = { status: "ENDORSED", acceptedText: null, dapNote: null, dapById: null, dapAt: null, mergedInto: { disconnect: true } };
      said = "Reopened for a decision:";
      break;
    default:
      throw new PolicySuggestionError("Unknown step.");
  }
  await prisma.policySuggestion.update({ where: { id }, data });
  await recordActivity({
    actorId: user.id,
    action: `POLICY_SUGGESTION_${action}`,
    entityType: "POLICY_SUGGESTION",
    entityId: id,
    description: `${said} the suggestion on "${row.sectionTitle}" for the new Academic Policy.`,
  });
  return { id };
}

// ---------------------------------------------------------------------------
// The new policy

export type NewPolicySection = PolicySection & { changed: boolean; added: boolean; suggestionIds: string[] };
export type NewPolicy = {
  title: string;
  intro: string;
  sections: NewPolicySection[];
  /** Sections with more than one accepted change: DAP merges them before approval. */
  conflicts: { sectionTitle: string; count: number }[];
  undecided: number;
  accepted: number;
};

/** The current policy with every accepted suggestion applied, as it would go to Senate. */
export async function buildNewPolicy(): Promise<NewPolicy> {
  const [policy, accepted, undecided] = await Promise.all([
    readPolicyBase(),
    prisma.policySuggestion.findMany({ where: { status: "ACCEPTED" }, orderBy: { dapAt: "asc" } }),
    prisma.policySuggestion.count({ where: { status: { in: ["SUGGESTED", "ENDORSED"] } } }),
  ]);
  if (!policy) throw new PolicySuggestionError("The Academic Policy couldn't be read.", 500);
  const changes = new Map<string, typeof accepted>();
  for (const row of accepted.filter((item) => item.kind === "CHANGE" && item.sectionId)) {
    changes.set(row.sectionId!, [...(changes.get(row.sectionId!) ?? []), row]);
  }
  const used = new Set(policy.sections.map((section) => section.id));
  const added = accepted.filter((item) => item.kind === "NEW_SECTION");
  const sections: NewPolicySection[] = [];
  const addAfter = (anchor: string | null, level: 1 | 2 | 3) => {
    for (const row of added.filter((item) => (item.sectionId ?? null) === anchor)) {
      let id = policyAnchor(row.sectionTitle);
      for (let n = 2; used.has(id); n += 1) id = `${policyAnchor(row.sectionTitle)}-${n}`;
      used.add(id);
      sections.push({ id, level, title: row.sectionTitle, body: (row.acceptedText ?? row.proposedText).trim(), changed: false, added: true, suggestionIds: [row.id] });
    }
  };
  for (const section of policy.sections) {
    const rows = changes.get(section.id) ?? [];
    const last = rows.at(-1);
    sections.push({
      ...section,
      body: last ? (last.acceptedText ?? last.proposedText).trim() : section.body,
      changed: Boolean(last),
      added: false,
      suggestionIds: rows.map((row) => row.id),
    });
    addAfter(section.id, section.level === 1 ? 2 : section.level);
  }
  // New sections whose place no longer exists go at the end.
  for (const row of added.filter((item) => item.sectionId && !policy.sections.some((section) => section.id === item.sectionId))) {
    sections.push({ id: policyAnchor(row.sectionTitle), level: 1, title: row.sectionTitle, body: (row.acceptedText ?? row.proposedText).trim(), changed: false, added: true, suggestionIds: [row.id] });
  }
  addAfter(null, 1);
  return {
    title: policy.title,
    intro: policy.intro,
    sections,
    conflicts: [...changes.values()].filter((rows) => rows.length > 1).map((rows) => ({ sectionTitle: rows[0].sectionTitle, count: rows.length })),
    undecided,
    accepted: accepted.length,
  };
}

export function newPolicyMarkdown(policy: NewPolicy): string {
  return [`# ${policy.title}`, policy.intro, ...policy.sections.map((section) => `${"#".repeat(section.level)} ${section.title}\n\n${section.body}`)]
    .filter((part) => part.trim())
    .join("\n\n");
}

/** The Super Administrator approves the new policy for Senate: a new version, not yet current. */
export async function approveForSenate(user: ApiUser, now: Date) {
  if (user.role !== "SUPER_ADMIN") throw new PolicySuggestionError("Only the Super Administrator approves the new policy for Senate.", 403);
  const draft = await buildNewPolicy();
  if (draft.undecided > 0) {
    throw new PolicySuggestionError(`${draft.undecided} suggestion${draft.undecided === 1 ? " is" : "s are"} still waiting for a decision.`, 409, "UNDECIDED");
  }
  if (draft.conflicts.length > 0) {
    throw new PolicySuggestionError(
      `More than one accepted change is on ${draft.conflicts.map((row) => `"${row.sectionTitle}"`).join(", ")}; merge them into one first.`,
      409,
      "CONFLICTS",
    );
  }
  const day = formatLongDate(dateKeyAt(now));
  const version = await prisma.policyVersion.create({
    data: {
      label: `New Academic Policy, approved for Senate on ${day}`,
      note: "Approved for Senate. Until Senate approves it, the current Academic Policy applies.",
      sourceName: `The current policy with ${draft.accepted} accepted suggestion${draft.accepted === 1 ? "" : "s"} from Heads, Deans and Academic Planning`,
      content: newPolicyMarkdown(draft),
      isCurrent: false,
      uploadedById: user.id,
      approvedForSenateAt: now,
      approvedById: user.id,
    },
    select: { id: true, label: true },
  });
  await recordActivity({
    actorId: user.id,
    action: "POLICY_APPROVED_FOR_SENATE",
    entityType: "POLICY",
    entityId: version.id,
    description: `Approved the new Academic Policy for Senate, with ${draft.accepted} accepted suggestion${draft.accepted === 1 ? "" : "s"}.`,
  });
  return version;
}

/** Once Senate approves it, the new policy becomes the current one. */
export async function makeNewPolicyCurrent(user: ApiUser, versionId: string) {
  if (user.role !== "SUPER_ADMIN") throw new PolicySuggestionError("Only the Super Administrator makes the new policy current.", 403);
  const version = await prisma.policyVersion.findUnique({ where: { id: versionId }, select: { id: true, label: true, approvedForSenateAt: true } });
  if (!version?.approvedForSenateAt) throw new PolicySuggestionError("Only a policy approved for Senate can become current.", 409);
  await prisma.$transaction([
    prisma.policyVersion.updateMany({ where: { isCurrent: true }, data: { isCurrent: false } }),
    prisma.policyVersion.update({ where: { id: version.id }, data: { isCurrent: true, note: null } }),
  ]);
  await recordActivity({
    actorId: user.id,
    action: "POLICY_MADE_CURRENT",
    entityType: "POLICY",
    entityId: version.id,
    description: `Made the new Academic Policy current, as Senate approved it (${version.label}).`,
  });
  return { id: version.id };
}

/** For Home and Oversight: suggestions waiting for this Dean, or for DAP. */
export async function policySuggestionsWaiting(user: ApiUser, now: Date): Promise<number> {
  if (user.role === "DEAN" && user.schoolId) return prisma.policySuggestion.count({ where: { schoolId: user.schoolId, status: "SUGGESTED" } });
  if (!isDap(user)) return 0;
  const stage = policyStage(dateKeyAt(now), await readPolicyWindow());
  return prisma.policySuggestion.count({
    where: { status: stage === "SUGGESTING" || stage === "BEFORE" ? "ENDORSED" : { in: ["ENDORSED", "SUGGESTED"] } },
  });
}
