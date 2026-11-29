/**
 * Task N3: on resubmission, the reviewer sees only what changed since the
 * return, item by item: each revision item with the changes made for it,
 * then anything else that changed. Compares the text kept when it was sent
 * back (snapshots.ts) with the text now.
 */
import prisma from "@/lib/prisma";
import { diffWords, type DiffPart } from "@/lib/bulletin/carried-fields";
import { CONFLICT_FIELDS } from "@/lib/submissions/edit-conflicts";
import { courseCodeKey } from "@/lib/courses/code-key";
import { currentSnapshot, type Snapshot, type SnapshotCourse } from "@/lib/submissions/snapshots";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";

export { FIELD_SECTIONS } from "@/lib/submissions/field-sections";
import { FIELD_SECTIONS } from "@/lib/submissions/field-sections";

export type Change = {
  key: string;
  section: string;
  /** "Mission", or "COS 201: title" */
  label: string;
  /** The course code for course changes, so an item naming it finds it. */
  code?: string;
  kind: "added" | "removed" | "changed";
  before: string;
  after: string;
  /** Word by word, for text that changed. */
  parts?: DiffPart[];
};

const semesterWord = (value: number | null) => (value === 1 ? "first" : value === 2 ? "second" : "no semester");
const longText = (value: string) => value.length > 40 || value.includes("\n");

function change(key: string, section: string, label: string, before: string, after: string, code?: string): Change {
  return {
    key,
    section,
    label,
    ...(code && { code }),
    kind: !before ? "added" : !after ? "removed" : "changed",
    before,
    after,
    ...(longText(before) || longText(after) ? { parts: diffWords(before, after) } : {}),
  };
}

function courseFacts(course: SnapshotCourse) {
  return `${course.code} ${course.title}, ${course.units} unit${course.units === 1 ? "" : "s"}, ${course.level} level, ${semesterWord(course.semester)}`;
}

/** Everything that differs between two moments. */
export function diffSnapshots(before: Snapshot, after: Snapshot): Change[] {
  const changes: Change[] = [];
  for (const [key, label] of Object.entries(CONFLICT_FIELDS)) {
    const was = before.fields[key] ?? "";
    const now = after.fields[key] ?? "";
    if (was !== now) changes.push(change(`field:${key}`, FIELD_SECTIONS[key] ?? "overview", label, was, now));
  }
  const beforeCourses = new Map(before.courses.map((course) => [courseCodeKey(course.code), course]));
  const afterCourses = new Map(after.courses.map((course) => [courseCodeKey(course.code), course]));
  for (const [key, course] of afterCourses) {
    const was = beforeCourses.get(key);
    if (!was) {
      changes.push(change(`course:${key}`, "courses", `${course.code} added`, "", courseFacts(course), course.code));
      continue;
    }
    const facts: [string, string, string][] = [
      ["title", was.title, course.title],
      ["units", String(was.units), String(course.units)],
      ["level", String(was.level), String(course.level)],
      ["semester", semesterWord(was.semester), semesterWord(course.semester)],
      ["core or elective", was.status.toLowerCase(), course.status.toLowerCase()],
    ];
    for (const [what, a, b] of facts) {
      if (a !== b) changes.push(change(`course:${key}:${what}`, "courses", `${course.code}: ${what}`, a, b, course.code));
    }
    if (was.outcomes !== course.outcomes) {
      changes.push(change(`course:${key}:outcomes`, "descriptions", `${course.code}: learning outcomes`, was.outcomes, course.outcomes, course.code));
    }
    if (was.content !== course.content) {
      changes.push(change(`course:${key}:content`, "descriptions", `${course.code}: course content`, was.content, course.content, course.code));
    }
  }
  for (const [key, course] of beforeCourses) {
    if (!afterCourses.has(key)) changes.push(change(`course:${key}`, "courses", `${course.code} removed`, courseFacts(course), "", course.code));
  }
  return changes;
}

export type RevisionItemView = {
  id: string;
  section: string | null;
  sectionTitle: string;
  field: string | null;
  note: string;
  state: "OPEN" | "FIXED" | "VERIFIED";
  reviewNote: string | null;
  dueAt: string | null;
};

const fold = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Item by item: a change belongs to an item in the same section that names
 * it (its field, or its course code); an item that names none of the
 * section's changes is shown all of them. The rest are "other changes".
 */
export function attributeChanges(items: RevisionItemView[], changes: Change[]) {
  const used = new Set<string>();
  const named = (item: RevisionItemView, entry: Change) => {
    const field = fold(item.field ?? "");
    if (!field) return false;
    if (entry.code && field.replace(/ /g, "").includes(courseCodeKey(entry.code).toLowerCase())) return true;
    const label = fold(entry.label.split(":")[0]);
    return Boolean(label) && (field.includes(label) || label.includes(field));
  };
  const byItem = items.map((item) => {
    const here = changes.filter((entry) => entry.section === item.section);
    const mine = here.filter((entry) => named(item, entry));
    const chosen = mine.length ? mine : here;
    for (const entry of chosen) used.add(entry.key);
    return { item, changes: chosen };
  });
  return { items: byItem, other: changes.filter((entry) => !used.has(entry.key)) };
}

export function revisionState(comment: { status: string; verifiedAt: Date | null }): RevisionItemView["state"] {
  if (comment.verifiedAt) return "VERIFIED";
  return comment.status === "RESOLVED" ? "FIXED" : "OPEN";
}

/** What changed since the programme was last sent back, item by item; null if it never was. */
export async function changesSinceReturn(submissionId: string) {
  const snapshot = await prisma.submissionSnapshot.findFirst({
    where: { submissionId, kind: "RETURNED" },
    orderBy: { takenAt: "desc" },
  });
  if (!snapshot) return null;
  const [transition, comments, now] = await Promise.all([
    snapshot.transitionId
      ? prisma.phaseTransition.findUnique({
          where: { id: snapshot.transitionId },
          select: { fromPhase: true, toPhase: true, action: true, transitionedAt: true, performedBy: { select: { firstName: true, lastName: true } } },
        })
      : null,
    prisma.comment.findMany({
      where: { submissionId, type: "REVISION", transitionId: snapshot.transitionId ?? "none" },
      orderBy: { createdAt: "asc" },
      select: { id: true, section: true, field: true, content: true, status: true, verifiedAt: true, reviewNote: true, dueAt: true },
    }),
    currentSnapshot(prisma, submissionId),
  ]);
  const changes = diffSnapshots(snapshot.content as unknown as Snapshot, now);
  const items: RevisionItemView[] = comments.map((comment) => ({
    id: comment.id,
    section: comment.section,
    sectionTitle: SECTION_TITLES[comment.section ?? ""] ?? "Whole programme",
    field: comment.field,
    note: comment.content,
    state: revisionState(comment),
    reviewNote: comment.reviewNote,
    dueAt: comment.dueAt?.toISOString() ?? null,
  }));
  const attributed = attributeChanges(items, changes);
  return {
    since: {
      at: snapshot.takenAt.toISOString(),
      fromPhase: transition?.fromPhase ?? null,
      by: transition ? `${transition.performedBy.firstName} ${transition.performedBy.lastName}`.trim() : null,
    },
    total: changes.length,
    items: attributed.items,
    other: attributed.other,
    sectionTitles: SECTION_TITLES,
  };
}
