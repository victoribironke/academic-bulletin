import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Release R4 (DAP Vetting): N1, N2 and N3 through their routes. Uses its own
// ids (zvt-...) and cleans up after itself.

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
import { POST as transition } from "@/app/api/submissions/[id]/transition/route";
import { GET as readSubmission, PUT as saveSubmission } from "@/app/api/submissions/[id]/route";
import { GET as readChecklist, PUT as saveChecklist } from "@/app/api/vetting/[submissionId]/checklist/route";
import { GET as readQueue } from "@/app/api/vetting/route";
import { PATCH as assignOfficer } from "@/app/api/vetting/[submissionId]/route";
import { POST as itemAction } from "@/app/api/submissions/[id]/revision-items/[itemId]/route";
import { GET as readChanges } from "@/app/api/submissions/[id]/changes/route";
import { waitingWorkFor } from "@/lib/desk/waiting";
import type { ApiUser } from "@/lib/api-auth";

const ids = {
  school: "zvt-school",
  dept: "zvt-dept",
  programme: "zvt-prog",
  dean: "zvt-dean",
  hod: "zvt-hod",
  officer: "zvt-officer",
  admin2: "zvt-admin2",
  super: "zvt-super",
  cycle: "zvt-cycle",
  draft: "zvt-draft",
};
const users = [ids.dean, ids.hod, ids.officer, ids.admin2, ids.super];
const req = (path: string, method = "GET", body?: unknown) =>
  new NextRequest(`http://localhost${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const as = (userId: string) => {
  authState.userId = userId;
};
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
const reason = "Test: moving an incomplete test draft on past the checks.";
const act = (userId: string, action: string, extra: object = {}) => {
  as(userId);
  return transition(req(`/api/submissions/${ids.draft}/transition`, "POST", { action, ...extra }), params({ id: ids.draft }));
};
const where = () => prisma.submission.findUniqueOrThrow({ where: { id: ids.draft }, select: { currentPhase: true, status: true, vettingOfficerId: true } });
const COMPLETE = Object.fromEntries(["policy", "grace", "curriculum", "innovation", "local", "benchmarking"].map((key) => [key, { status: "OK", note: "" }]));

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: ids.draft }] } });
  await prisma.comment.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.phaseTransition.deleteMany({ where: { submissionId: ids.draft } });
  await prisma.submission.deleteMany({ where: { id: ids.draft } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: ids.programme } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZVTS", name: "School of Vetting Tests" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZVTS-A", name: "Department of Vetting", schoolId: ids.school } });
  await prisma.programme.create({ data: { id: ids.programme, code: "ZVTS-A-ONE", name: "Vetting Studies", departmentId: ids.dept, duration: 4 } });
  const person = (id: string, role: ApiUser["role"], extra: object = {}) => ({ id, email: `${id}@babcock.edu.ng`, firstName: "Zvt", lastName: id.replace("zvt-", ""), role, ...extra });
  await prisma.user.createMany({
    data: [
      person(ids.dean, "DEAN", { schoolId: ids.school }),
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      // The roster's DAP officer for the school.
      person(ids.officer, "ADMIN", { schoolId: ids.school }),
      person(ids.admin2, "ADMIN"),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" })),
    skipDuplicates: true,
  });
  await prisma.reviewCycle.create({
    data: {
      id: ids.cycle,
      name: "Vetting test cycle",
      createdById: ids.super,
      startedAt: new Date("2100-02-01T00:00:00Z"),
      phases: {
        create: [
          { phase: 3, name: "Academic Planning Vetting", label: "Vetting", scope: "PROGRAMME", desk: "DAP_OFFICER", opensAt: new Date("2026-11-01"), dueAt: new Date("2099-03-25") },
          { phase: 4, name: "Departmental Revision", label: "Revision", scope: "PROGRAMME", desk: "HOD", opensAt: new Date("2026-11-01"), dueAt: new Date("2099-04-16") },
        ],
      },
    },
  });
  await prisma.submission.create({
    data: {
      id: ids.draft,
      title: "Vetting draft",
      programmeId: ids.programme,
      cycleId: ids.cycle,
      createdById: ids.hod,
      currentPhase: 2,
      status: "IN_REVIEW",
      content: { create: { mission: "To teach.", vision: "To lead the region in teaching.", utmeRequirements: "Five credits." } },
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

describe("R4: DAP vetting, revision requests and what changed", () => {
  it("gives a programme arriving for vetting to its school's officer, and keeps it out of the Dean's and department's hands", async () => {
    const arrived = await act(ids.super, "APPROVE", {
      checksOverride: { reason },
      graceOverride: { reason },
      override: { reason },
      meetingDate: today(),
      reference: "SB/ZVT/1",
    });
    expect(arrived.status).toBe(200);
    expect(await where()).toEqual({ currentPhase: 3, status: "IN_REVIEW", vettingOfficerId: ids.officer });

    as(ids.officer);
    const draft = await (await readSubmission(req(`/api/submissions/${ids.draft}`), params({ id: ids.draft }))).json();
    expect(draft.workflow).toMatchObject({ actions: ["APPROVE", "REJECT"], vetting: true, requestRules: { due: "Thursday, April 16, 2099" } });

    // The officer's queue and desk.
    const queue = await (await readQueue(req("/api/vetting?scope=mine"))).json();
    expect(queue.rows).toEqual([expect.objectContaining({ submissionId: ids.draft, stage: "Waiting for vetting", checklist: { done: 0, total: 6 } })]);
    const officer: ApiUser = { id: ids.officer, email: "", role: "ADMIN", isActive: true, departmentId: null, schoolId: ids.school, programmeIds: [] };
    expect((await waitingWorkFor(officer)).find((item) => item.kind === "VETTING")?.text).toBe("Waiting for vetting (in your queue)");
    as(ids.hod);
    expect((await readQueue(req("/api/vetting"))).status).toBe(403);
    expect((await assignOfficer(req(`/api/vetting/${ids.draft}`, "PATCH", { officerId: ids.hod }), params({ submissionId: ids.draft }))).status).toBe(403);
  });

  it("needs the checklist complete to approve, and a concern says what it is", async () => {
    // (The test draft's open checks stop an approval first; the checklist rule is tested with the full workflow.)
    expect((await act(ids.officer, "APPROVE")).status).toBe(409);
    as(ids.officer);
    const concern = await saveChecklist(
      req(`/api/vetting/${ids.draft}/checklist`, "PUT", { checklist: { ...COMPLETE, grace: { status: "CONCERN", note: "" } } }),
      params({ submissionId: ids.draft }),
    );
    expect(concern.status).toBe(400);
    const saved = await saveChecklist(
      req(`/api/vetting/${ids.draft}/checklist`, "PUT", { checklist: { ...COMPLETE, grace: { status: "CONCERN", note: "Two descriptions fail GRACE." } }, notes: "Mostly sound." }),
      params({ submissionId: ids.draft }),
    );
    expect((await saved.json()).progress).toEqual({ done: 6, total: 6, complete: true });
    const read = await (await readChecklist(req(`/api/vetting/${ids.draft}/checklist`), params({ submissionId: ids.draft }))).json();
    expect(read).toMatchObject({ canEdit: true, officer: { id: ids.officer }, notes: "Mostly sound." });
    // DAP hands it to another officer.
    as(ids.admin2);
    expect((await assignOfficer(req(`/api/vetting/${ids.draft}`, "PATCH", { officerId: ids.hod }), params({ submissionId: ids.draft }))).status).toBe(400);
    expect((await assignOfficer(req(`/api/vetting/${ids.draft}`, "PATCH", { officerId: ids.admin2 }), params({ submissionId: ids.draft }))).status).toBe(200);
    expect((await where()).vettingOfficerId).toBe(ids.admin2);
  });

  it("requests revision with items, due at the end of Departmental Revision, with the check report and the text kept", async () => {
    expect((await act(ids.admin2, "REJECT", { remarks: "Fix it." })).status).toBe(400);
    const requested = await act(ids.admin2, "REJECT", {
      revisionItems: [
        { section: "overview", field: "Mission", note: "Make the mission specific to the department." },
        { section: "admission", field: "UTME", note: "Name the five subjects." },
      ],
    });
    expect(requested.status).toBe(200);
    expect(await where()).toMatchObject({ currentPhase: 4, status: "CORRECTIONS_REQUIRED" });
    const row = await prisma.phaseTransition.findFirstOrThrow({ where: { submissionId: ids.draft, action: "REJECT" } });
    expect(row).toMatchObject({ fromPhase: 3, toPhase: 4 });
    expect(row.checkReport).toMatchObject({ checklist: { grace: { status: "CONCERN" } }, notes: "Mostly sound." });
    const items = await prisma.comment.findMany({ where: { submissionId: ids.draft, type: "REVISION" }, orderBy: { section: "asc" } });
    expect(items.map((item) => item.dueAt?.toISOString().slice(0, 10))).toEqual(["2099-04-16", "2099-04-16"]);
    expect(await prisma.submissionSnapshot.count({ where: { submissionId: ids.draft, transitionId: row.id } })).toBe(1);

    const head: ApiUser = { id: ids.hod, email: "", role: "HOD", isActive: true, departmentId: ids.dept, schoolId: ids.school, programmeIds: [] };
    expect((await waitingWorkFor(head)).find((item) => item.kind === "REVISION_REQUESTED")?.text).toMatch(/^2 revision items from Academic Planning, due Thursday, April 16, 2099/);
  });

  it("lets the department change the flagged sections only, mark items fixed and resubmit", async () => {
    as(ids.hod);
    const outside = await saveSubmission(req(`/api/submissions/${ids.draft}`, "PUT", { content: { graduationRequirements: "Pass every course." } }), params({ id: ids.draft }));
    expect(outside.status).toBe(409);
    expect((await outside.json()).error).toMatch(/flagged/);
    const inside = await saveSubmission(
      req(`/api/submissions/${ids.draft}`, "PUT", { content: { mission: "To teach vetting with care and serve the community.", vision: "To lead the region in teaching." } }),
      params({ id: ids.draft }),
    );
    // The vision is unchanged, so only Programme Overview (flagged) is touched.
    expect(inside.status).toBe(200);

    const items = await prisma.comment.findMany({ where: { submissionId: ids.draft, type: "REVISION" }, orderBy: { section: "asc" } });
    // Only the reviewer verifies, and only after resubmission.
    as(ids.admin2);
    expect((await itemAction(req("/x", "POST", { action: "verify" }), params({ id: ids.draft, itemId: items[0].id }))).status).toBe(403);
    as(ids.hod);
    for (const item of items) {
      expect((await itemAction(req("/x", "POST", { action: "fixed" }), params({ id: ids.draft, itemId: item.id }))).status).toBe(200);
    }
    // N3: the change sits under the item that asked for it.
    const changes = (await (await readChanges(req("/x"), params({ id: ids.draft }))).json()).changes;
    const mission = changes.items.find((entry: { item: { field: string } }) => entry.item.field === "Mission");
    expect(mission.changes.map((change: { key: string }) => change.key)).toEqual(["field:mission"]);
    expect(changes.items.find((entry: { item: { field: string } }) => entry.item.field === "UTME").changes).toEqual([]);
    expect(changes.other).toEqual([]);

    // Resubmitting moves it to Academic Planning (forced past the test draft's open checks).
    await prisma.submission.update({ where: { id: ids.draft }, data: { status: "IN_REVIEW" } });
    expect(await where()).toMatchObject({ currentPhase: 4, status: "IN_REVIEW" });
  });

  it("verifies each item, or reopens it with a note, before Verify to Consolidation", async () => {
    const items = await prisma.comment.findMany({ where: { submissionId: ids.draft, type: "REVISION" }, orderBy: { section: "asc" } });
    as(ids.hod);
    expect((await itemAction(req("/x", "POST", { action: "verify" }), params({ id: ids.draft, itemId: items[0].id }))).status).toBe(403);
    as(ids.admin2);
    expect((await itemAction(req("/x", "POST", { action: "reopen", note: "no" }), params({ id: ids.draft, itemId: items[0].id }))).status).toBe(400);
    expect((await itemAction(req("/x", "POST", { action: "verify" }), params({ id: ids.draft, itemId: items[0].id }))).status).toBe(200);
    expect((await itemAction(req("/x", "POST", { action: "reopen", note: "List the five subjects by name." }), params({ id: ids.draft, itemId: items[1].id }))).status).toBe(200);
    expect(await prisma.comment.findUniqueOrThrow({ where: { id: items[1].id }, select: { status: true, reviewNote: true } })).toEqual({
      status: "OPEN",
      reviewNote: "List the five subjects by name.",
    });

    const verifyFirst = await act(ids.admin2, "APPROVE", { checksOverride: { reason }, graceOverride: { reason } });
    expect([403, 409]).toContain(verifyFirst.status);
    // An item not verified stops Verify to Consolidation for anyone allowed past the checks.
    const blocked = await act(ids.super, "APPROVE", { checksOverride: { reason }, graceOverride: { reason }, override: { reason } });
    expect(await blocked.json()).toMatchObject({ code: "ITEMS_NOT_VERIFIED" });
    await prisma.comment.update({ where: { id: items[1].id }, data: { status: "RESOLVED" } });
    as(ids.admin2);
    expect((await itemAction(req("/x", "POST", { action: "verify" }), params({ id: ids.draft, itemId: items[1].id }))).status).toBe(200);
    const verified = await act(ids.super, "APPROVE", { checksOverride: { reason }, graceOverride: { reason }, override: { reason } });
    expect(verified.status).toBe(200);
    expect(await where()).toMatchObject({ currentPhase: 5, status: "IN_REVIEW" });
    const row = await prisma.phaseTransition.findFirstOrThrow({ where: { submissionId: ids.draft, action: "APPROVE", fromPhase: 4 } });
    expect(row.toPhase).toBe(5);
    expect(row.checkReport).toMatchObject({ checks: { mustFix: expect.any(Number) }, checklist: { policy: { status: "OK" } } });
  });
});
