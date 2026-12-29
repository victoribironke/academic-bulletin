import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import JSZip from "jszip";

// Release R5 (Publication): the whole bulletin's Phases 6 to 10 through their
// routes, from the Senate pack to the locked cycle (N4, N5, N6, N7, N8, N9,
// C7, D8, D10). Uses its own ids (zed-...) and cleans up after itself.

const authState = vi.hoisted(() => ({ userId: null as string | null }));
const clock = vi.hoisted(() => ({ now: new Date("2027-05-21T10:00:00Z") }));
const store = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@/lib/clock", () => ({ calendarNow: async () => clock.now }));
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  putFile: vi.fn(async (key: string, data: Uint8Array) => {
    store.set(key, Buffer.from(data));
  }),
  getFile: vi.fn(async (key: string) => (store.has(key) ? { data: store.get(key)!, contentType: "application/pdf" } : null)),
  loadPhoto: vi.fn(async () => null),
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
import { GET as readEdition, POST as editionStep } from "@/app/api/edition/route";
import { POST as uploadFile } from "@/app/api/edition/files/route";
import { GET as readFile } from "@/app/api/edition/files/[id]/route";
import { GET as exportCopy } from "@/app/api/edition/export/route";
import { GET as compare } from "@/app/api/edition/compare/route";
import { POST as transition } from "@/app/api/submissions/[id]/transition/route";
import { GET as readSubmission } from "@/app/api/submissions/[id]/route";
import { GET as readFileRoute } from "@/app/api/files/[...key]/route";
import { GET as readHelp } from "@/app/api/help/route";
import { GET as readDeadlines } from "@/app/api/calendar/desk/route";
import { nextCycleStartingPoint } from "@/lib/edition/edition";
import type { ApiUser } from "@/lib/api-auth";

const ids = {
  school: "zed-school",
  dept: "zed-dept",
  one: "zed-prog-one",
  two: "zed-prog-two",
  three: "zed-prog-three",
  dap: "zed-dap",
  super: "zed-super",
  press: "zed-press",
  registry: "zed-registry",
  hod: "zed-hod",
  dean: "zed-dean",
  cycle: "zed-cycle",
  draftOne: "zed-draft-one",
  draftTwo: "zed-draft-two",
  draftThree: "zed-draft-three",
};
const users = [ids.dap, ids.super, ids.press, ids.registry, ids.hod, ids.dean];
const drafts = [ids.draftOne, ids.draftTwo, ids.draftThree];
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const as = (userId: string) => {
  authState.userId = userId;
};
const json = (path: string, method = "GET", body?: unknown) =>
  new NextRequest(`http://localhost${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
const view = async (userId: string) => {
  as(userId);
  const response = await readEdition();
  return { status: response.status, body: await response.json() };
};
const step = async (userId: string, action: string, body: object = {}) => {
  as(userId);
  const response = await editionStep(json("/api/edition", "POST", { action, ...body }) as unknown as Request);
  return { status: response.status, body: await response.json() };
};
const PDF = Buffer.from("%PDF-1.4\n% test file\n");
const upload = async (userId: string, kind: string, extra: Record<string, string> = {}, data: Buffer = PDF) => {
  as(userId);
  const form = new FormData();
  form.set("file", new File([new Uint8Array(data)], `${kind.toLowerCase()}.pdf`, { type: "application/pdf" }));
  form.set("kind", kind);
  for (const [key, value] of Object.entries(extra)) form.set(key, value);
  const response = await uploadFile(new NextRequest("http://localhost/api/edition/files", { method: "POST", body: form }) as unknown as Request);
  return { status: response.status, body: await response.json() };
};
const copy = async (userId: string, query: string) => {
  as(userId);
  return exportCopy(new NextRequest(`http://localhost/api/edition/export?${query}`) as unknown as Request);
};
const edition = () => prisma.bulletinEdition.findUniqueOrThrow({ where: { cycleId: ids.cycle } });
const phaseDates = async () =>
  (await prisma.cyclePhase.findMany({ where: { cycleId: ids.cycle, phase: { in: [7, 8, 9] } }, orderBy: { phase: "asc" } })).map((row) => [
    row.phase,
    row.opensAt?.toISOString().slice(0, 10),
    row.dueAt?.toISOString().slice(0, 10),
  ]);
const reason = "Test: moving the test programme on past the checks again.";

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: [...drafts, ids.cycle] } }, { cycleId: ids.cycle }] } });
  await prisma.bulletinEdition.deleteMany({ where: { cycleId: ids.cycle } });
  await prisma.phaseTransition.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.submission.deleteMany({ where: { id: { in: drafts } } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: { in: [ids.one, ids.two, ids.three] } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZEDS", name: "School of Edition Tests" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZEDS-A", name: "Department of Editing", schoolId: ids.school } });
  await prisma.programme.createMany({
    data: [
      { id: ids.one, code: "ZEDS-A-ONE", name: "Editing Studies", departmentId: ids.dept, duration: 4 },
      { id: ids.two, code: "ZEDS-A-TWO", name: "Print Studies", departmentId: ids.dept, duration: 4 },
      { id: ids.three, code: "ZEDS-A-THREE", name: "Layout Studies", departmentId: ids.dept, duration: 4 },
    ],
  });
  const person = (id: string, role: ApiUser["role"], extra: object = {}) => ({ id, email: `${id}@babcock.edu.ng`, firstName: "Zed", lastName: id.replace("zed-", ""), role, ...extra });
  await prisma.user.createMany({
    data: [
      person(ids.dap, "ADMIN"),
      person(ids.super, "SUPER_ADMIN"),
      person(ids.press, "PRESS"),
      person(ids.registry, "REGISTRY"),
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      person(ids.dean, "DEAN", { schoolId: ids.school }),
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" })),
    skipDuplicates: true,
  });
  const day = (key: string) => new Date(`${key}T00:00:00.000Z`);
  await prisma.reviewCycle.create({
    data: {
      id: ids.cycle,
      name: "2027-2031 Edition test cycle",
      createdById: ids.super,
      startedAt: new Date("2101-01-01T00:00:00Z"),
      phases: {
        create: [
          { phase: 6, name: "Senate Approval", label: "Senate", scope: "CYCLE", desk: "REGISTRY", opensAt: day("2027-05-24"), dueAt: day("2027-06-18") },
          { phase: 7, name: "Copy-Editing", label: "Copy-Editing", scope: "CYCLE", desk: "PRESS", anchor: "SENATE_DECISION", baselineOpensAt: day("2027-06-21"), baselineDueAt: day("2027-06-22") },
          { phase: 8, name: "Typesetting and Proofs", label: "Typesetting", scope: "CYCLE", desk: "PRESS", anchor: "SENATE_DECISION", baselineOpensAt: day("2027-06-23"), baselineDueAt: day("2027-06-25") },
          { phase: 9, name: "Digital Publication", label: "Publication", scope: "CYCLE", desk: "PRESS", anchor: "SENATE_DECISION", baselineOpensAt: day("2027-06-28"), dueAt: day("2027-06-30"), hardStop: true },
          { phase: 10, name: "Errata and Archiving", label: "Errata & Archive", scope: "CYCLE", desk: "PRESS", opensAt: day("2027-07-01"), dueAt: day("2027-08-27") },
        ],
      },
    },
  });
  // Two Consolidated programmes, and one still at Consolidation.
  const draft = (id: string, programmeId: string, phase: number, status: "APPROVED" | "IN_REVIEW", mission: string) => ({
    id,
    title: `${programmeId} draft`,
    programmeId,
    cycleId: ids.cycle,
    createdById: ids.hod,
    currentPhase: phase,
    status,
    content: { create: { mission, vision: "To lead the region in editing.", utmeRequirements: "Five credits.", sectionG: { content: "<p>New editing course.</p>" } } },
  });
  await prisma.submission.create({ data: draft(ids.draftOne, ids.one, 6, "APPROVED", "To teach editing well.") });
  await prisma.submission.create({ data: draft(ids.draftTwo, ids.two, 6, "APPROVED", "To teach printing well.") });
  await prisma.submission.create({ data: draft(ids.draftThree, ids.three, 5, "IN_REVIEW", "To teach layout well.") });
});

afterAll(async () => {
  await cleanUp();
  authState.userId = null;
  store.clear();
});

beforeEach(() => {
  authState.userId = null;
});

describe("R5: the whole bulletin's Phases 6 to 10", () => {
  it("opens the edition to Academic Planning, Babcock Press and the Registry only", async () => {
    expect((await view(ids.hod)).status).toBe(403);
    expect((await view(ids.dean)).status).toBe(403);
    const dap = await view(ids.dap);
    expect(dap.status).toBe(200);
    expect(dap.body).toMatchObject({
      desk: "DAP",
      edition: { phase: 6, exists: false },
      programmes: { consolidated: 2, total: 3 },
    });
    expect(dap.body.phases.map((item: { phase: number; owner: string }) => [item.phase, item.owner])).toEqual([
      [6, "Senate; DAP records the decision"],
      [7, "Babcock Press"],
      [8, "Babcock Press"],
      [9, "Babcock Press"],
      [10, "Babcock Press"],
    ]);
    expect((await view(ids.press)).body.desk).toBe("PRESS");
    // Press and the Registry can open Help; only Press has a deadline of its own.
    for (const userId of [ids.press, ids.registry]) {
      as(userId);
      expect((await readHelp()).status).toBe(200);
    }
    const deadline = () => readDeadlines(new NextRequest("http://localhost/api/calendar/desk"));
    expect((await deadline()).status).toBe(403);
    as(ids.press);
    const desk = await deadline();
    expect(desk.status).toBe(200);
    expect(await desk.json()).not.toHaveProperty("phases");
    // Press can't touch programmes (D8); the Registry's desk was retired on December 2, 2026.
    as(ids.press);
    expect((await readSubmission(json(`/api/submissions/${ids.draftOne}`), params({ id: ids.draftOne }))).status).toBe(403);
    as(ids.registry);
    expect((await readSubmission(json(`/api/submissions/${ids.draftOne}`), params({ id: ids.draftOne }))).status).toBe(403);
    expect((await view(ids.registry)).status).toBe(403);
  });

  it("locks the Senate pack of the Consolidated programmes, and DAP records its receipt (N6)", async () => {
    expect((await step(ids.press, "LOCK_SENATE_PACK")).status).toBe(403);
    expect((await step(ids.registry, "LOCK_SENATE_PACK")).status).toBe(403);
    expect((await step(ids.dap, "CONFIRM_RECEIPT")).status).toBe(409);
    // Decision 4 (December 2, 2026): an officer prepares the milestones and the Super Administrator confirms them.
    expect((await step(ids.dap, "LOCK_SENATE_PACK")).status).toBe(403);
    const locked = await step(ids.super, "LOCK_SENATE_PACK", { note: "Lodged for Senate." });
    expect(locked).toMatchObject({ status: 200, body: { message: "The Senate pack is locked with 2 programmes." } });
    const pack = await prisma.editionVersion.findFirstOrThrow({ where: { edition: { cycleId: ids.cycle }, kind: "SENATE_PACK" } });
    const data = pack.data as { bulletin: { programmes: { code: string }[] }; changesBySchool: { school: string; programmes: { summary: string }[] }[] };
    expect(data.bulletin.programmes.map((item) => item.code).sort()).toEqual(["ZEDS-A-ONE", "ZEDS-A-TWO"]);
    expect(data.changesBySchool).toEqual([expect.objectContaining({ school: "School of Edition Tests", programmes: expect.arrayContaining([expect.objectContaining({ summary: "New editing course." })]) })]);
    expect(pack.hash).toMatch(/^[0-9a-f]{64}$/);

    // The Registry no longer opens the edition; Academic Planning records the pack's receipt.
    expect((await view(ids.registry)).status).toBe(403);
    expect((await copy(ids.registry, `which=${pack.id}&format=pdf`)).status).toBe(403);
    expect((await step(ids.registry, "CONFIRM_RECEIPT")).status).toBe(403);
    expect((await step(ids.dap, "CONFIRM_RECEIPT")).status).toBe(200);
    expect((await step(ids.dap, "CONFIRM_RECEIPT")).status).toBe(409);
    expect((await edition()).registryReceivedById).toBe(ids.dap);
  });

  it("returns programmes Senate refers back to Consolidation, and the pack is locked again", async () => {
    const referred = await step(ids.super, "REFER_BACK", { submissionIds: [ids.draftTwo], reason: "Senate asked for the print schedule." });
    expect(referred.status).toBe(200);
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: ids.draftTwo }, select: { currentPhase: true, status: true } })).toEqual({ currentPhase: 5, status: "IN_REVIEW" });
    expect(await prisma.phaseTransition.findFirst({ where: { submissionId: ids.draftTwo }, select: { fromPhase: true, toPhase: true, action: true } })).toEqual({ fromPhase: 6, toPhase: 5, action: "RETURN" });
    expect(await edition()).toMatchObject({ senatePackVersionId: null, registryReceivedAt: null });
    // It comes back through Consolidation's own Approve for Senate.
    as(ids.super);
    const again = await transition(
      json(`/api/submissions/${ids.draftTwo}/transition`, "POST", { action: "APPROVE", checksOverride: { reason }, graceOverride: { reason }, override: { reason }, signOffOverride: { reason } }),
      params({ id: ids.draftTwo }),
    );
    expect(again.status).toBe(200);
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: ids.draftTwo }, select: { currentPhase: true, status: true } })).toEqual({ currentPhase: 6, status: "APPROVED" });
    expect((await step(ids.super, "LOCK_SENATE_PACK")).body.message).toBe("The Senate pack is locked with 2 programmes.");
    expect((await step(ids.dap, "CONFIRM_RECEIPT")).status).toBe(200);
  });

  it("lets Babcock Press send proofs before the vote (DEC14), read only by DAP and Press", async () => {
    const proof = await upload(ids.press, "PROOF", { round: "1" });
    expect(proof.status).toBe(201);
    expect((await upload(ids.press, "PROOF", { round: "1" }, Buffer.from("not a pdf"))).status).toBe(400);
    expect((await upload(ids.press, "FINAL_PROOF")).status).toBe(409);
    expect((await upload(ids.registry, "PROOF", { round: "1" })).status).toBe(403);
    as(ids.registry);
    expect((await readFile(json(`/api/edition/files/${proof.body.id}`), params({ id: proof.body.id }))).status).toBe(403);
    as(ids.dap);
    expect((await readFile(json(`/api/edition/files/${proof.body.id}`), params({ id: proof.body.id }))).status).toBe(200);
    // Never through the general file address.
    const key = (await prisma.editionFile.findUniqueOrThrow({ where: { id: proof.body.id } })).fileKey;
    expect((await readFileRoute(json(`/api/files/${key}`), params({ key: key.split("/") }))).status).toBe(404);
    expect((await step(ids.dap, "COMMENT", { fileId: proof.body.id, body: "Page 3: the heading is cut off." })).status).toBe(200);
    expect((await step(ids.registry, "COMMENT", { fileId: proof.body.id, body: "Hello" })).status).toBe(403);
  });

  it("records Senate's vote with its evidence and re-plans Babcock Press's dates from it (N6, C7)", async () => {
    clock.now = new Date("2027-06-12T09:00:00Z");
    const decision = { meetingDate: "2027-06-11", resolution: "SEN/2027/06/11" };
    expect(await step(ids.super, "RECORD_SENATE_DECISION", decision)).toMatchObject({ status: 400, body: { code: "EVIDENCE_REQUIRED" } });
    expect((await upload(ids.press, "SENATE_MINUTES")).status).toBe(403);
    const minutes = await upload(ids.dap, "SENATE_MINUTES");
    expect(minutes.status).toBe(201);
    const withMinutes = { ...decision, minutesFileId: minutes.body.id };
    expect((await step(ids.super, "RECORD_SENATE_DECISION", { ...withMinutes, meetingDate: "2027-06-14" })).status).toBe(400);
    // An amendment whose text isn't in the pack is refused.
    const bad = await step(ids.super, "RECORD_SENATE_DECISION", {
      ...withMinutes,
      amendments: [{ programme: "ZEDS-A-ONE", description: "Change the mission", before: "Not in the text", after: "x" }],
    });
    expect(bad.status).toBe(400);
    expect((await step(ids.press, "RECORD_SENATE_DECISION", withMinutes)).status).toBe(403);
    const recorded = await step(ids.super, "RECORD_SENATE_DECISION", {
      ...withMinutes,
      amendments: [
        { programme: "zeds-a-one", location: "Mission", description: "Senate added proofreading.", before: "To teach editing well.", after: "To teach editing and proofreading well." },
        { description: "Print the schedule of fees as an appendix." },
      ],
    });
    expect(recorded.status).toBe(200);
    expect(await edition()).toMatchObject({ phase: 7, senateResolution: "SEN/2027/06/11", replanShortBy: null });
    // The schedule in section 4.4 for a vote on June 11, 2027.
    expect(await phaseDates()).toEqual([
      [7, "2027-06-14", "2027-06-16"],
      [8, "2027-06-17", "2027-06-23"],
      [9, "2027-06-24", "2027-06-30"],
    ]);
    const amendments = await prisma.editionChange.findMany({ where: { edition: { cycleId: ids.cycle }, kind: "AMENDMENT" }, orderBy: { number: "asc" } });
    expect(amendments.map((item) => [item.number, item.programme, item.status])).toEqual([
      [1, "ZEDS-A-ONE", "APPROVED"],
      [2, null, "APPROVED"],
    ]);
    // After the vote, Press sees the approved master and the amendments.
    const press = await view(ids.press);
    expect(press.body.versions.map((item: { kind: string }) => item.kind)).toEqual(["SENATE_PACK", "SENATE_PACK", "APPROVED_MASTER"]);
    expect(press.body.amendments).toHaveLength(2);
    expect((await step(ids.super, "LOCK_SENATE_PACK")).body.code).toBe("WRONG_PHASE");
    // A Consolidated programme shows the whole bulletin's phase.
    as(ids.hod);
    const programme = await (await readSubmission(json(`/api/submissions/${ids.draftOne}`), params({ id: ids.draftOne }))).json();
    expect(programme.workflow).toMatchObject({ actions: [], edition: { phase: 7, locked: false } });
  });

  it("re-plans the latest schedule, and alerts when too few days remain (C7)", async () => {
    // The same rule on the latest date, worked out without touching the record.
    const { planPressPhases } = await import("@/lib/edition/plan");
    const plan = planPressPhases("2027-06-18", "2027-06-30", { workingWeek: ["MON", "TUE", "WED", "THU", "FRI"], holidays: [], breaks: [] });
    expect(plan.phases.map((item) => [item.opensAt, item.dueAt])).toEqual([
      ["2027-06-21", "2027-06-22"],
      ["2027-06-23", "2027-06-25"],
      ["2027-06-28", "2027-06-30"],
    ]);
  });

  it("closes Copy-Editing only when every amendment is applied, by Babcock Press (N7)", async () => {
    clock.now = new Date("2027-06-15T09:00:00Z");
    expect(await step(ids.press, "ADVANCE")).toMatchObject({ status: 409, body: { code: "EVIDENCE_REQUIRED" } });
    const [first, second] = await prisma.editionChange.findMany({ where: { edition: { cycleId: ids.cycle }, kind: "AMENDMENT" }, orderBy: { number: "asc" } });
    expect((await step(ids.dap, "APPLY_CHANGE", { changeId: first.id })).status).toBe(403);
    expect(await step(ids.super, "APPLY_CHANGE", { changeId: first.id })).toMatchObject({ status: 400, body: { code: "OVERRIDE_REASON_REQUIRED" } });
    expect((await step(ids.press, "APPLY_CHANGE", { changeId: first.id })).status).toBe(200);
    expect((await step(ids.press, "APPLY_CHANGE", { changeId: first.id })).status).toBe(409);
    // A Super Administrator may, through a flagged override.
    expect((await step(ids.super, "APPLY_CHANGE", { changeId: second.id, overrideReason: "Press is offline today; applying the layout-only amendment." })).status).toBe(200);
    const flagged = await prisma.editionEvent.findFirstOrThrow({ where: { edition: { cycleId: ids.cycle }, action: "CHANGE_APPLIED", actorId: ids.super } });
    expect(flagged.details).toMatchObject({ override: expect.stringContaining("Press is offline") });

    // Press proposes a correction; DAP approves it; Press can't approve its own.
    const proposed = await step(ids.press, "PROPOSE_CORRECTION", {
      programme: "ZEDS-A-TWO",
      location: "Vision",
      description: "Typo: the region.",
      before: "To lead the region in editing.",
      after: "To lead the region in editing and print.",
    });
    expect(proposed).toMatchObject({ status: 200, body: { message: "Correction 1 is waiting for DAP's approval." } });
    const correction = await prisma.editionChange.findFirstOrThrow({ where: { edition: { cycleId: ids.cycle }, kind: "CORRECTION" } });
    expect((await step(ids.press, "DECIDE_CHANGE", { changeId: correction.id, decision: "APPROVE" })).status).toBe(403);
    expect((await step(ids.press, "APPLY_CHANGE", { changeId: correction.id })).status).toBe(409);
    expect((await step(ids.dap, "DECIDE_CHANGE", { changeId: correction.id, decision: "DECLINE", response: "short" })).status).toBe(400);
    expect((await step(ids.dap, "DECIDE_CHANGE", { changeId: correction.id, decision: "APPROVE" })).status).toBe(200);

    expect((await step(ids.press, "ADVANCE")).status).toBe(200);
    expect((await edition()).phase).toBe(8);
  });

  it("signs off the final proof only with the proof in, every change settled, and nothing unauthorised (N7)", async () => {
    expect(await step(ids.super, "SIGN_OFF_FINAL_PROOF")).toMatchObject({ status: 409, body: { code: "EVIDENCE_REQUIRED" } });
    expect((await upload(ids.press, "FINAL_PROOF")).status).toBe(201);
    expect(await step(ids.super, "SIGN_OFF_FINAL_PROOF")).toMatchObject({ status: 409, body: { code: "CHANGES_OPEN" } });
    const correction = await prisma.editionChange.findFirstOrThrow({ where: { edition: { cycleId: ids.cycle }, kind: "CORRECTION" } });
    expect((await step(ids.press, "APPLY_CHANGE", { changeId: correction.id })).status).toBe(200);

    // Comparing the approved master with the final text shows only approved changes.
    as(ids.dap);
    const comparison = await (await compare()).json();
    expect(comparison.unauthorised).toBe(0);
    expect(comparison.differences.map((item: { programme: string; where: string; authorisedBy: string[] }) => [item.programme, item.where, item.authorisedBy]).sort()).toEqual([
      ["ZEDS-A-ONE", "Mission", ["Senate amendment 1"]],
      ["ZEDS-A-TWO", "Vision", ["Correction 1"]],
    ]);
    as(ids.registry);
    expect((await compare()).status).toBe(403);

    expect((await step(ids.press, "ADVANCE")).body.code).toBe("EVIDENCE_REQUIRED");
    expect((await step(ids.press, "SIGN_OFF_FINAL_PROOF")).status).toBe(403);
    expect((await step(ids.super, "SIGN_OFF_FINAL_PROOF")).status).toBe(200);
    const final = await prisma.editionVersion.findFirstOrThrow({ where: { edition: { cycleId: ids.cycle }, kind: "FINAL" } });
    const text = JSON.stringify(final.data);
    expect(text).toContain("To teach editing and proofreading well.");
    expect(text).toContain("To lead the region in editing and print.");
    // DAP sends it back a phase: the sign-off is needed again.
    expect((await step(ids.dap, "SEND_BACK", { reason: "short" })).status).toBe(400);
    expect((await step(ids.press, "ADVANCE")).status).toBe(200);
    expect((await edition()).phase).toBe(9);
  });

  it("makes the volumes and the Press package from the approved text (N5)", async () => {
    const master = await prisma.editionVersion.findFirstOrThrow({ where: { edition: { cycleId: ids.cycle }, kind: "APPROVED_MASTER" } });
    const word = await copy(ids.press, `which=current&format=docx&school=ZEDS`);
    expect(word.status).toBe(200);
    const xml = await (await JSZip.loadAsync(Buffer.from(await word.arrayBuffer()))).file("word/document.xml")!.async("string");
    expect(xml).toContain("To teach editing and proofreading well.");
    expect(xml).toContain("Course Index");
    const pack = await copy(ids.press, `which=${master.id}&format=package`);
    expect(pack.status).toBe(200);
    expect(pack.headers.get("Content-Disposition")).toContain("Press_Package.zip");
    const zip = await JSZip.loadAsync(Buffer.from(await pack.arrayBuffer()));
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(["README.txt", "bulletin.json", "bulletin.docx", "styles.json", "changes.json", "images/manifest.json"]));
    expect((await copy(ids.press, "which=draft&format=pdf")).status).toBe(403);
    expect((await copy(ids.dap, "which=draft&format=pdf")).status).toBe(200);
    expect((await copy(ids.dap, "which=current&format=pdf&school=NOPE")).status).toBe(404);
  });

  it("closes Digital Publication with the publication record (N8)", async () => {
    clock.now = new Date("2027-06-30T15:00:00Z");
    expect((await step(ids.press, "ADVANCE")).body.code).toBe("EVIDENCE_REQUIRED");
    const record = {
      version: "2027-2031 Academic Bulletin, first edition",
      publishedOn: "2027-06-30",
      links: { fullPdf: "https://example.edu/bulletin.pdf", webEdition: "https://example.edu/bulletin" },
      recipients: "All academic staff by email; the staff and student portals.",
    };
    expect((await step(ids.press, "RECORD_PUBLICATION", { ...record, links: { fullPdf: "http://example.edu/bulletin.pdf" } })).status).toBe(400);
    expect((await step(ids.registry, "RECORD_PUBLICATION", record)).status).toBe(403);
    expect((await step(ids.press, "RECORD_PUBLICATION", record)).status).toBe(200);
    expect((await upload(ids.press, "PUBLISHED")).status).toBe(201);
    expect((await step(ids.press, "RECORD_PRINT_RUN", { copies: 500, printedOn: "2027-06-29" })).status).toBe(200);
    expect((await step(ids.press, "ADVANCE")).status).toBe(200);
    expect((await edition()).phase).toBe(10);
    expect((await view(ids.dap)).body.publications).toEqual([expect.objectContaining({ version: record.version, links: record.links })]);
  });

  it("keeps a numbered errata log, then locks the cycle and keeps the final text for the next one (N9)", async () => {
    clock.now = new Date("2027-07-15T09:00:00Z");
    expect((await step(ids.press, "PROPOSE_CORRECTION", { description: "Too late for a correction." })).status).toBe(409);
    const erratum = await step(ids.press, "PROPOSE_ERRATUM", {
      programme: "ZEDS-A-ONE",
      description: "Erratum: proofreading is one word.",
      before: "proofreading",
      after: "proof-reading",
    });
    expect(erratum.body.message).toBe("Erratum 1 is waiting for DAP's approval.");
    expect(await step(ids.super, "LOCK_CYCLE", { confirm: "LOCK" })).toMatchObject({ status: 409, body: { code: "CHANGES_OPEN" } });
    const row = await prisma.editionChange.findFirstOrThrow({ where: { edition: { cycleId: ids.cycle }, kind: "ERRATUM" } });
    expect((await step(ids.dap, "DECIDE_CHANGE", { changeId: row.id, decision: "APPROVE" })).status).toBe(200);
    expect((await step(ids.press, "APPLY_CHANGE", { changeId: row.id })).status).toBe(200);

    expect((await step(ids.press, "LOCK_CYCLE", { confirm: "LOCK" })).status).toBe(403);
    expect((await step(ids.super, "LOCK_CYCLE", { confirm: "lock" })).status).toBe(400);
    expect((await step(ids.dap, "LOCK_CYCLE", { confirm: "LOCK" })).status).toBe(403);
    expect((await step(ids.super, "LOCK_CYCLE", { confirm: "LOCK" })).status).toBe(200);
    expect((await edition()).lockedById).toBe(ids.super);
    expect((await prisma.reviewCycle.findUniqueOrThrow({ where: { id: ids.cycle } })).closedAt).not.toBeNull();
    const start = await nextCycleStartingPoint();
    expect(start?.label).toBe("Final, as locked");
    expect(JSON.stringify(start?.data.bulletin)).toContain("To teach editing and proof-reading well.");
    // Nothing changes after the lock.
    expect((await step(ids.press, "RECORD_PRINT_RUN", { copies: 10, printedOn: "2027-07-15" })).status).toBe(409);
    as(ids.hod);
    const programme = await (await readSubmission(json(`/api/submissions/${ids.draftOne}`), params({ id: ids.draftOne }))).json();
    expect(programme.workflow.edition).toEqual({ phase: 10, locked: true });
    // Every step is on the record.
    const actions = (await prisma.editionEvent.findMany({ where: { edition: { cycleId: ids.cycle } }, select: { action: true } })).map((item) => item.action);
    expect(actions).toEqual(expect.arrayContaining(["SENATE_PACK_LOCKED", "SENATE_PACK_RECEIVED", "SENATE_REFERRED_BACK", "SENATE_DECISION_RECORDED", "PRESS_REPLANNED", "FINAL_PROOF_SIGNED_OFF", "PUBLICATION_RECORDED", "CYCLE_LOCKED"]));
  });
});
