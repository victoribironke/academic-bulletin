/**
 * Vetting while the department drafts (site restructure, Stage 2, December 2,
 * 2026). An officer marks a section "Looks right" or "Needs work"; each mark
 * keeps a fingerprint of the section's text, so a later change shows as
 * "Changed since vetted" by itself. Formal vetting then re-reads only what
 * changed. Marks are Academic Planning's own and tell the department nothing.
 */
import { createHash } from "node:crypto";
import prisma from "@/lib/prisma";
import { recordActivity } from "@/lib/activity-log";
import { currentSnapshot } from "@/lib/submissions/snapshots";
import { FIELD_SECTIONS } from "@/lib/submissions/field-sections";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import type { ApiUser } from "@/lib/api-auth";

export const MARK_STATUSES = ["LOOKS_RIGHT", "NEEDS_WORK"] as const;
export type MarkStatus = (typeof MARK_STATUSES)[number];
export const MARK_NOTE_MAX = 1000;

export class EarlyVettingError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);

/** A fingerprint of each section's text as it stands. Deans & HODs and Staff aren't tracked. */
export async function sectionFingerprints(submissionId: string): Promise<Record<string, string>> {
  const snapshot = await currentSnapshot(prisma, submissionId);
  const prints: Record<string, string> = {};
  for (const section of Object.keys(SECTION_TITLES)) {
    if (section === "courses") {
      prints[section] = hash(JSON.stringify(snapshot.courses.map(({ code, title, units, level, semester, status }) => [code, title, units, level, semester, status])));
    } else if (section === "descriptions") {
      prints[section] = hash(JSON.stringify(snapshot.courses.map(({ code, outcomes, content }) => [code, outcomes, content])));
    } else {
      const fields = Object.entries(FIELD_SECTIONS).filter(([, owner]) => owner === section).map(([key]) => `${key}:${snapshot.fields[key] ?? ""}`);
      prints[section] = hash(fields.join("\n"));
    }
  }
  return prints;
}

export type MarkView = {
  section: string;
  sectionLabel: string;
  status: MarkStatus;
  note: string | null;
  changedSince: boolean;
  author: string | null;
  updatedAt: string;
};

export async function listMarks(submissionId: string): Promise<{ marks: MarkView[]; sections: { key: string; title: string }[] }> {
  const [rows, prints] = await Promise.all([
    prisma.vettingMark.findMany({
      where: { submissionId },
      orderBy: { updatedAt: "desc" },
      select: { section: true, status: true, note: true, textHash: true, updatedAt: true, author: { select: { title: true, firstName: true, lastName: true } } },
    }),
    sectionFingerprints(submissionId),
  ]);
  return {
    sections: Object.entries(SECTION_TITLES).map(([key, title]) => ({ key, title })),
    marks: rows.map((row) => ({
      section: row.section,
      sectionLabel: SECTION_TITLES[row.section] ?? row.section,
      status: row.status as MarkStatus,
      note: row.note,
      changedSince: Boolean(prints[row.section]) && prints[row.section] !== row.textHash && !["deans_hods", "staff"].includes(row.section),
      author: row.author ? [row.author.title, row.author.firstName, row.author.lastName].filter(Boolean).join(" ") : null,
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}

export async function setMark(user: ApiUser, submissionId: string, input: { section?: unknown; status?: unknown; note?: unknown }) {
  const section = typeof input.section === "string" ? input.section : "";
  if (!(section in SECTION_TITLES)) throw new EarlyVettingError("Choose one of the draft's sections.");
  if (!MARK_STATUSES.includes(input.status as MarkStatus)) throw new EarlyVettingError('Mark the section "Looks right" or "Needs work".');
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (note.length > MARK_NOTE_MAX) throw new EarlyVettingError(`Keep the note under ${MARK_NOTE_MAX} characters.`);
  if (input.status === "NEEDS_WORK" && note.length < 5) throw new EarlyVettingError("Say what needs work.");
  const draft = await prisma.submission.findUnique({ where: { id: submissionId }, select: { currentPhase: true } });
  if (!draft) throw new EarlyVettingError("Submission not found", 404);
  if (draft.currentPhase > 4) throw new EarlyVettingError("Sections are marked while the programme is drafted, harmonised, vetted or revised.", 409);
  const prints = await sectionFingerprints(submissionId);
  const status = input.status as MarkStatus;
  const mark = await prisma.vettingMark.upsert({
    where: { submissionId_section: { submissionId, section } },
    create: { submissionId, section, status, note: note || null, textHash: prints[section] ?? "", authorId: user.id },
    update: { status, note: note || null, textHash: prints[section] ?? "", authorId: user.id },
  });
  // Logged against the mark, never the draft, so it never counts as work on the programme.
  await recordActivity({
    actorId: user.id,
    action: "VETTING_MARK_SET",
    entityType: "VETTING_MARK",
    entityId: mark.id,
    description: `Marked ${SECTION_TITLES[section]} "${status === "LOOKS_RIGHT" ? "Looks right" : "Needs work"}" while the programme is drafted.`,
  });
  return listMarks(submissionId);
}

export async function clearMark(user: ApiUser, submissionId: string, section: string) {
  const removed = await prisma.vettingMark.deleteMany({ where: { submissionId, section } });
  if (removed.count > 0) {
    await recordActivity({ actorId: user.id, action: "VETTING_MARK_CLEARED", entityType: "VETTING_MARK", entityId: `${submissionId}:${section}`, description: `Cleared the mark on ${SECTION_TITLES[section] ?? section}.` });
  }
  return listMarks(submissionId);
}
