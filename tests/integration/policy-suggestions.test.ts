import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// The new Academic Policy, written with the Heads and Deans (site
// restructure, Stage 3, December 2, 2026). Uses its own ids (zps-...).
const state = vi.hoisted(() => ({ userId: null as string | null, today: "2027-01-20" }));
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
import { GET as list, POST as suggest } from "@/app/api/policy/suggestions/route";
import { PATCH as act } from "@/app/api/policy/suggestions/[id]/route";
import { GET as readNew, POST as approve } from "@/app/api/policy/new/route";
import { PUT as setWindow } from "@/app/api/policy/window/route";
import { POLICY_WINDOW_KEY } from "@/lib/policy/suggestions";
import { waitingWorkFor } from "@/lib/desk/waiting";

const ids = {
  school: "zps-school",
  other: "zps-other-school",
  dept: "zps-dept",
  otherDept: "zps-other-dept",
  hod: "zps-hod",
  otherHod: "zps-other-hod",
  dean: "zps-dean",
  otherDean: "zps-other-dean",
  officer: "zps-officer",
  super: "zps-super",
};
const users = [ids.hod, ids.otherHod, ids.dean, ids.otherDean, ids.officer, ids.super];
const as = (userId: string) => {
  state.userId = userId;
};
const json = (method: string, body: unknown) => new Request("http://localhost", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const step = (id: string, body: object) => act(json("PATCH", body), params(id));
const SIWES = "student-industrial-work-experience-scheme-siwes";
const wording = "Babcock runs SIWES as one contiguous six-month placement of 6 credit units, in a semester of its own.";
const reason = "The bulletin's programmes now give SIWES a semester of its own, as DAP decided.";

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { actorId: { in: users } } });
  const mine = await prisma.policySuggestion.findMany({ where: { authorId: { in: users } }, select: { id: true } });
  await prisma.policySuggestion.updateMany({ where: { id: { in: mine.map((row) => row.id) } }, data: { mergedIntoId: null } });
  await prisma.policySuggestion.deleteMany({ where: { authorId: { in: users } } });
  await prisma.policyVersion.deleteMany({ where: { uploadedById: { in: users } } });
  await prisma.appSetting.deleteMany({ where: { key: POLICY_WINDOW_KEY } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: { in: [ids.dept, ids.otherDept] } } });
  await prisma.school.deleteMany({ where: { id: { in: [ids.school, ids.other] } } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.createMany({ data: [{ id: ids.school, code: "ZPSS", name: "School of Policy" }, { id: ids.other, code: "ZPSO", name: "School of Elsewhere" }] });
  await prisma.department.createMany({
    data: [
      { id: ids.dept, code: "ZPSS-A", name: "Department of Rules", schoolId: ids.school },
      { id: ids.otherDept, code: "ZPSO-A", name: "Department of Other Rules", schoolId: ids.other },
    ],
  });
  const person = (id: string, role: "HOD" | "DEAN" | "ADMIN" | "SUPER_ADMIN", extra: object = {}) => ({
    id,
    email: `${id}@babcock.edu.ng`,
    firstName: "Zps",
    lastName: id.replace("zps-", ""),
    role,
    ...extra,
  });
  await prisma.user.createMany({
    data: [
      person(ids.hod, "HOD", { schoolId: ids.school, departmentId: ids.dept }),
      person(ids.otherHod, "HOD", { schoolId: ids.other, departmentId: ids.otherDept }),
      person(ids.dean, "DEAN", { schoolId: ids.school }),
      person(ids.otherDean, "DEAN", { schoolId: ids.other }),
      person(ids.officer, "ADMIN"),
      person(ids.super, "SUPER_ADMIN"),
    ],
  });
  await prisma.mfaVerification.createMany({ data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })) });
});

afterAll(async () => {
  await cleanUp();
  state.userId = null;
});

beforeEach(() => {
  state.userId = null;
  state.today = "2027-01-20";
});

const newSuggestion = async (userId: string, body: object) => {
  as(userId);
  const res = await suggest(json("POST", { kind: "CHANGE", sectionId: SIWES, text: wording, reason, ...body }));
  return { status: res.status, id: ((await res.json()) as { id?: string }).id ?? "" };
};

describe("The new Academic Policy (Stage 3)", () => {
  it("lets Heads and Deans suggest only while suggestions are open; DAP at any time", async () => {
    state.today = "2026-12-20";
    expect((await newSuggestion(ids.hod, {})).status).toBe(409);
    const dap = await newSuggestion(ids.officer, {});
    expect(dap.status).toBe(201);
    expect(await prisma.policySuggestion.findUniqueOrThrow({ where: { id: dap.id } })).toMatchObject({ origin: "DAP", status: "ENDORSED", sectionTitle: "Student Industrial Work Experience Scheme (SIWES)" });
    state.today = "2027-01-20";
    expect((await newSuggestion(ids.hod, { sectionId: "no-such-section" })).status).toBe(400);
    expect((await newSuggestion(ids.hod, { reason: "Short." })).status).toBe(400);
  });

  it("sends a Head's suggestion to their Dean, who endorses with edits or declines with a note", async () => {
    const first = await newSuggestion(ids.hod, {});
    expect(first.status).toBe(201);
    const second = await newSuggestion(ids.hod, { kind: "NEW_SECTION", sectionId: SIWES, title: "Teaching Practice", text: "Teaching practice follows the professional body's timetable.", reason: "Education programmes need their own placement rules." });
    expect(second.status).toBe(201);

    // The Dean sees it waiting; the other school's Dean doesn't see it at all.
    expect((await waitingWorkFor({ id: ids.dean, email: "", role: "DEAN", isActive: true, departmentId: null, schoolId: ids.school, programmeIds: [] })).find((item) => item.kind === "POLICY")?.text).toBe("2 policy suggestions to endorse");
    as(ids.otherDean);
    const theirs = await (await list()).json();
    expect(theirs.suggestions.map((row: { id: string }) => row.id)).not.toContain(first.id);
    expect((await step(first.id, { action: "ENDORSE" })).status).toBe(403);

    as(ids.dean);
    expect((await step(second.id, { action: "DEAN_DECLINE", note: "" })).status).toBe(400);
    expect((await step(second.id, { action: "DEAN_DECLINE", note: "The School will raise it with Education." })).status).toBe(200);
    const edited = `${wording} No other course is taken in that semester.`;
    expect((await step(first.id, { action: "ENDORSE", text: edited, note: "Endorsed by the School Board." })).status).toBe(200);
    expect(await prisma.policySuggestion.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ status: "ENDORSED", endorsedText: edited, deanById: ids.dean });

    // The Head sees the Dean's note and the edited wording.
    as(ids.hod);
    const mine = await (await list()).json();
    expect(mine.suggestions.find((row: { id: string }) => row.id === first.id)).toMatchObject({ wording: edited, dean: { note: "Endorsed by the School Board.", edited: true } });
    expect(mine.suggestions.find((row: { id: string }) => row.id === second.id)).toMatchObject({ status: "DEAN_DECLINED", statusLabel: "Declined by the Dean" });
  });

  it("lets DAP accept, merge and decline, with a reason the author sees, and flags rules the checks use", async () => {
    as(ids.officer);
    const all = await (await list()).json();
    const endorsed = all.suggestions.filter((row: { status: string }) => row.status === "ENDORSED");
    expect(endorsed).toHaveLength(2);
    const [fromHod, fromDap] = [endorsed.find((row: { origin: string }) => row.origin === "HOD"), endorsed.find((row: { origin: string }) => row.origin === "DAP")];
    expect((await step(fromDap.id, { action: "MERGE", intoId: fromHod.id, note: "Says the same as the School's." })).status).toBe(200);
    expect((await step(fromHod.id, { action: "ACCEPT" })).status).toBe(200);
    const credits = await newSuggestion(ids.officer, { sectionId: "academic-load", text: "A student may register for at most 26 credit units a semester.", reason: "Medicine's clinical years need a larger maximum load." });
    expect(await prisma.policySuggestion.findUniqueOrThrow({ where: { id: credits.id }, select: { touchesChecks: true } })).toEqual({ touchesChecks: true });
    as(ids.officer);
    expect((await step(credits.id, { action: "DECLINE", note: "The load stays at 24 credit units." })).status).toBe(200);

    as(ids.hod);
    const seen = (await (await list()).json()).suggestions.find((row: { id: string }) => row.id === fromHod.id);
    expect(seen).toMatchObject({ status: "ACCEPTED", dap: { by: "Zps officer" } });
  });

  it("builds the new policy from the accepted suggestions, and only the Super Administrator approves it for Senate", async () => {
    as(ids.hod);
    const draft = await (await readNew()).json();
    const siwes = draft.sections.find((section: { id: string }) => section.id === SIWES);
    expect(siwes).toMatchObject({ changed: true, body: `${wording} No other course is taken in that semester.` });
    expect(draft.undecided).toBe(0);

    expect((await approve(json("POST", { action: "APPROVE_FOR_SENATE" }))).status).toBe(403);
    as(ids.officer);
    expect((await approve(json("POST", { action: "APPROVE_FOR_SENATE" }))).status).toBe(403);
    as(ids.super);
    const done = await approve(json("POST", { action: "APPROVE_FOR_SENATE" }));
    expect(done.status).toBe(201);
    const version = await prisma.policyVersion.findUniqueOrThrow({ where: { id: (await done.json()).id } });
    expect(version).toMatchObject({ isCurrent: false });
    expect(version.approvedForSenateAt).not.toBeNull();
    expect(version.content).toContain("No other course is taken in that semester.");

    const current = await approve(json("POST", { action: "MAKE_CURRENT", versionId: version.id }));
    expect(current.status).toBe(200);
    expect((await prisma.policyVersion.findUniqueOrThrow({ where: { id: version.id } })).isCurrent).toBe(true);
    await prisma.policyVersion.update({ where: { id: version.id }, data: { isCurrent: false } });
  });

  it("lets only the Super Administrator change the dates, in order", async () => {
    as(ids.officer);
    expect((await setWindow(json("PUT", { opens: "2027-01-04", closes: "2027-03-08", consolidationCloses: "2027-04-30", approveBy: "2027-05-14" }))).status).toBe(403);
    as(ids.super);
    expect((await setWindow(json("PUT", { opens: "2027-03-08", closes: "2027-01-04", consolidationCloses: "2027-04-30", approveBy: "2027-05-14" }))).status).toBe(400);
    expect((await setWindow(json("PUT", { opens: "2026-12-01", closes: "2027-03-08", consolidationCloses: "2027-04-30", approveBy: "2027-05-14" }))).status).toBe(200);
    state.today = "2026-12-20";
    as(ids.hod);
    expect((await (await list()).json()).stage).toBe("SUGGESTING");
  });
});
