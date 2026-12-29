import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
// Site restructure, Stage 3 (December 2, 2026): send-backs are scoped, timed
// and back to the sender; the Super Administrator alone reopens a
// Consolidated programme for a late need; the journey strip says where each
// programme is. Uses its own ids (zsb-...).
const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@/auth", () => {
  const access = () => (authState.userId ? { userId: authState.userId, sessionId: `session-${authState.userId}`, mfa: "verified" } : null);
  return {
    auth: async () => (authState.userId ? { user: { id: authState.userId } } : null),
    getSessionAccess: async () => access(),
    getSessionUserId: async () => access()?.userId ?? null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    handlers: {},
  };
});
import prisma from "@/lib/prisma";
import { RevisionError, requestRevisionWithItems, returnWithRevisionItems } from "@/lib/submissions/revision-items";
import { revisionScopeBlock } from "@/lib/submissions/revision-scope";
import { loadJourney } from "@/lib/submissions/journey";
import { POST as reopen } from "@/app/api/submissions/[id]/reopen/route";
import { GET as readJourney } from "@/app/api/submissions/[id]/journey/route";

const ids = {
  school: "zsb-school",
  dept: "zsb-dept",
  programme: "zsb-prog",
  dean: "zsb-dean",
  hod: "zsb-hod",
  officer: "zsb-officer",
  super: "zsb-super",
  outsider: "zsb-outsider",
  cycle: "zsb-cycle",
  draft: "zsb-draft",
};
const users = [ids.dean, ids.hod, ids.officer, ids.super, ids.outsider];
const as = (userId: string) => {
  authState.userId = userId;
};
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown) =>
  new NextRequest(`http://localhost/api/submissions/${ids.draft}/reopen`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const actor = (id: string, role: "DEAN" | "ADMIN" | "SUPER_ADMIN") => ({ id, role });
const item = (section: string) => ({ section, field: "Mission", note: "Say whom the programme serves." });
const setState = (currentPhase: number, status: "IN_REVIEW" | "APPROVED" | "DRAFT") =>
  prisma.submission.update({ where: { id: ids.draft }, data: { currentPhase, status } });
const latest = () => prisma.phaseTransition.findFirstOrThrow({ where: { submissionId: ids.draft }, orderBy: { transitionedAt: "desc" } });
const dayKey = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

/** A weekday about three weeks ahead, as a calendar date. */
function weekdayAhead(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60_000);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: ids.draft }] } });
  await prisma.comment.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submissionSnapshot.deleteMany({ where: { submissionId: ids.draft } }).catch(() => undefined);
  await prisma.phaseTransition.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submission.deleteMany({ where: { id: ids.draft } });
  await prisma.bulletinEdition.deleteMany({ where: { cycleId: ids.cycle } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: ids.programme } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZSBS", name: "School of Send-backs" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZSBS-A", name: "Department of Returns", schoolId: ids.school } });
  await prisma.programme.create({ data: { id: ids.programme, code: "ZSBS-A-ONE", name: "Return Studies", departmentId: ids.dept, duration: 4 } });
  const person = (id: string, role: "DEAN" | "HOD" | "ADMIN" | "SUPER_ADMIN", extra: object = {}) => ({
    id,
    email: `${id}@babcock.edu.ng`,
    firstName: "Zsb",
    lastName: id.replace("zsb-", ""),
    role,
    ...extra,
  });
  await prisma.user.createMany({
    data: [
      person(ids.dean, "DEAN", { schoolId: ids.school }),
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      person(ids.officer, "ADMIN", { schoolId: ids.school }),
      person(ids.super, "SUPER_ADMIN"),
      person(ids.outsider, "HOD"),
    ],
  });
  await prisma.mfaVerification.createMany({ data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })) });
  await prisma.reviewCycle.create({
    data: {
      id: ids.cycle,
      name: "Send-back test cycle",
      createdById: ids.super,
      startedAt: new Date("2101-02-01T00:00:00Z"),
      phases: {
        create: [
          { phase: 1, name: "Departmental Drafting", label: "Drafting", scope: "PROGRAMME", desk: "HOD", opensAt: new Date("2026-11-01"), dueAt: new Date("2099-02-16") },
          { phase: 4, name: "Departmental Revision", label: "Revision", scope: "PROGRAMME", desk: "HOD", opensAt: new Date("2026-11-01"), dueAt: new Date("2099-04-16") },
        ],
      },
    },
  });
  await prisma.submission.create({
    data: {
      id: ids.draft,
      title: "Send-back draft",
      programmeId: ids.programme,
      cycleId: ids.cycle,
      createdById: ids.hod,
      currentPhase: 2,
      status: "IN_REVIEW",
      content: { create: { mission: "To teach.", vision: "To lead." } },
    },
  });
});

afterAll(async () => {
  await cleanUp();
  authState.userId = null;
});

beforeEach(() => {
  authState.userId = null;
});

describe("Send-backs (site restructure, Stage 3)", () => {
  it("limits the department to the Dean's flagged sections and says who holds it and when it's due back", async () => {
    await returnWithRevisionItems(actor(ids.dean, "DEAN"), ids.draft, { items: [item("overview")] });
    const transition = await latest();
    expect(transition).toMatchObject({ action: "RETURN", fromPhase: 2, toPhase: 1 });
    expect(transition.dueAt).not.toBeNull();

    expect(await revisionScopeBlock(ids.draft, ["overview"])).toBeNull();
    expect(await revisionScopeBlock(ids.draft, ["admission"])).toMatch(/^While the Dean's return is open, only the sections the Dean flagged can change \(Programme Overview\)/);

    const journey = await loadJourney(ids.draft);
    expect(journey?.now).toMatchObject({ stage: 1, sentBack: true, holder: "With the Head of Department, Zsb hod", dueDate: dayKey(transition.dueAt) });
    expect(journey?.sentBackCount).toBe(1);
    expect(journey?.stages.map((stage) => stage.state)).toEqual(["current", "next", "next", "next", "next"]);
    expect(journey?.history[0]).toMatchObject({ label: "Sent back: returned to the department by the Dean", by: "Zsb dean, Dean" });
  });

  it("lets the officer choose the due date at Consolidation, and only there", async () => {
    await setState(5, "IN_REVIEW");
    const chosen = weekdayAhead(21);
    await expect(
      requestRevisionWithItems(actor(ids.officer, "ADMIN"), ids.draft, { items: [item("overview")], dueDate: "2020-01-01" }),
    ).rejects.toBeInstanceOf(RevisionError);
    await requestRevisionWithItems(actor(ids.officer, "ADMIN"), ids.draft, { items: [item("overview")], dueDate: chosen });
    const transition = await latest();
    expect(transition).toMatchObject({ action: "REJECT", fromPhase: 5, toPhase: 4 });
    expect(dayKey(transition.dueAt)).toBe(chosen);
    expect(await revisionScopeBlock(ids.draft, ["admission"])).toMatch(/^At Departmental Revision only the sections Academic Planning flagged can change/);

    // At vetting the due date is the end of Departmental Revision, whatever is sent.
    await setState(3, "IN_REVIEW");
    await requestRevisionWithItems(actor(ids.officer, "ADMIN"), ids.draft, { items: [item("overview")], dueDate: chosen });
    expect(dayKey((await latest()).dueAt)).toBe("2099-04-16");
  });

  it("lets only the Super Administrator reopen a Consolidated programme, with a reason and a due date, until Senate decides", async () => {
    await setState(6, "APPROVED");
    const edition = await prisma.bulletinEdition.create({ data: { cycleId: ids.cycle, senatePackLockedAt: new Date() } });
    const body = { reason: "A late NUC circular changes the admission requirements.", dueDate: weekdayAhead(14), revisionItems: [item("admission")] };

    as(ids.officer);
    expect((await reopen(post(body), params(ids.draft))).status).toBe(403);
    as(ids.super);
    expect((await reopen(post({ ...body, reason: "Too short." }), params(ids.draft))).status).toBe(400);
    expect((await reopen(post({ ...body, dueDate: "" }), params(ids.draft))).status).toBe(400);
    const done = await reopen(post(body), params(ids.draft));
    expect(done.status).toBe(200);

    expect(await prisma.submission.findUniqueOrThrow({ where: { id: ids.draft }, select: { currentPhase: true, status: true } })).toEqual({
      currentPhase: 4,
      status: "CORRECTIONS_REQUIRED",
    });
    const transition = await latest();
    expect(transition).toMatchObject({ action: "REOPEN", fromPhase: 6, toPhase: 4 });
    expect(dayKey(transition.dueAt)).toBe(body.dueDate);
    expect(transition.remarks).toMatch(/^Reopened for a late need: A late NUC circular/);
    expect((await prisma.bulletinEdition.findUniqueOrThrow({ where: { id: edition.id } })).senatePackLockedAt).toBeNull();
    expect(await revisionScopeBlock(ids.draft, ["overview"])).toMatch(/only the sections Academic Planning flagged can change \(Admission Requirements\)/);
    const log = await prisma.activityLog.findFirst({ where: { entityId: ids.draft, action: "SUBMISSION_REOPEN" } });
    expect(log?.description).toMatch(/^Reopened Return Studies with 1 revision item, due .* Reason: A late NUC circular/);

    // Once Senate's decision is recorded, corrections go through errata.
    await setState(6, "APPROVED");
    await prisma.bulletinEdition.update({ where: { id: edition.id }, data: { senateRecordedAt: new Date() } });
    const refused = await reopen(post(body), params(ids.draft));
    expect(refused.status).toBe(409);
    expect((await refused.json()).code).toBe("SENATE_RECORDED");
  });

  it("shows the journey to those who may read the programme, with the whole history", async () => {
    as(ids.outsider);
    expect((await readJourney(new Request("http://localhost"), params(ids.draft))).status).toBe(403);
    as(ids.hod);
    const journey = await (await readJourney(new Request("http://localhost"), params(ids.draft))).json();
    expect(journey.bulletin).toMatchObject({ phase: 6, name: "Senate Approval" });
    expect(journey.stages.map((stage: { state: string }) => stage.state)).toEqual(["done", "done", "done", "done", "done"]);
    expect(journey.sentBackCount).toBe(4);
    expect(journey.history.map((move: { label: string }) => move.label)).toEqual([
      "Reopened for a late need",
      "Sent back: revision requested by DAP",
      "Sent back: revision requested by DAP",
      "Sent back: returned to the department by the Dean",
    ]);
  });
});
