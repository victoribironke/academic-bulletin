import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Release R3 (Oversight): D6, D7, L1, B12, K7 and L2 through their routes.
// Uses its own ids (zov-...) and cleans up after itself.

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
import { GET as readSubmission } from "@/app/api/submissions/[id]/route";
import { POST as lateReturn } from "@/app/api/submissions/[id]/late-return/route";
import { GET as readFile } from "@/app/api/files/[...key]/route";
import { GET as readSchool } from "@/app/api/school/route";
import { POST as bulkReturn } from "@/app/api/school/return/route";
import { GET as listRegistryChanges, POST as askRegistryChange } from "@/app/api/registry-changes/route";
import { PATCH as decideRegistryChange } from "@/app/api/registry-changes/[id]/route";
import { POST as signOffRegistry } from "@/app/api/registry/sign-off/route";
import { PATCH as editRegistryCourse } from "@/app/api/master-courses/[id]/route";
import { GET as courseHistory } from "@/app/api/master-courses/[id]/history/route";
import { GET as readMisses } from "@/app/api/search/misses/route";
import { PATCH as markMiss } from "@/app/api/search/misses/[id]/route";
import { POST as addSynonyms } from "@/app/api/search/synonyms/route";
import { DELETE as removeSynonyms } from "@/app/api/search/synonyms/[id]/route";
import { GET as readTower } from "@/app/api/control-tower/route";
import { POST as sendSummary, PUT as setSummary } from "@/app/api/control-tower/summary/route";
import { runChecks } from "@/lib/checks/run";
import { waitingWorkFor } from "@/lib/desk/waiting";
import { recordSearchMiss } from "@/lib/search/misses";
import { minutesKeyFor } from "@/lib/submissions/school-board";
import type { ApiUser } from "@/lib/api-auth";

const ids = {
  school: "zov-school",
  dept: "zov-dept",
  dept2: "zov-dept2",
  p1: "zov-p1",
  p2: "zov-p2",
  p3: "zov-p3",
  dean: "zov-dean",
  hod: "zov-hod",
  hod2: "zov-hod2",
  admin: "zov-admin",
  admin2: "zov-admin2",
  super: "zov-super",
  cycle: "zov-cycle",
  s1: "zov-s1",
  s2: "zov-s2",
  s3: "zov-s3",
  course: "zov-mc",
};
const users = [ids.dean, ids.hod, ids.hod2, ids.admin, ids.admin2, ids.super];
const json = (method: string, body?: unknown) =>
  ({ method, headers: { "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) }) as const;
const req = (path: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost${path}`, json(method, body));
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const as = (userId: string) => {
  authState.userId = userId;
};
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
const words = (count: number, seed: string) => Array.from({ length: count }, (_, index) => `${seed}${index}`).join(" ");

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: [ids.s1, ids.s2, ids.s3, ids.course, ids.cycle] } }] } });
  await prisma.registryChangeRequest.deleteMany({ where: { requestedById: { in: users } } });
  await prisma.searchMiss.deleteMany({ where: { query: { startsWith: "zov " } } });
  await prisma.searchSynonym.deleteMany({ where: { createdById: { in: users } } });
  await prisma.appSetting.deleteMany({ where: { key: "weeklySummaryRecipients" } });
  await prisma.weeklySummary.deleteMany({});
  await prisma.comment.deleteMany({ where: { submissionId: { in: [ids.s1, ids.s2, ids.s3] } } });
  await prisma.phaseTransition.deleteMany({ where: { submissionId: { in: [ids.s1, ids.s2, ids.s3] } } });
  await prisma.submission.deleteMany({ where: { id: { in: [ids.s1, ids.s2, ids.s3] } } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.masterCourse.deleteMany({ where: { code: { startsWith: "ZOV" } } });
  await prisma.programme.deleteMany({ where: { id: { in: [ids.p1, ids.p2, ids.p3] } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: { in: [ids.dept, ids.dept2] } } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZOVS", name: "School of Oversight Tests" } });
  await prisma.department.createMany({
    data: [
      { id: ids.dept, code: "ZOVS-A", name: "Department of Oversight", schoolId: ids.school },
      { id: ids.dept2, code: "ZOVS-B", name: "Department of Review", schoolId: ids.school },
    ],
  });
  await prisma.programme.createMany({
    data: [
      { id: ids.p1, code: "ZOVS-A-ONE", name: "Oversight One", departmentId: ids.dept, duration: 4 },
      { id: ids.p2, code: "ZOVS-A-TWO", name: "Oversight Two", departmentId: ids.dept, duration: 4 },
      { id: ids.p3, code: "ZOVS-B-THR", name: "Review Three", departmentId: ids.dept2, duration: 4 },
    ],
  });
  const person = (id: string, role: ApiUser["role"], extra: object = {}) => ({
    id,
    email: `${id}@babcock.edu.ng`,
    firstName: "Zov",
    lastName: id.replace("zov-", ""),
    role,
    ...extra,
  });
  await prisma.user.createMany({
    data: [
      person(ids.dean, "DEAN", { schoolId: ids.school }),
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept, invitedAt: new Date() }),
      person(ids.hod2, "HOD", { schoolId: ids.school, departmentId: ids.dept2 }),
      person(ids.admin, "ADMIN"),
      person(ids.admin2, "ADMIN"),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" })),
    skipDuplicates: true,
  });
  // The newest active cycle with a calendar, so it is the one in use.
  await prisma.reviewCycle.create({
    data: {
      id: ids.cycle,
      name: "Oversight test cycle",
      createdById: ids.super,
      startedAt: new Date("2100-01-01T00:00:00Z"),
      phases: {
        create: [
          { phase: 1, name: "Departmental Drafting", label: "Drafting", scope: "PROGRAMME", desk: "HOD", opensAt: new Date("2026-11-01"), dueAt: new Date("2099-02-01") },
          { phase: 2, name: "School Board Harmonisation", label: "School Board", scope: "PROGRAMME", desk: "DEAN", opensAt: new Date("2026-11-01"), dueAt: new Date("2099-02-25") },
        ],
      },
      checkpoints: { create: { phase: 2, code: "DCP2", name: "Last day to send back", dueAt: new Date("2099-02-19"), desks: ["DEAN"] } },
    },
  });
  // Two programmes waiting for the Dean, one still drafting.
  await prisma.submission.createMany({
    data: [
      { id: ids.s1, title: "One", programmeId: ids.p1, cycleId: ids.cycle, createdById: ids.hod, currentPhase: 2, status: "IN_REVIEW" },
      { id: ids.s2, title: "Two", programmeId: ids.p2, cycleId: ids.cycle, createdById: ids.hod, currentPhase: 2, status: "IN_REVIEW" },
      { id: ids.s3, title: "Three", programmeId: ids.p3, cycleId: ids.cycle, createdById: ids.hod2 },
    ],
  });
  // A course shared by two programmes, with different titles; and a
  // description copied under another code.
  const same = words(30, "same");
  for (const [submissionId, title, code, content] of [
    [ids.s1, "Oversight Methods", "ZOV 101", words(30, "one")],
    [ids.s2, "Oversight Practice", "ZOV 101", words(30, "one")],
    [ids.s1, "Review Writing", "ZOV 201", same],
    [ids.s3, "Report Writing", "ZOV 301", same],
  ] as const) {
    const course = await prisma.course.create({ data: { submissionId, code, title, units: 3, level: 100, semester: 1 } });
    await prisma.courseDescription.create({ data: { submissionId, courseId: course.id, courseContent: content, learningOutcomes: [] } });
  }
  await prisma.masterCourse.create({ data: { id: ids.course, code: "ZOV 101", title: "Oversight Methods", units: 3, level: 100, semester: 1, ownerDeptId: ids.dept } });
});

afterAll(async () => {
  await cleanUp();
  authState.userId = null;
});

beforeEach(() => {
  authState.userId = null;
});

describe("D6: the Dean's approval records the School Board meeting", () => {
  it("asks for the meeting date and minute reference, shows them in the history, and keeps the minutes off the general file address", async () => {
    as(ids.dean);
    const draft = await (await readSubmission(req(`/api/submissions/${ids.s2}`), params({ id: ids.s2 }))).json();
    expect(draft.workflow.schoolBoard).toBe(true);
    expect(draft.workflow.requiredEvidence).toBe("School Board minute reference");
    expect(draft.workflow.returnRules).toMatchObject({ turnaroundDays: 3, closed: null });

    const noRecord = await transition(req(`/api/submissions/${ids.s2}/transition`, "POST", { action: "APPROVE", checksOverride: undefined }), params({ id: ids.s2 }));
    // The draft has open checks, so the content gates answer first.
    expect([400, 409]).toContain(noRecord.status);

    // Past the content gates (a Super Administrator's checks override), the record is still required.
    as(ids.super);
    const reason = "Test: approving an incomplete test draft past the checks.";
    const missing = await transition(
      req(`/api/submissions/${ids.s2}/transition`, "POST", { action: "APPROVE", checksOverride: { reason }, graceOverride: { reason }, override: { reason } }),
      params({ id: ids.s2 }),
    );
    expect(missing.status).toBe(400);
    expect((await missing.json()).code).toBe("SCHOOL_BOARD_RECORD_REQUIRED");
    const future = await transition(
      req(`/api/submissions/${ids.s2}/transition`, "POST", { action: "APPROVE", checksOverride: { reason }, graceOverride: { reason }, override: { reason }, meetingDate: "2099-01-01", reference: "SB/1" }),
      params({ id: ids.s2 }),
    );
    expect(future.status).toBe(400);
    const approved = await transition(
      req(`/api/submissions/${ids.s2}/transition`, "POST", {
        action: "APPROVE",
        checksOverride: { reason },
        graceOverride: { reason },
        override: { reason },
        meetingDate: today(),
        reference: "SB/2027/04",
      }),
      params({ id: ids.s2 }),
    );
    expect(approved.status).toBe(200);
    const row = await prisma.phaseTransition.findFirstOrThrow({ where: { submissionId: ids.s2, action: "APPROVE", fromPhase: 2 } });
    expect(row.reference).toBe("SB/2027/04");
    expect(row.meetingDate?.toISOString().slice(0, 10)).toBe(today());

    as(ids.admin);
    const key = minutesKeyFor(ids.s2).split("/");
    expect((await readFile(req(`/api/files/${key.join("/")}`), params({ key }))).status).toBe(404);
  });
});

describe("D7 and L1: the Dean returns programmes with revision items", () => {
  it("shows the school's programmes, readiness, days left and the school-wide checks", async () => {
    as(ids.dean);
    const res = await readSchool(req("/api/school"));
    expect(res.status).toBe(200);
    const school = await res.json();
    expect(school.school.id).toBe(ids.school);
    const one = school.programmes.find((row: { submissionId: string }) => row.submissionId === ids.s1);
    expect(one).toMatchObject({ reviewable: true, stage: "School Board Harmonisation" });
    expect(one.mustFix).toBeGreaterThan(0);
    expect(one.deadline?.headline).toBeTruthy();
    const kinds = school.findings.map((finding: { kind: string }) => finding.kind);
    expect(kinds).toContain("SHARED_COURSE_DIFFERS");
    expect(kinds).toContain("NEAR_IDENTICAL");

    // Academic Planning picks the school; a Head of Department can't open it.
    as(ids.admin);
    expect((await readSchool(req(`/api/school?schoolId=${ids.school}`))).status).toBe(200);
    as(ids.hod);
    expect((await readSchool(req("/api/school"))).status).toBe(403);
  });

  it("returns with items tied to a section and field, due in 3 working days, open until the Head marks them done", async () => {
    as(ids.dean);
    const refused = await transition(req(`/api/submissions/${ids.s1}/transition`, "POST", { action: "RETURN", remarks: "Fix it." }), params({ id: ids.s1 }));
    expect(refused.status).toBe(400);
    expect((await refused.json()).code).toBe("REVISION_ITEMS_REQUIRED");

    const items = [
      { section: "overview", field: "Mission", note: "Make it the department's own." },
      { section: "descriptions", field: "ZOV 101 outcomes", note: "Start each with an action word." },
    ];
    const returned = await transition(req(`/api/submissions/${ids.s1}/transition`, "POST", { action: "RETURN", revisionItems: items }), params({ id: ids.s1 }));
    expect(returned.status).toBe(200);
    const body = await returned.json();
    expect(body.returned.items).toBe(2);
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: ids.s1 }, select: { currentPhase: true, status: true } })).toEqual({
      currentPhase: 1,
      status: "CORRECTIONS_REQUIRED",
    });
    const revisions = await prisma.comment.findMany({ where: { submissionId: ids.s1, type: "REVISION" }, orderBy: { section: "asc" } });
    expect(revisions.map((item) => [item.section, item.field])).toEqual([
      ["descriptions", "ZOV 101 outcomes"],
      ["overview", "Mission"],
    ]);
    expect(revisions.every((item) => item.dueAt && item.transitionId)).toBe(true);

    const checks = await runChecks(ids.s1);
    expect(checks.find((result) => result.key === "V13:overview")?.message).toBe("1 revision item from the Dean to make and mark done.");

    const head: ApiUser = { id: ids.hod, email: "", role: "HOD", isActive: true, departmentId: ids.dept, schoolId: ids.school, programmeIds: [] };
    const waiting = await waitingWorkFor(head);
    expect(waiting.find((item) => item.kind === "REVISION_REQUESTED")?.text).toMatch(/^2 revision items from the Dean, due /);
  });

  it("closes returns after DCP2 until Academic Planning allows a late one", async () => {
    // Put s3 at School Board Harmonisation and move DCP2 into the past.
    await prisma.submission.update({ where: { id: ids.s3 }, data: { currentPhase: 2, status: "IN_REVIEW" } });
    await prisma.cycleCheckpoint.updateMany({ where: { cycleId: ids.cycle, code: "DCP2" }, data: { dueAt: new Date("2026-01-05") } });
    const items = [{ section: "overview", field: "Vision", note: "Say where the department is going." }];

    as(ids.dean);
    const closed = await transition(req(`/api/submissions/${ids.s3}/transition`, "POST", { action: "RETURN", revisionItems: items }), params({ id: ids.s3 }));
    expect(closed.status).toBe(409);
    expect((await closed.json()).code).toBe("LAST_RETURN_DAY_PASSED");

    as(ids.hod);
    expect((await lateReturn(req(`/api/submissions/${ids.s3}/late-return`, "POST", { allow: true, reason: "The Senate asked for this change." }), params({ id: ids.s3 }))).status).toBe(403);
    // Site restructure, December 2, 2026: calendar exceptions are the Super Administrator's.
    as(ids.admin);
    expect((await lateReturn(req(`/api/submissions/${ids.s3}/late-return`, "POST", { allow: true, reason: "The Senate asked for this change." }), params({ id: ids.s3 }))).status).toBe(403);
    as(ids.super);
    expect((await lateReturn(req(`/api/submissions/${ids.s3}/late-return`, "POST", { allow: true, reason: "short" }), params({ id: ids.s3 }))).status).toBe(400);
    expect((await lateReturn(req(`/api/submissions/${ids.s3}/late-return`, "POST", { allow: true, reason: "The Senate asked for this change." }), params({ id: ids.s3 }))).status).toBe(200);

    // The Dean's bulk return (L1) follows the same rules; one programme isn't waiting.
    as(ids.dean);
    const bulk = await bulkReturn(
      req("/api/school/return", "POST", {
        returns: [
          { submissionId: ids.s3, items },
          { submissionId: ids.s2, items },
        ],
      }),
    );
    expect(bulk.status).toBe(200);
    const result = await bulk.json();
    expect(result.returned).toBe(1);
    expect(result.results.find((item: { submissionId: string }) => item.submissionId === ids.s2)).toMatchObject({ ok: false });
    // The permission is used up by the return.
    expect((await prisma.submission.findUniqueOrThrow({ where: { id: ids.s3 } })).lateReturnAllowedAt).toBeNull();
    await prisma.cycleCheckpoint.updateMany({ where: { cycleId: ids.cycle, code: "DCP2" }, data: { dueAt: new Date("2099-02-19") } });
  });
});

describe("B12: Registry changes after sign-off", () => {
  it("locks the Registry's facts after sign-off and changes them through an approved request, versioned for the cycle", async () => {
    as(ids.hod);
    expect((await signOffRegistry(req("/api/registry/sign-off", "POST", { signOff: true }))).status).toBe(403);
    // Site restructure, December 2, 2026: signing the Course Catalogue off is the Super Administrator's.
    as(ids.admin);
    expect((await signOffRegistry(req("/api/registry/sign-off", "POST", { signOff: true }))).status).toBe(403);
    as(ids.super);
    expect((await signOffRegistry(req("/api/registry/sign-off", "POST", { signOff: true }))).status).toBe(200);

    // Direct edits of facts are refused; teaching text isn't locked.
    const locked = await editRegistryCourse(req(`/api/master-courses/${ids.course}`, "PATCH", { title: "Oversight Methods II" }), params({ id: ids.course }));
    expect(locked.status).toBe(409);
    expect((await locked.json()).code).toBe("REGISTRY_SIGNED_OFF");

    // A Head asks for their own department's course only.
    as(ids.hod2);
    expect((await askRegistryChange(req("/api/registry-changes", "POST", { masterCourseId: ids.course, changes: { units: 2 }, reason: "Senate approved 2 units." }))).status).toBe(403);
    as(ids.hod);
    expect((await askRegistryChange(req("/api/registry-changes", "POST", { masterCourseId: ids.course, changes: { units: 3 }, reason: "No change really." }))).status).toBe(400);
    const asked = await askRegistryChange(req("/api/registry-changes", "POST", { masterCourseId: ids.course, changes: { units: 2, title: "oversight methods" }, reason: "Senate approved 2 units." }));
    expect(asked.status).toBe(201);
    const { id } = await asked.json();

    // The Head sees it; someone in DAP who didn't ask decides.
    const mine = await (await listRegistryChanges()).json();
    expect(mine.requests.map((item: { id: string }) => item.id)).toContain(id);
    as(ids.hod);
    expect((await decideRegistryChange(req(`/api/registry-changes/${id}`, "PATCH", { decision: "APPROVE" }), params({ id }))).status).toBe(403);
    as(ids.admin);
    expect((await decideRegistryChange(req(`/api/registry-changes/${id}`, "PATCH", { decision: "DECLINE", response: "no" }), params({ id }))).status).toBe(400);
    const decided = await decideRegistryChange(req(`/api/registry-changes/${id}`, "PATCH", { decision: "APPROVE" }), params({ id }));
    expect(decided.status).toBe(200);
    const course = await prisma.masterCourse.findUniqueOrThrow({ where: { id: ids.course } });
    expect(course.units).toBe(2);

    const history = await (await courseHistory(req(`/api/master-courses/${ids.course}/history`), params({ id: ids.course }))).json();
    expect(history.versions).toHaveLength(1);
    expect(history.versions[0]).toMatchObject({ cycle: "Oversight test cycle", before: { units: 3 }, after: { units: 2 } });

    // A request someone asked for themselves goes to another DAP person.
    const own = await askRegistryChange(req("/api/registry-changes", "POST", { masterCourseId: ids.course, changes: { level: 200 }, reason: "It is taught at 200 level." }));
    const ownId = (await own.json()).id;
    expect((await decideRegistryChange(req(`/api/registry-changes/${ownId}`, "PATCH", { decision: "APPROVE" }), params({ id: ownId }))).status).toBe(403);
    as(ids.admin2);
    expect((await decideRegistryChange(req(`/api/registry-changes/${ownId}`, "PATCH", { decision: "DECLINE", response: "Keep it at 100 level for now." }), params({ id: ownId }))).status).toBe(200);

    // Reopening is for a Super Administrator, with a reason.
    as(ids.admin);
    expect((await signOffRegistry(req("/api/registry/sign-off", "POST", { signOff: false, reason: "A long enough reason to reopen it." }))).status).toBe(403);
    as(ids.super);
    expect((await signOffRegistry(req("/api/registry/sign-off", "POST", { signOff: false, reason: "A long enough reason to reopen it." }))).status).toBe(200);
  });
});

describe("K7: failed searches", () => {
  it("counts a search that found nothing, without who searched, and lets DAP add synonyms", async () => {
    await recordSearchMiss("ZOV quantum ethics");
    await recordSearchMiss("zov  quantum ethics");
    await recordSearchMiss("zov someone@babcock.edu.ng");
    as(ids.hod);
    expect((await readMisses(req("/api/search/misses"))).status).toBe(403);
    // Site restructure, December 2, 2026: site settings are the Super Administrator's.
    as(ids.admin);
    expect((await readMisses(req("/api/search/misses"))).status).toBe(403);
    as(ids.super);
    const misses = (await (await readMisses(req("/api/search/misses"))).json()).misses.filter((miss: { query: string }) => miss.query.startsWith("zov "));
    expect(misses).toEqual([expect.objectContaining({ query: "zov quantum ethics", count: 2 })]);
    expect(Object.keys(misses[0])).not.toContain("userId");

    const added = await addSynonyms(req("/api/search/synonyms", "POST", { words: ["zov quantum ethics", "philosophy of science"], missId: misses[0].id }));
    expect(added.status).toBe(201);
    const groupId = (await added.json()).id;
    expect((await prisma.searchMiss.findUniqueOrThrow({ where: { id: misses[0].id } })).handledAt).not.toBeNull();
    // Reopening, and removing a group, which asks for DELETE.
    expect((await markMiss(req(`/api/search/misses/${misses[0].id}`, "PATCH", { handled: false }), params({ id: misses[0].id }))).status).toBe(200);
    expect((await removeSynonyms(req(`/api/search/synonyms/${groupId}`, "DELETE", {}), params({ id: groupId }))).status).toBe(400);
    expect((await removeSynonyms(req(`/api/search/synonyms/${groupId}`, "DELETE", { confirm: "DELETE" }), params({ id: groupId }))).status).toBe(200);
  });
});

describe("L2: the control tower", () => {
  it("shows the phases, desks, grid and queues to Academic Planning only, and keeps the weekly summary's recipients to babcock.edu.ng", async () => {
    as(ids.dean);
    expect((await readTower()).status).toBe(403);
    as(ids.admin);
    const res = await readTower();
    expect(res.status).toBe(200);
    const { tower, summary } = await res.json();
    expect(tower.cycle.id).toBe(ids.cycle);
    expect(tower.phases.map((phase: { phase: number }) => phase.phase)).toEqual([1, 2]);
    const school = tower.grid.schools.find((row: { id: string }) => row.id === ids.school);
    expect(school.programmes).toBe(3);
    expect(Object.keys(school.cells)).toHaveLength(8);
    expect(tower.neverSignedIn.map((person: { id: string }) => person.id)).toEqual(expect.arrayContaining([ids.dean, ids.hod, ids.hod2]));
    expect(summary.recipients).toEqual([]);
    expect(summary.preview[0][0]).toBe("Where the cycle is");

    // Site restructure, December 2, 2026: the Monday summary is the Super Administrator's.
    expect((await setSummary(req("/api/control-tower/summary", "PUT", { recipients: ["zov-avp@babcock.edu.ng"] }))).status).toBe(403);
    as(ids.super);
    expect((await setSummary(req("/api/control-tower/summary", "PUT", { recipients: ["avp@gmail.com"] }))).status).toBe(400);
    const set = await setSummary(req("/api/control-tower/summary", "PUT", { recipients: ["zov-avp@babcock.edu.ng"] }));
    expect(set.status).toBe(200);
    // Without email set up in tests, sending now is refused and nothing is recorded.
    const sent = await sendSummary();
    expect(sent.status).toBe(409);
    expect(await prisma.weeklySummary.count()).toBe(0);
  });
});
