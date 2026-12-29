import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// The 70/30 check and Babcock's SIWES semester on real drafts (DAP, December
// 1 and 2, 2026). Uses its own ids (zns-...).
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/clock", () => ({ calendarNow: async () => new Date("2027-01-10T09:00:00+01:00") }));
import prisma from "@/lib/prisma";
import { loadDraftData, runChecks } from "@/lib/checks/run";
import { placeGeneralEducationAroundSiwes } from "@/lib/courses/siwes-placement";

const ids = {
  school: "zns-school",
  dept: "zns-dept",
  programme: "zns-prog",
  user: "zns-super",
  cycle: "zns-cycle",
  draft: "zns-draft",
  plain: "zns-plain",
  plainProgramme: "zns-prog-2",
  national: "zns-mc-101",
  nationalSiwes: "zns-mc-299",
};

async function cleanUp() {
  await prisma.course.deleteMany({ where: { submissionId: { in: [ids.draft, ids.plain] } } });
  await prisma.submission.deleteMany({ where: { id: { in: [ids.draft, ids.plain] } } });
  await prisma.programmeCourse.deleteMany({ where: { programmeId: { in: [ids.programme, ids.plainProgramme] } } });
  await prisma.masterCourse.deleteMany({ where: { id: { in: [ids.national, ids.nationalSiwes] } } });
  await prisma.reviewCycle.deleteMany({ where: { id: ids.cycle } });
  await prisma.programme.deleteMany({ where: { id: { in: [ids.programme, ids.plainProgramme] } } });
  await prisma.user.deleteMany({ where: { id: ids.user } });
  await prisma.department.deleteMany({ where: { id: ids.dept } });
  await prisma.school.deleteMany({ where: { id: ids.school } });
}

const course = (submissionId: string, code: string, title: string, units: number, level: number, semester: number) => ({
  submissionId,
  code,
  title,
  units,
  level,
  semester,
  status: "CORE" as const,
});

beforeAll(async () => {
  await cleanUp();
  await prisma.school.create({ data: { id: ids.school, code: "ZNSS", name: "School of National Tests" } });
  await prisma.department.create({ data: { id: ids.dept, code: "ZNSS-A", name: "Department of Shares", schoolId: ids.school } });
  await prisma.user.create({ data: { id: ids.user, email: "zns-super@babcock.edu.ng", firstName: "Zns", lastName: "Super", role: "SUPER_ADMIN" } });
  await prisma.programme.createMany({
    data: [
      { id: ids.programme, code: "ZNSS-A-ONE", name: "Share Studies", departmentId: ids.dept, duration: 4 },
      { id: ids.plainProgramme, code: "ZNSS-A-TWO", name: "Plain Studies", departmentId: ids.dept, duration: 4 },
    ],
  });
  await prisma.reviewCycle.create({ data: { id: ids.cycle, name: "National cycle", createdById: ids.user, isActive: false, startedAt: new Date("2100-01-01T00:00:00Z") } });
  // The programme's national (CCMAS) list, as the national curriculum sync links it.
  await prisma.masterCourse.createMany({
    data: [
      { id: ids.national, code: "ZNS 101", title: "National foundations", units: 3, level: 100, semester: 1, curriculumSource: "CCMAS 2023" },
      { id: ids.nationalSiwes, code: "ZNS 299", title: "SIWES I", units: 3, level: 200, semester: 1, curriculumSource: "CCMAS 2023" },
    ],
  });
  await prisma.programmeCourse.createMany({
    data: [
      { programmeId: ids.programme, courseId: ids.national, isCore: true },
      { programmeId: ids.programme, courseId: ids.nationalSiwes, isCore: true },
    ],
  });
  await prisma.submission.createMany({
    data: [
      { id: ids.draft, title: "Share", programmeId: ids.programme, cycleId: ids.cycle, createdById: ids.user },
      { id: ids.plain, title: "Plain", programmeId: ids.plainProgramme, cycleId: ids.cycle, createdById: ids.user },
    ],
  });
  await prisma.course.createMany({
    data: [
      course(ids.draft, "GST 312", "Peace and Conflict Resolution", 2, 300, 2),
      course(ids.draft, "ENT 312", "Venture Creation", 2, 300, 2),
      // Live drafts carry the code in every title after the first (titles are unique per draft).
      course(ids.draft, "BU-GST 032", "Citizenship Orientation (BU-GST 032)", 0, 300, 2),
      course(ids.draft, "ZNS 302", "Shared semester course", 3, 300, 2),
      course(ids.draft, "ZNS 399", "Students Industrial Work Experience Scheme (SIWES)", 6, 300, 2),
      course(ids.draft, "BU-ZNS 210", "Babcock innovation course", 8, 200, 1),
      // No SIWES here: the General Education rows stay put.
      course(ids.plain, "GST 312", "Peace and Conflict Resolution", 2, 300, 2),
      course(ids.plain, "BU-GST 032", "Citizenship Orientation", 0, 300, 2),
    ],
  });
});

afterAll(cleanUp);

describe("Babcock's SIWES semester", () => {
  it("moves the General Education courses to the first semester and drops Citizenship Orientation, once", async () => {
    // Reported in code order (it was the database's order, which made this test fail now and then).
    expect(await placeGeneralEducationAroundSiwes(prisma, ids.draft)).toEqual({ moved: ["ENT 312", "GST 312"], dropped: ["BU-GST 032"] });
    const rows = await prisma.course.findMany({ where: { submissionId: ids.draft, code: { in: ["GST 312", "ENT 312", "BU-GST 032"] } }, select: { code: true, semester: true } });
    expect(rows.sort((a, b) => a.code.localeCompare(b.code))).toEqual([
      { code: "ENT 312", semester: 1 },
      { code: "GST 312", semester: 1 },
    ]);
    expect(await placeGeneralEducationAroundSiwes(prisma, ids.draft)).toEqual({ moved: [], dropped: [] });
    expect(await placeGeneralEducationAroundSiwes(prisma, ids.plain)).toEqual({ moved: [], dropped: [] });
    expect(await prisma.course.count({ where: { submissionId: ids.plain, semester: 2, level: 300 } })).toBe(2);
  });

  it("asks the Head to move the department's own courses out of the SIWES semester", async () => {
    const results = await runChecks(ids.draft);
    const shared = results.find((result) => result.key.startsWith("SIWES:shared"));
    expect(shared).toMatchObject({ level: "MUST", message: "SIWES has 300 level, second semester to itself. Move ZNS 302 to another semester." });
    // The citizenship row it dropped isn't reported missing from the General Education block.
    expect(results.find((result) => result.rule === "V5")?.message ?? "").not.toContain("BU-GST 032");
  });
});

describe("the 70/30 check", () => {
  it("loads the programme's national list and lists the national core courses still missing, with SIWES standing in", async () => {
    const data = await loadDraftData(ids.draft);
    expect(data.national).toEqual({
      known: true,
      courses: expect.arrayContaining([expect.objectContaining({ code: "ZNS 101", units: 3, core: true })]),
    });
    const results = await runChecks(ids.draft);
    const missing = results.find((result) => result.key.startsWith("N70:missing"));
    expect(missing).toMatchObject({ level: "MUST", items: ["ZNS 101"] });
    // ZNS 299 (SIWES I) is covered by the programme's own 6-credit SIWES.
    expect(missing?.items).not.toContain("ZNS 299");
    // 8 of 21 units are Babcock's (BU-): 13 national, 2 short of 70%.
    const share = results.find((result) => result.key.startsWith("N70:share"));
    expect(share?.level).toBe("CHECK");
    expect(share?.message).toContain("62% national (from NUC's curriculum, the CCMAS) and 38% Babcock, counted in credit units (13 of 21). NUC's rule is at least 70% national: 2 more credit units must come from NUC courses");
  });

  it("measures a programme DAP hasn't named a national list for, by course code (DAP, December 15, 2026)", async () => {
    expect((await loadDraftData(ids.plain)).national).toEqual({ known: false, courses: [] });
    // GST 312 alone: all national, and no list to find missing courses with.
    expect((await runChecks(ids.plain)).filter((result) => result.rule === "N70")).toEqual([]);
    const added = await prisma.course.create({ data: course(ids.plain, "BU-ZNS 211", "Babcock course", 3, 200, 1) });
    const results = await runChecks(ids.plain);
    expect(results.filter((result) => result.rule === "N70").map((result) => [result.level, result.key])).toEqual([["CHECK", "N70:share:40"]]);
    expect(results.find((result) => result.rule === "INNOV")?.items).toEqual(["BU-ZNS 211"]);
    await prisma.course.delete({ where: { id: added.id } });
  });
});
