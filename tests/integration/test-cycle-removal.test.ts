import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// Removing an archived test cycle (DAP, December 3, 2026): System-wide
// changes, the Super Administrator's alone. Uses its own ids (ztc-...).
const state = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/auth", () => {
  const access = () => (state.userId ? { userId: state.userId, sessionId: `session-${state.userId}`, mfa: "verified" } : null);
  return {
    auth: async () => (state.userId ? { user: { id: state.userId } } : null),
    getSessionAccess: async () => access(),
    getSessionUserId: async () => access()?.userId ?? null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    handlers: {},
  };
});
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client as PgClient } from "pg";
import prisma from "@/lib/prisma";
import { POST as change } from "@/app/api/system-changes/route";
import { DELETE as deleteUser } from "@/app/api/users/[id]/route";

const ids = {
  school: "ztc-school",
  dept: "ztc-dept",
  programmeA: "ztc-prog-a",
  programmeB: "ztc-prog-b",
  officer: "ztc-officer",
  super: "ztc-super",
  head: "ztc-head",
  testCycle: "ztc-test-cycle",
  openTestCycle: "ztc-open-test",
  realCycle: "ztc-real-cycle",
  draftA: "ztc-draft-a",
  draftB: "ztc-draft-b",
  openDraft: "ztc-open-draft",
  realDraft: "ztc-real-draft",
  courseA: "ztc-course-a",
  courseB: "ztc-course-b",
  step: "ztc-step",
  archivedRow: "ztc-archived-row",
};
const users = [ids.officer, ids.super, ids.head];
const cycles = [ids.testCycle, ids.openTestCycle, ids.realCycle];
const drafts = [ids.draftA, ids.draftB, ids.openDraft, ids.realDraft];
const programmes = [ids.programmeA, ids.programmeB];

// Raw SQL on its own connection: the ledger guard migration is several statements.
const sql = async (text: string) => {
  const client = new PgClient({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
};
const guardMigration = join(process.cwd(), "prisma/migrations/20261105140100_ledger_guards/migration.sql");
const removeGuards = () =>
  sql(`
    DROP TRIGGER IF EXISTS phase_transitions_append_only ON "phase_transitions";
    DROP TRIGGER IF EXISTS submissions_state_requires_ledger ON "submissions";
    DROP FUNCTION IF EXISTS phase_transitions_append_only();
    DROP FUNCTION IF EXISTS submissions_state_requires_ledger();
    DROP FUNCTION IF EXISTS ledger_maintenance_enabled();
  `);

const as = (userId: string) => {
  state.userId = userId;
};
const post = async (body: Record<string, unknown>) => {
  const response = await change(new Request("http://localhost/api/system-changes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
};

async function cleanUp() {
  await removeGuards();
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: [...cycles, ...drafts, ids.courseA, ids.courseB] } }] } });
  await prisma.archivedRecord.deleteMany({ where: { id: ids.archivedRow } });
  await prisma.phaseTransition.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.comment.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.course.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.submission.deleteMany({ where: { id: { in: drafts } } });
  await prisma.reviewCycle.deleteMany({ where: { id: { in: cycles } } });
  await prisma.programme.deleteMany({ where: { id: { in: programmes } } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZTC", name: "Ztc School" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZTC-A", name: "Department of Ztc", schoolId: ids.school } });
  await prisma.programme.createMany({
    data: [
      { id: ids.programmeA, code: "ZTC-A-1", name: "Ztc Alpha", departmentId: ids.dept, duration: 4 },
      { id: ids.programmeB, code: "ZTC-A-2", name: "Ztc Beta", departmentId: ids.dept, duration: 4 },
    ],
  });
  await prisma.user.createMany({
    data: [
      { id: ids.officer, email: "ztc-officer@babcock.edu.ng", firstName: "Ztc", lastName: "Officer", role: "ADMIN" },
      { id: ids.super, email: "ztc-super@babcock.edu.ng", firstName: "Ztc", lastName: "Super", role: "SUPER_ADMIN" },
      { id: ids.head, email: "ztc-head@example.com", firstName: "Ztc", lastName: "Head", role: "HOD", departmentId: ids.dept, isActive: false },
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })),
  });
  const archivedAt = new Date("2026-11-23T10:00:00Z");
  await prisma.reviewCycle.createMany({
    data: [
      { id: ids.testCycle, name: "Ztc test cycle", createdById: ids.super, isTest: true, isActive: false, archivedAt },
      { id: ids.openTestCycle, name: "Ztc open test cycle", createdById: ids.super, isTest: true, isActive: false },
      { id: ids.realCycle, name: "Ztc real cycle", createdById: ids.super, isActive: false, archivedAt },
    ],
  });
  await prisma.submission.createMany({
    data: [
      { id: ids.draftA, title: "Ztc A", programmeId: ids.programmeA, cycleId: ids.testCycle, createdById: ids.super, status: "IN_REVIEW", currentPhase: 2 },
      { id: ids.draftB, title: "Ztc B", programmeId: ids.programmeB, cycleId: ids.testCycle, createdById: ids.super },
      { id: ids.openDraft, title: "Ztc open", programmeId: ids.programmeA, cycleId: ids.openTestCycle, createdById: ids.super },
      { id: ids.realDraft, title: "Ztc real", programmeId: ids.programmeA, cycleId: ids.realCycle, createdById: ids.super },
    ],
  });
  await prisma.course.createMany({
    data: [
      { id: ids.courseA, code: "ZTC 101", title: "Ztc one", units: 2, level: 100, semester: 1, submissionId: ids.draftA },
      { id: ids.courseB, code: "ZTC 102", title: "Ztc two", units: 2, level: 100, semester: 2, submissionId: ids.draftB },
    ],
  });
  // The Head's work in the test cycle: a submission step, a comment and log entries.
  await prisma.phaseTransition.create({ data: { id: ids.step, submissionId: ids.draftA, fromPhase: 1, toPhase: 2, action: "SUBMITTED", performedById: ids.head } });
  await prisma.comment.create({ data: { content: "Ztc comment", phase: 1, submissionId: ids.draftA, authorId: ids.head } });
  await prisma.activityLog.createMany({
    data: [
      { actorId: ids.head, action: "SUBMISSION_SUBMIT", entityType: "SUBMISSION", entityId: ids.draftA, description: "Ztc submitted" },
      { actorId: ids.head, action: "COURSE_UPDATED", entityType: "COURSE", entityId: ids.courseB, description: "Ztc course edit" },
    ],
  });
  await prisma.archivedRecord.create({
    data: { id: ids.archivedRow, entityType: "COURSE_ROW", entityId: "ztc-gone-row", label: "ZTC 103 (Ztc Alpha)", data: { submissionId: ids.draftA, code: "ZTC 103" }, archivedById: ids.head },
  });
  // The database's own ledger guards, as on the live site.
  await sql(readFileSync(guardMigration, "utf8"));
});

afterAll(async () => {
  await cleanUp();
  state.userId = null;
});

beforeEach(() => {
  state.userId = null;
});

describe("Removing an archived test cycle", () => {
  it("is the Super Administrator's alone", async () => {
    as(ids.officer);
    expect((await post({ action: "TEST_CYCLE_PREVIEW" })).status).toBe(403);
  });

  it("previews only archived test cycles, with what goes and whose work is in it", async () => {
    as(ids.super);
    const { status, body } = await post({ action: "TEST_CYCLE_PREVIEW" });
    expect(status).toBe(200);
    const names = body.cycles.map((cycle: { name: string }) => cycle.name);
    expect(names).toContain("Ztc test cycle");
    expect(names).not.toContain("Ztc open test cycle");
    expect(names).not.toContain("Ztc real cycle");
    const cycle = body.cycles.find((item: { id: string }) => item.id === ids.testCycle);
    expect(cycle).toMatchObject({ drafts: 2, courses: 2, comments: 1, ledger: 1, logEntries: 2, archivedRows: 1, byStatus: { IN_REVIEW: 1, DRAFT: 1 } });
    expect(cycle.people).toEqual(["Ztc Head"]);
    expect(cycle.programmes).toEqual(["Ztc Alpha", "Ztc Beta"]);
  });

  it("refuses open cycles, real cycles, a missing reason and an unconfirmed removal", async () => {
    as(ids.super);
    const reason = "Test data from the November rehearsal";
    expect((await post({ action: "TEST_CYCLE_APPLY", cycleId: ids.testCycle, reason })).status).toBe(400);
    expect((await post({ action: "TEST_CYCLE_APPLY", cycleId: ids.testCycle, reason: "short", confirm: "DELETE" })).status).toBe(400);
    expect((await post({ action: "TEST_CYCLE_APPLY", cycleId: ids.openTestCycle, reason, confirm: "DELETE" })).status).toBe(409);
    expect((await post({ action: "TEST_CYCLE_APPLY", cycleId: ids.realCycle, reason, confirm: "DELETE" })).status).toBe(409);
    expect((await post({ action: "TEST_CYCLE_APPLY", cycleId: "ztc-missing", reason, confirm: "DELETE" })).status).toBe(404);
    expect(await prisma.submission.count({ where: { cycleId: ids.testCycle } })).toBe(2);
  });

  it("removes the cycle with its drafts, ledger, archived rows and log entries, keeping one record", async () => {
    as(ids.super);
    const { status, body } = await post({ action: "TEST_CYCLE_APPLY", cycleId: ids.testCycle, reason: "Test data from the November rehearsal", confirm: "DELETE" });
    expect(status).toBe(200);
    expect(body).toMatchObject({ name: "Ztc test cycle", drafts: 2 });

    expect(await prisma.reviewCycle.findUnique({ where: { id: ids.testCycle } })).toBeNull();
    expect(await prisma.submission.count({ where: { id: { in: [ids.draftA, ids.draftB] } } })).toBe(0);
    expect(await prisma.course.count({ where: { id: { in: [ids.courseA, ids.courseB] } } })).toBe(0);
    expect(await prisma.phaseTransition.count({ where: { id: ids.step } })).toBe(0);
    expect(await prisma.archivedRecord.count({ where: { id: ids.archivedRow } })).toBe(0);
    expect(await prisma.activityLog.count({ where: { actorId: ids.head } })).toBe(0);
    // Other cycles are untouched.
    expect(await prisma.submission.count({ where: { id: { in: [ids.openDraft, ids.realDraft] } } })).toBe(2);

    const record = await prisma.activityLog.findFirstOrThrow({ where: { action: "TEST_CYCLE_REMOVED", entityId: ids.testCycle } });
    expect(record.actorId).toBe(ids.super);
    const metadata = record.metadata as { reason: string; drafts: unknown[]; log: { action: string; by: string }[]; people: string[] };
    expect(metadata.reason).toBe("Test data from the November rehearsal");
    expect(metadata.drafts).toHaveLength(2);
    expect(metadata.log.map((entry) => entry.action).sort()).toEqual(["COURSE_UPDATED", "SUBMISSION_SUBMIT"]);
    expect(metadata.log.every((entry) => entry.by === "Ztc Head")).toBe(true);
    expect(metadata.people).toEqual(["Ztc Head"]);
  });

  it("leaves the ledger guard on for everything else", async () => {
    await expect(prisma.phaseTransition.deleteMany({ where: { submissionId: ids.realDraft } })).resolves.toBeTruthy();
    await prisma.phaseTransition.create({ data: { id: "ztc-real-step", submissionId: ids.realDraft, fromPhase: 1, toPhase: 1, action: "SAVED", performedById: ids.super } });
    await expect(prisma.phaseTransition.delete({ where: { id: "ztc-real-step" } })).rejects.toThrow();
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL app.ledger_maintenance = 'on'`;
      await tx.phaseTransition.delete({ where: { id: "ztc-real-step" } });
    });
  });

  it("then lets the Head whose only work was in it be deleted", async () => {
    as(ids.super);
    const response = await deleteUser(
      new Request(`http://localhost/api/users/${ids.head}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE" }),
      }) as never,
      { params: Promise.resolve({ id: ids.head }) },
    );
    expect(response.status).toBe(200);
    expect(await prisma.user.findUnique({ where: { id: ids.head } })).toBeNull();
  });
});
