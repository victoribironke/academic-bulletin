import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// The draft Academic Policy 2027-2031 (DAP, December 2, 2026): the Super
// Administrator drafts it; Heads and Deans read, comment and suggest from the
// midpoint of drafting. Uses its own ids (zpd-...).
const state = vi.hoisted(() => ({ userId: null as string | null, today: "2026-12-10" }));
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
vi.mock("@/lib/clock", () => ({ calendarNow: async () => new Date(`${state.today}T10:00:00.000Z`) }));
import prisma from "@/lib/prisma";
import { GET as readDraft, POST as saveDraft } from "@/app/api/policy/draft/route";
import { POST as comment } from "@/app/api/policy/comments/route";
import { DELETE as takeBack, PATCH as reply } from "@/app/api/policy/comments/[id]/route";
import { POST as suggest } from "@/app/api/policy/suggestions/route";
import { POLICY_WINDOW_KEY } from "@/lib/policy/suggestions";

const ids = {
  school: "zpd-school",
  other: "zpd-other-school",
  dept: "zpd-dept",
  otherDept: "zpd-other-dept",
  hod: "zpd-hod",
  otherHod: "zpd-other-hod",
  coordinator: "zpd-coordinator",
  dean: "zpd-dean",
  officer: "zpd-officer",
  super: "zpd-super",
};
const users = [ids.hod, ids.otherHod, ids.coordinator, ids.dean, ids.officer, ids.super];
const as = (userId: string) => {
  state.userId = userId;
};
const json = (method: string, body?: unknown) =>
  new Request("http://localhost", { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const draftView = async () => (await readDraft()).json();

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { actorId: { in: users } } });
  await prisma.policyComment.deleteMany({ where: { authorId: { in: users } } });
  await prisma.policySuggestion.deleteMany({ where: { authorId: { in: users } } });
  await prisma.policyDraftRevision.deleteMany({ where: { createdById: { in: users } } });
  await prisma.appSetting.deleteMany({ where: { key: POLICY_WINDOW_KEY } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: { in: [ids.dept, ids.otherDept] } } });
  await prisma.school.deleteMany({ where: { id: { in: [ids.school, ids.other] } } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.createMany({ data: [{ id: ids.school, code: "ZPDS", name: "School of Drafts" }, { id: ids.other, code: "ZPDO", name: "School of Others" }] });
  await prisma.department.createMany({
    data: [
      { id: ids.dept, code: "ZPDS-A", name: "Department of Drafting", schoolId: ids.school },
      { id: ids.otherDept, code: "ZPDO-A", name: "Department of Elsewhere", schoolId: ids.other },
    ],
  });
  const person = (id: string, role: "HOD" | "DEAN" | "ADMIN" | "SUPER_ADMIN" | "PROGRAMME_COORDINATOR", extra: object = {}) => ({
    id,
    email: `${id}@babcock.edu.ng`,
    firstName: "Zpd",
    lastName: id.replace("zpd-", ""),
    role,
    ...extra,
  });
  await prisma.user.createMany({
    data: [
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      person(ids.otherHod, "HOD", { schoolId: ids.other, departmentId: ids.otherDept }),
      person(ids.coordinator, "PROGRAMME_COORDINATOR", { schoolId: ids.school, departmentId: ids.dept }),
      person(ids.dean, "DEAN", { schoolId: ids.school }),
      person(ids.officer, "ADMIN"),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.mfaVerification.createMany({
    data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })),
  });
});

afterAll(async () => {
  await cleanUp();
  state.userId = null;
});

beforeEach(() => {
  state.userId = null;
  state.today = "2026-12-10";
});

describe("The draft Academic Policy 2027-2031", () => {
  let sectionId = "";
  let revisionId = "";

  it("is the Super Administrator's to begin and write, section by section, each save a revision", async () => {
    as(ids.officer);
    expect((await saveDraft(json("POST", { action: "START_FROM_CURRENT" }))).status).toBe(403);
    as(ids.super);
    const begun = await saveDraft(json("POST", { action: "START_FROM_CURRENT" }));
    expect(begun.status).toBe(201);
    expect((await saveDraft(json("POST", { action: "START_FROM_CURRENT" }))).status).toBe(409);
    const view = await draftView();
    expect(view.draft.title).toBe("Babcock University Academic Policy 2027-2031 (draft)");
    expect(view.draft.sections.length).toBeGreaterThan(20);
    sectionId = view.draft.sections[3].id;
    const edited = await saveDraft(
      json("POST", { action: "EDIT_SECTION", sectionId, title: view.draft.sections[3].title, body: "The rewritten text of this section, for the new bulletin.", note: "Rewritten." }),
    );
    expect(edited.status).toBe(201);
    revisionId = (await edited.json()).revisionId;
    const after = await draftView();
    expect(after.draft.revisionId).toBe(revisionId);
    expect(after.draft.revisions).toBe(2);
    expect(after.draft.sections[3].body).toBe("The rewritten text of this section, for the new bulletin.");
    expect(after.draft.sections[4]).toEqual(view.draft.sections[4]);
    expect(await prisma.activityLog.count({ where: { actorId: ids.super, action: "POLICY_DRAFT_SAVED" } })).toBe(2);
  });

  it("stays with Academic Planning until the midpoint, January 18", async () => {
    as(ids.officer);
    expect((await draftView()).draft).not.toBeNull();
    as(ids.hod);
    const early = await draftView();
    expect(early.access.read).toBe(false);
    expect(early.draft).toBeNull();
    const refused = await comment(json("POST", { sectionId, body: "A comment before the draft opens to Heads." }));
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatch(/opens for comments on/);
  });

  it("then opens to Heads and Deans to read, comment and suggest, until February 22", async () => {
    state.today = "2027-01-18";
    as(ids.hod);
    const view = await draftView();
    expect(view.access).toMatchObject({ read: true, comment: true, edit: false });
    expect((await comment(json("POST", { sectionId, body: "Too short" }))).status).toBe(400);
    expect((await comment(json("POST", { sectionId, body: "Please say how this applies to part-time students." }))).status).toBe(201);
    as(ids.otherHod);
    expect((await comment(json("POST", { sectionId, body: "A comment from another school's department." }))).status).toBe(201);
    as(ids.coordinator);
    expect((await draftView()).access.read).toBe(true);
    expect((await comment(json("POST", { sectionId, body: "A coordinator's comment goes through the Head." }))).status).toBe(403);

    // Suggestions are made against the draft's sections.
    as(ids.hod);
    const suggested = await suggest(
      json("POST", { kind: "CHANGE", sectionId, text: "New wording proposed for this section of the draft policy.", reason: "It reads better and matches the new bulletin." }),
    );
    expect(suggested.status).toBe(201);
    expect((await prisma.policySuggestion.findFirstOrThrow({ where: { authorId: ids.hod } })).baseVersionId).toBe(`draft:${revisionId}`);

    state.today = "2027-02-23";
    expect((await comment(json("POST", { sectionId, body: "A comment after the window has closed." }))).status).toBe(409);
  });

  it("shows each person the comments they should see, and lets DAP reply", async () => {
    state.today = "2027-01-20";
    as(ids.dean);
    expect((await draftView()).comments.map((row: { body: string }) => row.body)).toEqual(["Please say how this applies to part-time students."]);
    as(ids.otherHod);
    expect((await draftView()).comments.map((row: { body: string }) => row.body)).toEqual(["A comment from another school's department."]);
    as(ids.super);
    const all = (await draftView()).comments;
    expect(all).toHaveLength(2);
    const first = all.find((row: { body: string }) => row.body.startsWith("Please say"));
    as(ids.hod);
    expect((await reply(json("PATCH", { reply: "Noted." }), params(first.id))).status).toBe(403);
    as(ids.super);
    expect((await reply(json("PATCH", { reply: "Section 4 now covers part-time students." }), params(first.id))).status).toBe(200);
    as(ids.hod);
    const mine = (await draftView()).comments[0];
    expect(mine.reply.text).toBe("Section 4 now covers part-time students.");
    expect(mine.can.remove).toBe(false);
    expect((await takeBack(json("DELETE"), params(first.id))).status).toBe(409);
    as(ids.otherHod);
    const other = (await draftView()).comments[0];
    expect((await takeBack(json("DELETE"), params(other.id))).status).toBe(200);
  });
});
