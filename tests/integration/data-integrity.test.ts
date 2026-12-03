import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// DAP, December 3, 2026: Heads and Deans, one staff entry per person, one
// Head per department, specialisations, copied requirements and programme
// overrides. Uses its own ids (zdi-...).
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
import prisma from "@/lib/prisma";
import { GET as getLeaders, PATCH as patchLeaders } from "@/app/api/submissions/[id]/leaders/route";
import { POST as createStaff } from "@/app/api/staff/route";
import { PATCH as updateStaff } from "@/app/api/staff/[id]/route";
import { PATCH as updateUser } from "@/app/api/users/[id]/route";
import { GET as listSpecialisations, POST as addSpecialisation } from "@/app/api/submissions/[id]/specialisations/route";
import { DELETE as removeSpecialisation, PATCH as renameSpecialisation } from "@/app/api/submissions/[id]/specialisations/[specialisationId]/route";
import { PATCH as updateCourse } from "@/app/api/courses/[id]/route";
import { loadDraftData } from "@/lib/checks/run";
import { propagateMasterCourseChanges } from "@/lib/courses/propagation";

const ids = {
  school: "zdi-school",
  otherSchool: "zdi-school-2",
  dept: "zdi-dept",
  otherDept: "zdi-dept-2",
  programme: "zdi-prog",
  sibling: "zdi-prog-sibling",
  otherProgramme: "zdi-prog-2",
  super: "zdi-super",
  officer: "zdi-officer",
  hod: "zdi-hod",
  otherHod: "zdi-hod-2",
  dean: "zdi-dean",
  spare: "zdi-spare",
  cycle: "zdi-cycle",
  draft: "zdi-draft",
  siblingDraft: "zdi-draft-sibling",
  otherDraft: "zdi-draft-2",
  master: "zdi-master",
};
const users = [ids.super, ids.officer, ids.hod, ids.otherHod, ids.dean, ids.spare];
const drafts = [ids.draft, ids.siblingDraft, ids.otherDraft];
const programmes = [ids.programme, ids.sibling, ids.otherProgramme];
const UTME = "Five credit passes at SSCE including English Language, Mathematics, Physics, Chemistry and Biology at not more than two sittings.";

const as = (userId: string) => {
  state.userId = userId;
};
const json = (url: string, method: string, body?: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
const call = async (response: Response) => ({ status: response.status, body: await response.json() });
const leaders = (method: "GET" | "PATCH", body?: unknown) =>
  (method === "GET" ? getLeaders(json(`/api/submissions/${ids.draft}/leaders`, "GET"), { params: Promise.resolve({ id: ids.draft }) }) : patchLeaders(json(`/api/submissions/${ids.draft}/leaders`, "PATCH", body), { params: Promise.resolve({ id: ids.draft }) })).then(call);

async function cleanUp() {
  await prisma.activityLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: [ids.school, ids.dept, ...drafts] } }] } });
  await prisma.course.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.specialisation.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.submissionContent.deleteMany({ where: { submissionId: { in: drafts } } });
  await prisma.submission.deleteMany({ where: { id: { in: drafts } } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programmeCourse.deleteMany({ where: { programmeId: { in: programmes } } });
  await prisma.masterCourse.deleteMany({ where: { id: ids.master } });
  await prisma.staff.deleteMany({ where: { departmentId: { in: [ids.dept, ids.otherDept] } } });
  await prisma.programme.deleteMany({ where: { id: { in: programmes } } });
  await prisma.mfaVerification.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.department.deleteMany({ where: { id: { in: [ids.dept, ids.otherDept] } } });
  await prisma.school.deleteMany({ where: { id: { in: [ids.school, ids.otherSchool] } } });
}

beforeAll(async () => {
  await cleanUp();
  await prisma.school.createMany({
    data: [
      { id: ids.school, code: "ZDI", name: "Zdi School" },
      { id: ids.otherSchool, code: "ZDJ", name: "Zdj School" },
    ],
  });
  await prisma.department.createMany({
    data: [
      { id: ids.dept, code: "ZDI-A", name: "Department of Zdi", schoolId: ids.school },
      { id: ids.otherDept, code: "ZDJ-A", name: "Department of Zdj", schoolId: ids.otherSchool },
    ],
  });
  await prisma.programme.createMany({
    data: [
      { id: ids.programme, code: "ZDI-A-1", name: "Zdi Laboratory Science", departmentId: ids.dept, duration: 4 },
      { id: ids.sibling, code: "ZDI-A-2", name: "Zdi Sibling", departmentId: ids.dept, duration: 4 },
      { id: ids.otherProgramme, code: "ZDJ-A-1", name: "Zdj Engineering", departmentId: ids.otherDept, duration: 5 },
    ],
  });
  await prisma.user.createMany({
    data: [
      { id: ids.super, email: "zdi-super@babcock.edu.ng", firstName: "Zdi", lastName: "Super", role: "SUPER_ADMIN" },
      { id: ids.officer, email: "zdi-officer@babcock.edu.ng", firstName: "Zdi", lastName: "Officer", role: "ADMIN" },
      { id: ids.hod, email: "zdi-hod@babcock.edu.ng", firstName: "Zdi", lastName: "Head", role: "HOD", departmentId: ids.dept, schoolId: ids.school },
      { id: ids.otherHod, email: "zdi-hod2@babcock.edu.ng", firstName: "Zdj", lastName: "Head", role: "HOD", departmentId: ids.otherDept, schoolId: ids.otherSchool },
      { id: ids.dean, email: "zdi-dean@babcock.edu.ng", firstName: "Zdi", lastName: "Dean", role: "DEAN", schoolId: ids.school },
      { id: ids.spare, email: "zdi-spare@babcock.edu.ng", firstName: "Zdi", lastName: "Spare", role: "LECTURER", departmentId: ids.dept, schoolId: ids.school },
    ],
  });
  await prisma.mfaVerification.createMany({ data: users.map((userId) => ({ userId, sessionId: `session-${userId}`, method: "AUTHENTICATOR" as const })) });
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "Zdi cycle", createdById: ids.super } });
  await prisma.submission.createMany({
    data: [
      { id: ids.draft, title: "Zdi draft", programmeId: ids.programme, cycleId: ids.cycle, createdById: ids.hod },
      { id: ids.siblingDraft, title: "Zdi sibling", programmeId: ids.sibling, cycleId: ids.cycle, createdById: ids.hod },
      { id: ids.otherDraft, title: "Zdj draft", programmeId: ids.otherProgramme, cycleId: ids.cycle, createdById: ids.otherHod },
    ],
  });
  await prisma.submissionContent.createMany({
    data: [
      { submissionId: ids.draft, utmeRequirements: `<p>${UTME}</p>`, totalUnits: 6 },
      { submissionId: ids.siblingDraft, utmeRequirements: UTME },
      { submissionId: ids.otherDraft, utmeRequirements: UTME },
    ],
  });
});

afterAll(async () => {
  await cleanUp();
  state.userId = null;
});

beforeEach(() => {
  state.userId = null;
});

describe("Heads and Deans (DAP, December 3, 2026)", () => {
  it("lets each office's holder, Academic Planning and the Super Administrator change it, and no one else", async () => {
    as(ids.hod);
    expect((await leaders("GET")).body.canEdit).toEqual({ dean: false, hod: true });
    expect((await leaders("PATCH", { role: "hod", title: "mrs", name: "Ada  Head", capacity: "ACTING" })).status).toBe(200);
    const refused = await leaders("PATCH", { role: "dean", name: "Not Theirs" });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe("Only the Dean of Zdi School, Academic Planning or the Super Administrator can change the Dean's details.");

    as(ids.dean);
    expect((await leaders("GET")).body.canEdit).toEqual({ dean: true, hod: false });
    expect((await leaders("PATCH", { role: "dean", title: "Prof.", name: "Bola Dean" })).status).toBe(200);
    expect((await leaders("PATCH", { role: "hod", name: "Changed" })).status).toBe(403);

    as(ids.officer);
    expect((await leaders("PATCH", { role: "dean", capacity: "ACTING" })).status).toBe(200);

    const record = await prisma.department.findUniqueOrThrow({ where: { id: ids.dept } });
    expect(record).toMatchObject({ hodTitle: "Mrs.", hodName: "Ada Head", hodCapacity: "ACTING" });
    const school = await prisma.school.findUniqueOrThrow({ where: { id: ids.school } });
    expect(school).toMatchObject({ deanTitle: "Prof.", deanName: "Bola Dean", deanCapacity: "ACTING" });
  });

  it("keeps the title to the list and logs what each change replaced", async () => {
    as(ids.hod);
    const bad = await leaders("PATCH", { role: "hod", title: "Pastor" });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("Choose the title from the list: Mr., Mrs., Miss, Dr., Prof., Engr..");
    expect((await leaders("PATCH", { role: "hod", title: "Dr.", capacity: "SUBSTANTIVE" })).status).toBe(200);
    const entry = await prisma.activityLog.findFirstOrThrow({ where: { action: "LEADER_UPDATED", entityId: ids.dept, actorId: ids.hod }, orderBy: { createdAt: "desc" } });
    expect(entry.metadata).toMatchObject({ before: { hodTitle: "Mrs.", hodCapacity: "ACTING" }, changes: { hodTitle: "Dr.", hodCapacity: "SUBSTANTIVE" } });
  });
});

describe("Staff Directory and offices: one of each", () => {
  const person = { title: "DR", gender: "FEMALE", highestQualification: "PHD", academicRank: "LECTURER_I", type: "ACADEMIC", departmentId: ids.dept } as const;

  it("refuses a second entry for the same person, by name or by email", async () => {
    as(ids.hod);
    const first = await createStaff(json("/api/staff", "POST", { ...person, surname: "Adeyemi", firstName: "Bisi", email: "bisi@babcock.edu.ng" }));
    expect(first.status).toBe(201);
    const byName = await call(await createStaff(json("/api/staff", "POST", { ...person, surname: "ADEYEMI ", firstName: "bisi" })));
    expect(byName.status).toBe(409);
    expect(byName.body.code).toBe("DUPLICATE_STAFF");
    const byEmail = await call(await createStaff(json("/api/staff", "POST", { ...person, surname: "Okafor", firstName: "Chidi", email: "BISI@babcock.edu.ng" })));
    expect(byEmail.status).toBe(409);
    expect(byEmail.body.error).toContain("with that email");
  });

  it("refuses an edit that makes one entry another person's, but still saves a row unchanged", async () => {
    as(ids.hod);
    const other = await prisma.staff.create({ data: { ...person, surname: "Okafor", firstName: "Chidi" } });
    const clash = await updateStaff(json(`/api/staff/${other.id}`, "PATCH", { surname: "Adeyemi", firstName: "Bisi" }), { params: Promise.resolve({ id: other.id }) });
    expect(clash.status).toBe(409);
    // A pair from before the rule: the Staff Directory's whole-row save still goes through.
    const legacy = await prisma.staff.create({ data: { ...person, surname: "Okafor", firstName: "Chidi" } });
    const resaved = await updateStaff(json(`/api/staff/${legacy.id}`, "PATCH", { ...legacy, email: null }), { params: Promise.resolve({ id: legacy.id }) });
    expect(resaved.status).toBe(200);
  });

  it("refuses a second active Head for a department", async () => {
    as(ids.super);
    const second = await call(await updateUser(json(`/api/users/${ids.spare}`, "PATCH", { role: "HOD", departmentId: ids.dept }) as never, { params: Promise.resolve({ id: ids.spare }) }));
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("Department of Zdi already has an active Head of Department, Zdi Head. Change that account's role or deactivate it first.");
  });
});

describe("Specialisations inside a programme", () => {
  it("are named by the Head, hold courses of their own draft only, and leave only when empty", async () => {
    as(ids.hod);
    const route = { params: Promise.resolve({ id: ids.draft }) };
    const added = await call(await addSpecialisation(json(`/api/submissions/${ids.draft}/specialisations`, "POST", { name: "Haematology" }), route));
    expect(added.status).toBe(201);
    expect((await addSpecialisation(json(`/api/submissions/${ids.draft}/specialisations`, "POST", { name: " haematology " }), route)).status).toBe(409);
    const second = await call(await addSpecialisation(json(`/api/submissions/${ids.draft}/specialisations`, "POST", { name: "Chemical Pathology" }), route));
    const renamed = await renameSpecialisation(json("", "PATCH", { name: "Chemical  Pathology Option" }), { params: Promise.resolve({ id: ids.draft, specialisationId: second.body.id }) });
    expect((await call(renamed)).body.name).toBe("Chemical Pathology Option");

    const own = await prisma.course.create({ data: { code: "ZDI 401", title: "Zdi haematology", units: 3, level: 400, semester: 1, submissionId: ids.draft } });
    const set = await updateCourse(json(`/api/courses/${own.id}`, "PATCH", { specialisationId: added.body.id }), { params: Promise.resolve({ id: own.id }) });
    expect(set.status).toBe(200);
    expect((await prisma.course.findUniqueOrThrow({ where: { id: own.id } })).specialisationId).toBe(added.body.id);

    // Another draft's specialisation is refused by the route, and by the database.
    const foreign = await prisma.specialisation.create({ data: { submissionId: ids.otherDraft, name: "Elsewhere" } });
    const wrong = await updateCourse(json(`/api/courses/${own.id}`, "PATCH", { specialisationId: foreign.id }), { params: Promise.resolve({ id: own.id }) });
    expect(wrong.status).toBe(400);
    await expect(prisma.course.update({ where: { id: own.id }, data: { specialisationId: foreign.id } })).rejects.toThrow();

    const listed = await call(await listSpecialisations(json("", "GET"), route));
    expect(listed.body.specialisations).toEqual([
      { id: added.body.id, name: "Haematology", courses: 1 },
      { id: second.body.id, name: "Chemical Pathology Option", courses: 0 },
    ]);
    const params = (specialisationId: string) => ({ params: Promise.resolve({ id: ids.draft, specialisationId }) });
    expect((await removeSpecialisation(json("", "DELETE", { confirm: "DELETE" }), params(added.body.id))).status).toBe(409);
    expect((await removeSpecialisation(json("", "DELETE"), params(second.body.id))).status).toBe(400);
    expect((await removeSpecialisation(json("", "DELETE", { confirm: "DELETE" }), params(second.body.id))).status).toBe(200);

    const data = await loadDraftData(ids.draft);
    expect(data.specialisations).toEqual([{ id: added.body.id, name: "Haematology" }]);
    expect(data.courses.find((course) => course.code === "ZDI 401")?.specialisationId).toBe(added.body.id);
  });

  it("flags requirements word for word the same as another department's programme, not a sibling's", async () => {
    const data = await loadDraftData(ids.draft);
    expect(data.copiedRequirements).toEqual([
      { field: "utmeRequirements", label: "UTME requirements", section: "admission", programmes: ["Zdj Engineering (Department of Zdj)"] },
    ]);
  });
});

describe("Course Catalogue changes keep each programme's own course", () => {
  it("leaves a programme's own title and course content as they are", async () => {
    await prisma.masterCourse.create({ data: { id: ids.master, code: "ZDI 301", title: "Zdi methods", units: 2, level: 300, semester: 1 } });
    await prisma.programmeCourse.create({
      data: { programmeId: ids.programme, courseId: ids.master, titleOverride: "Zdi laboratory methods", courseContentOverride: "Our own content." },
    });
    const ours = await prisma.course.create({
      data: { code: "ZDI 301", title: "Zdi laboratory methods", units: 2, level: 300, semester: 1, submissionId: ids.draft, masterCourseId: ids.master, description: { create: { submissionId: ids.draft, courseContent: "Our own content.", learningOutcomes: [] } } },
    });
    const theirs = await prisma.course.create({
      data: { code: "ZDI 301", title: "Zdi methods", units: 2, level: 300, semester: 1, submissionId: ids.otherDraft, masterCourseId: ids.master, description: { create: { submissionId: ids.otherDraft, courseContent: "Shared content.", learningOutcomes: [] } } },
    });
    await propagateMasterCourseChanges({ id: ids.master, title: "Zdi research methods", courseContent: "New shared content." });
    const after = await prisma.course.findMany({ where: { id: { in: [ours.id, theirs.id] } }, include: { description: true } });
    const byId = new Map(after.map((course) => [course.id, course]));
    expect(byId.get(ours.id)).toMatchObject({ title: "Zdi laboratory methods", description: { courseContent: "Our own content." } });
    expect(byId.get(theirs.id)).toMatchObject({ title: "Zdi research methods", description: { courseContent: "New shared content." } });
  });
});
