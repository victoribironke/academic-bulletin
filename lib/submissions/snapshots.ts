/**
 * Task N3: a programme's text as it stood when it was sent back, so that on
 * resubmission the reviewer sees only what changed since the return, item
 * by item. Taken inside the send-back's transaction.
 */
import type { Prisma } from "@prisma/client";
import { CONFLICT_FIELDS, conflictValue } from "@/lib/submissions/edit-conflicts";

type Database = Pick<Prisma.TransactionClient, "submissionContent" | "course" | "submissionSnapshot">;

export type SnapshotCourse = {
  code: string;
  title: string;
  units: number;
  level: number;
  semester: number | null;
  status: string;
  outcomes: string;
  content: string;
};
export type Snapshot = { fields: Record<string, string>; courses: SnapshotCourse[] };

const plain = (value: string | null | undefined) =>
  (value ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** The programme's text now, in a form two moments can be compared in. */
export async function currentSnapshot(database: Pick<Database, "submissionContent" | "course">, submissionId: string): Promise<Snapshot> {
  const [content, courses] = await Promise.all([
    database.submissionContent.findUnique({ where: { submissionId } }),
    database.course.findMany({
      where: { submissionId },
      orderBy: { code: "asc" },
      select: {
        code: true,
        title: true,
        units: true,
        level: true,
        semester: true,
        status: true,
        description: { select: { learningOutcomes: true, courseContent: true } },
      },
    }),
  ]);
  const record = (content ?? {}) as Record<string, unknown>;
  return {
    fields: Object.fromEntries(Object.keys(CONFLICT_FIELDS).map((key) => [key, plain(conflictValue(record[key]))])),
    courses: courses.map((course) => ({
      code: course.code,
      title: course.title,
      units: course.units,
      level: course.level,
      semester: course.semester,
      status: course.status,
      outcomes: Array.isArray(course.description?.learningOutcomes)
        ? (course.description!.learningOutcomes as unknown[]).map((item) => String(item).trim()).filter(Boolean).join("\n")
        : "",
      content: plain(course.description?.courseContent),
    })),
  };
}

/** Keeps the text as it stands, with the send-back it belongs to. */
export async function takeSnapshot(database: Database, submissionId: string, transitionId: string): Promise<void> {
  const snapshot = await currentSnapshot(database, submissionId);
  await database.submissionSnapshot.create({
    data: { submissionId, transitionId, kind: "RETURNED", content: snapshot as unknown as Prisma.InputJsonValue },
  });
}
