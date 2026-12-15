/**
 * The Academic Policy that goes with the 2027-2031 bulletin, drafted by the
 * Super Administrator over the same 70 days as the Heads' drafts (DAP,
 * December 2, 2026).
 *
 * - December 17 to February 25 (re-planned December 15, 2026): the Super Administrator writes the draft,
 *   section by section (or from a whole markdown file). Academic Planning
 *   reads it throughout.
 * - From the midpoint, January 21, to February 25 (the suggestion window,
 *   lib/policy/suggestions.ts): Heads of Department and Deans read the draft,
 *   comment on any section, and suggest changes or new sections, which then
 *   follow the suggestion route (Dean, DAP, the Super Administrator).
 * - The Super Administrator, or DAP, replies to comments.
 *
 * Server only.
 */
import type { Prisma, UserRole } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { ApiUser } from "@/lib/api-auth";
import { recordActivity } from "@/lib/activity-log";
import { getRoleDisplayName } from "@/lib/auth";
import { dateKeyAt, formatLongDate } from "@/lib/calendar/dates";
import { latestDraft, readCurrentPolicyMarkdown } from "@/lib/policy/library";
import { type PolicyDocument, splitPolicy } from "@/lib/policy/sections";

export { latestDraft, readPolicyBase } from "@/lib/policy/library";
import { DraftTextError, insertSection, removeSection, replaceSection } from "@/lib/policy/draft-text";
import { type PolicyStage, type PolicyWindow, PolicySuggestionError, policyStage, readPolicyWindow } from "@/lib/policy/suggestions";

export const DRAFT_LIMITS = {
  contentMin: 200,
  contentBytes: 2_000_000,
  titleMax: 200,
  bodyMax: 50_000,
  noteMax: 300,
  commentMin: 10,
  commentMax: 4_000,
  replyMin: 2,
  replyMax: 4_000,
} as const;

/** The title a new draft starts with. */
export const DRAFT_TITLE = "Babcock University Academic Policy 2027-2031 (draft)";

const DAP_ROLES: UserRole[] = ["ADMIN", "SUPER_ADMIN"];
const isDap = (user: ApiUser) => DAP_ROLES.includes(user.role);

export type DraftAccess = {
  /** Reads the draft: DAP always; Heads, coordinators and Deans from the midpoint. */
  read: boolean;
  /** Writes it: the Super Administrator. */
  edit: boolean;
  /** Comments on a section: Heads and Deans while suggestions are open; DAP any time. */
  comment: boolean;
  /** Replies to comments: the Super Administrator and DAP. */
  reply: boolean;
};

export function draftAccess(user: ApiUser, stage: PolicyStage): DraftAccess {
  const stakeholder = user.role === "HOD" || user.role === "DEAN" || user.role === "PROGRAMME_COORDINATOR";
  return {
    read: isDap(user) || (stakeholder && stage !== "BEFORE"),
    edit: user.role === "SUPER_ADMIN",
    comment: isDap(user) || ((user.role === "HOD" || user.role === "DEAN") && stage === "SUGGESTING"),
    reply: isDap(user),
  };
}

const personName = (person: { title: string | null; firstName: string; lastName: string }) =>
  [person.title, person.firstName, person.lastName].filter(Boolean).join(" ");

export type CommentView = {
  id: string;
  sectionId: string;
  sectionTitle: string;
  body: string;
  from: string;
  author: string;
  createdAt: string;
  reply: { text: string; by: string | null; at: string } | null;
  mine: boolean;
  can: { reply: boolean; remove: boolean };
};

export type DraftView = {
  window: PolicyWindow;
  stage: PolicyStage;
  access: DraftAccess;
  /** Null when the person may not read it yet, or before the first save. */
  draft: {
    revisionId: string;
    title: string;
    intro: string;
    sections: PolicyDocument["sections"];
    savedAt: string;
    savedBy: string | null;
    revisions: number;
  } | null;
  comments: CommentView[];
};

/** Who sees which comments: DAP all; a Dean their school's; a department its own; everyone DAP's. */
function commentsVisibleTo(user: ApiUser): Prisma.PolicyCommentWhereInput {
  if (isDap(user)) return {};
  const scope: Prisma.PolicyCommentWhereInput[] = [{ origin: "DAP" }, { authorId: user.id }];
  if (user.role === "DEAN" && user.schoolId) scope.push({ schoolId: user.schoolId });
  if ((user.role === "HOD" || user.role === "PROGRAMME_COORDINATOR") && user.departmentId) scope.push({ departmentId: user.departmentId });
  return { OR: scope };
}

export async function readDraftView(user: ApiUser, now: Date): Promise<DraftView> {
  const window = await readPolicyWindow();
  const stage = policyStage(dateKeyAt(now), window);
  const access = draftAccess(user, stage);
  if (!access.read) return { window, stage, access, draft: null, comments: [] };
  const [draft, revisions, rows] = await Promise.all([
    latestDraft(),
    prisma.policyDraftRevision.count(),
    prisma.policyComment.findMany({ where: commentsVisibleTo(user), orderBy: { createdAt: "asc" } }),
  ]);
  const peopleIds = [...new Set([draft?.createdById, ...rows.flatMap((row) => [row.authorId, row.repliedById])].filter((id): id is string => Boolean(id)))];
  const unitIds = [...new Set(rows.flatMap((row) => [row.departmentId, row.schoolId]).filter((id): id is string => Boolean(id)))];
  const [people, departments, schools] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: peopleIds } }, select: { id: true, title: true, firstName: true, lastName: true, role: true } }),
    prisma.department.findMany({ where: { id: { in: unitIds } }, select: { id: true, name: true } }),
    prisma.school.findMany({ where: { id: { in: unitIds } }, select: { id: true, name: true } }),
  ]);
  const byId = new Map(people.map((person) => [person.id, person]));
  const units = new Map([...departments, ...schools].map((unit) => [unit.id, unit.name]));
  const nameOf = (id: string | null | undefined) => {
    const person = id ? byId.get(id) : undefined;
    return person ? personName(person) : null;
  };
  const document = draft ? splitPolicy(draft.content) : null;
  return {
    window,
    stage,
    access,
    draft:
      draft && document
        ? {
            revisionId: draft.id,
            title: document.title,
            intro: document.intro,
            sections: document.sections,
            savedAt: draft.createdAt.toISOString(),
            savedBy: nameOf(draft.createdById),
            revisions,
          }
        : null,
    comments: rows.map((row) => {
      const author = byId.get(row.authorId);
      return {
        id: row.id,
        sectionId: row.sectionId,
        sectionTitle: row.sectionTitle,
        body: row.body,
        from:
          row.origin === "DAP"
            ? "Directorate of Academic Planning"
            : (row.departmentId && units.get(row.departmentId)) || (row.schoolId && units.get(row.schoolId)) || "",
        author: author ? `${personName(author)}, ${getRoleDisplayName(author.role)}` : "",
        createdAt: row.createdAt.toISOString(),
        reply: row.reply && row.repliedAt ? { text: row.reply, by: nameOf(row.repliedById), at: row.repliedAt.toISOString() } : null,
        mine: row.authorId === user.id,
        can: {
          reply: access.reply,
          remove: row.authorId === user.id && !row.reply && (isDap(user) || stage === "SUGGESTING"),
        },
      };
    }),
  };
}

const readText = (value: unknown, what: string, min: number, max: number): string => {
  const text = typeof value === "string" ? value.replace(/\r/g, "").trim() : "";
  if (text.length < min) throw new PolicySuggestionError(`${what} needs at least ${min} characters.`);
  if (text.length > max) throw new PolicySuggestionError(`Keep ${what.toLowerCase()} under ${max.toLocaleString("en-US")} characters.`);
  return text;
};

/** What a save asks for. */
export type DraftChange =
  | { action: "START_FROM_CURRENT" }
  | { action: "REPLACE_ALL"; content: string; note?: string }
  | { action: "EDIT_SECTION"; sectionId: string; title: string; body: string; note?: string }
  | { action: "ADD_SECTION"; afterId: string | null; title: string; body: string; note?: string }
  | { action: "REMOVE_SECTION"; sectionId: string; note?: string };

/** The Super Administrator saves the draft: every save is a new revision, logged. */
export async function saveDraft(user: ApiUser, input: Record<string, unknown>): Promise<{ revisionId: string; sections: number }> {
  if (user.role !== "SUPER_ADMIN") throw new PolicySuggestionError("Only the Super Administrator writes the draft policy.", 403);
  const current = await latestDraft();
  const note = typeof input.note === "string" ? input.note.trim().slice(0, DRAFT_LIMITS.noteMax) : "";
  let content: string;
  let said: string;
  try {
    switch (input.action) {
      case "START_FROM_CURRENT": {
        if (current) throw new PolicySuggestionError("The draft has begun already.", 409);
        const base = await readCurrentPolicyMarkdown();
        if (!base) throw new PolicySuggestionError("The current Academic Policy couldn't be read.", 500);
        content = base.content.replace(/^#[^\n]*/, `# ${DRAFT_TITLE}`);
        said = `Began the draft Academic Policy 2027-2031 from the current policy (${base.label}).`;
        break;
      }
      case "REPLACE_ALL": {
        content = readText(input.content, "The draft", DRAFT_LIMITS.contentMin, DRAFT_LIMITS.contentBytes);
        if (Buffer.byteLength(content, "utf8") > DRAFT_LIMITS.contentBytes) throw new PolicySuggestionError("The draft is larger than 2 MB.");
        if (splitPolicy(content).sections.length < 3) {
          throw new PolicySuggestionError('The text has fewer than three headed sections. Use "#" and "##" headings, as the current policy does.');
        }
        said = "Replaced the whole draft Academic Policy 2027-2031.";
        break;
      }
      case "EDIT_SECTION":
      case "ADD_SECTION":
      case "REMOVE_SECTION": {
        if (!current) throw new PolicySuggestionError("Begin the draft first.", 409);
        if (input.action === "REMOVE_SECTION") {
          const sectionId = String(input.sectionId ?? "");
          const title = splitPolicy(current.content).sections.find((section) => section.id === sectionId)?.title ?? sectionId;
          content = removeSection(current.content, sectionId);
          said = `Removed "${title}" from the draft Academic Policy 2027-2031.`;
        } else {
          const title = readText(input.title, "The section's title", 2, DRAFT_LIMITS.titleMax);
          const body = typeof input.body === "string" ? input.body.replace(/\r/g, "").trim() : "";
          if (body.length > DRAFT_LIMITS.bodyMax) throw new PolicySuggestionError(`Keep a section under ${DRAFT_LIMITS.bodyMax.toLocaleString("en-US")} characters.`);
          if (input.action === "EDIT_SECTION") {
            content = replaceSection(current.content, String(input.sectionId ?? ""), title, body);
            said = `Edited "${title}" in the draft Academic Policy 2027-2031.`;
          } else {
            const afterId = typeof input.afterId === "string" && input.afterId ? input.afterId : null;
            content = insertSection(current.content, afterId, title, body);
            said = `Added "${title}" to the draft Academic Policy 2027-2031.`;
          }
        }
        break;
      }
      default:
        throw new PolicySuggestionError("Unknown change.");
    }
  } catch (error) {
    if (error instanceof DraftTextError) throw new PolicySuggestionError(error.message, 409);
    throw error;
  }
  if (current && content === current.content) throw new PolicySuggestionError("Nothing changed.", 409);
  const revision = await prisma.policyDraftRevision.create({
    data: { content, note: note || null, createdById: user.id },
    select: { id: true },
  });
  await recordActivity({
    actorId: user.id,
    action: "POLICY_DRAFT_SAVED",
    entityType: "POLICY",
    entityId: revision.id,
    description: note ? `${said} ${note}` : said,
  });
  return { revisionId: revision.id, sections: splitPolicy(content).sections.length };
}

/** A Head, Dean or DAP comments on a section of the draft. */
export async function addComment(user: ApiUser, input: Record<string, unknown>, now: Date): Promise<{ id: string }> {
  const window = await readPolicyWindow();
  const stage = policyStage(dateKeyAt(now), window);
  const access = draftAccess(user, stage);
  if (!access.comment) {
    if (user.role === "PROGRAMME_COORDINATOR") throw new PolicySuggestionError("Programme coordinators comment through their Head.", 403);
    if (user.role === "HOD" || user.role === "DEAN") {
      throw new PolicySuggestionError(
        stage === "BEFORE"
          ? `The draft opens for comments on ${formatLongDate(window.opens)}.`
          : `Comments closed on ${formatLongDate(window.closes)}.`,
        409,
        "POLICY_WINDOW_CLOSED",
      );
    }
    throw new PolicySuggestionError("Heads of Department, Deans and Academic Planning comment on the draft.", 403);
  }
  const draft = await latestDraft();
  if (!draft) throw new PolicySuggestionError("There is no draft to comment on yet.", 409);
  const section = splitPolicy(draft.content).sections.find((item) => item.id === input.sectionId);
  if (!section) throw new PolicySuggestionError("Choose a section of the draft.");
  const body = readText(input.body, "The comment", DRAFT_LIMITS.commentMin, DRAFT_LIMITS.commentMax);
  const origin = isDap(user) ? "DAP" : user.role === "DEAN" ? "DEAN" : "HOD";
  if (origin === "HOD" && !user.departmentId) throw new PolicySuggestionError("Your account has no department, so it can't comment for one.", 409);
  if (origin === "DEAN" && !user.schoolId) throw new PolicySuggestionError("Your account has no school, so it can't comment for one.", 409);
  const department = origin === "HOD" ? await prisma.department.findUnique({ where: { id: user.departmentId! }, select: { schoolId: true } }) : null;
  const created = await prisma.policyComment.create({
    data: {
      sectionId: section.id,
      sectionTitle: section.title,
      body,
      origin,
      schoolId: origin === "HOD" ? (department?.schoolId ?? null) : origin === "DEAN" ? user.schoolId : null,
      departmentId: origin === "HOD" ? user.departmentId : null,
      authorId: user.id,
      revisionId: draft.id,
    },
    select: { id: true },
  });
  await recordActivity({
    actorId: user.id,
    action: "POLICY_COMMENT_ADDED",
    entityType: "POLICY",
    entityId: created.id,
    description: `Commented on "${section.title}" in the draft Academic Policy 2027-2031.`,
  });
  return created;
}

/** The Super Administrator or DAP replies to a comment (or changes the reply). */
export async function replyToComment(user: ApiUser, id: string, input: Record<string, unknown>, now: Date) {
  if (!isDap(user)) throw new PolicySuggestionError("The Super Administrator and Academic Planning reply to comments.", 403);
  const row = await prisma.policyComment.findUnique({ where: { id }, select: { id: true, sectionTitle: true } });
  if (!row) throw new PolicySuggestionError("Comment not found.", 404);
  const reply = readText(input.reply, "The reply", DRAFT_LIMITS.replyMin, DRAFT_LIMITS.replyMax);
  await prisma.policyComment.update({ where: { id }, data: { reply, repliedById: user.id, repliedAt: now } });
  await recordActivity({
    actorId: user.id,
    action: "POLICY_COMMENT_REPLIED",
    entityType: "POLICY",
    entityId: id,
    description: `Replied to a comment on "${row.sectionTitle}" in the draft Academic Policy 2027-2031.`,
  });
}

/** The author takes back a comment nobody has replied to yet, while comments are open. */
export async function removeComment(user: ApiUser, id: string, now: Date) {
  const row = await prisma.policyComment.findUnique({ where: { id }, select: { authorId: true, reply: true, sectionTitle: true } });
  if (!row) throw new PolicySuggestionError("Comment not found.", 404);
  const stage = policyStage(dateKeyAt(now), await readPolicyWindow());
  if (row.authorId !== user.id) throw new PolicySuggestionError("Only its author takes a comment back.", 403);
  if (row.reply) throw new PolicySuggestionError("It has a reply already, so it stays on the record.", 409);
  if (!isDap(user) && stage !== "SUGGESTING") throw new PolicySuggestionError("Comments are closed.", 409);
  await prisma.policyComment.delete({ where: { id } });
  await recordActivity({
    actorId: user.id,
    action: "POLICY_COMMENT_REMOVED",
    entityType: "POLICY",
    entityId: id,
    description: `Took back a comment on "${row.sectionTitle}" in the draft Academic Policy 2027-2031.`,
  });
}
