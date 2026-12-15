import { describe, expect, it } from "vitest";
import { babcockCourses, babcockPercent, isBabcockCode, isSiwesCourse, nationalShare, pathsUnderShare, percent, siwesProblems, siwesSemesterFor, type NationalList, type ShareCourse } from "@/lib/checks/national-share";
import { generalEducationBlockFor, isCitizenshipOrientation } from "@/lib/courses/general-education";
import { siwesRowRefusal } from "@/lib/courses/siwes-guard";

// DAP, December 1 and 2, 2026: the 70/30 rule in credit units over the whole
// programme, and Babcock's single 6-credit SIWES semester.
const row = (code: string, units: number, level: number, extra: Partial<ShareCourse> = {}): ShareCourse => ({
  code,
  title: extra.title ?? `${code} course`,
  units,
  level,
  semester: extra.semester ?? 1,
  status: extra.status ?? "CORE",
  ...extra,
});
const national: NationalList = {
  known: true,
  courses: [
    { code: "CSC 101", title: "Intro", units: 3, level: 100, core: true },
    { code: "CSC 201", title: "Programming", units: 3, level: 200, core: true },
    { code: "CSC 299", title: "SIWES I", units: 3, level: 200, core: true },
    { code: "CSC 399", title: "SIWES II", units: 3, level: 300, core: true },
  ],
};

describe("the 70/30 share", () => {
  it("counts credit units, NUC's general studies as national, and electives at the units chosen", () => {
    const share = nationalShare(
      [
        row("CSC 101", 3, 100),
        row("GST 111", 2, 100, { generalEducation: true }),
        row("BU-GST 105", 2, 100, { generalEducation: true }),
        row("CSC 201", 3, 200),
        row("BU-CSC 210", 3, 200),
        row("BU-CSC 211", 3, 200, { status: "ELECTIVE", electiveGroupId: "g1" }),
        row("BU-CSC 212", 3, 200, { status: "ELECTIVE", electiveGroupId: "g1" }),
      ],
      [{ id: "g1", chooseUnits: 3 }],
      national,
    );
    expect(share).toMatchObject({ known: true, national: 8, babcock: 8, total: 16 });
    expect(share.share).toBe(0.5);
    // 70% of 16 is 11.2, so 12 national units: 4 more than its 8.
    expect(share.unitsShort).toBe(4);
    expect(share.levels).toEqual([
      { level: 100, national: 5, babcock: 2, total: 7 },
      { level: 200, national: 3, babcock: 6, total: 9 },
    ]);
    // Without SIWES the national SIWES courses are simply missing.
    expect(share.missing.map((course) => course.code)).toEqual(["CSC 299", "CSC 399"]);
  });

  it("lets Babcock's 6-credit SIWES stand in for the national SIWES courses, and counts it as national", () => {
    const share = nationalShare(
      [row("CSC 101", 3, 100), row("CSC201", 3, 200), row("BU-CSC 399", 6, 300, { title: "Students Industrial Work Experience Scheme (SIWES)", semester: 2 })],
      [],
      national,
    );
    expect(share.missing).toEqual([]);
    expect(share.coveredBySiwes.map((course) => course.code)).toEqual(["CSC 299", "CSC 399"]);
    expect(share).toMatchObject({ national: 12, total: 12, share: 1, unitsShort: 0 });
  });

  it("goes by the course code: BU- is Babcock's 30%, every other code NUC's (DAP, December 15, 2026)", () => {
    expect(["BU-COS 101", "bu-gst 124", " BU COS 101 "].map(isBabcockCode)).toEqual([true, true, true]);
    // BUA is Business Administration's national code.
    expect(["BUA 101", "BUD 222", "CHM 101", "", null].map(isBabcockCode)).toEqual([false, false, false, false, false]);
    // Measured with no national list, or with one that doesn't hold CHM 101.
    const courses = [row("CHM 101", 7, 100), row("BU-CHM 102", 3, 100)];
    for (const list of [{ known: false, courses: [] }, national]) {
      expect(nationalShare(courses, [], list)).toMatchObject({ national: 7, babcock: 3, total: 10, share: 0.7, unitsShort: 0 });
    }
    expect(nationalShare(courses, [], { known: false, courses: [] })).toMatchObject({ known: false, missing: [] });
    // A BU- course counts as national only once DAP confirms the national course it teaches.
    const linked = row("BU-CHM 102", 3, 100, { nationalCode: "CHM 102" });
    expect(nationalShare([linked], [], national).national).toBe(0);
    expect(nationalShare([{ ...linked, nationalLinkConfirmed: true }], [], national).national).toBe(3);
  });

  it("counts the General Education block as covering the national GST courses it teaches under other codes (DAP, December 15, 2026)", () => {
    const gst = (code: string) => ({ code, title: code, units: 2, level: 100, core: true });
    const list: NationalList = { known: true, courses: [gst("GST 113"), gst("GST 121"), gst("GST 211"), gst("GST 222"), gst("CHM 101")] };
    const block = [row("GST 112", 2, 100), row("BU-GST 105", 2, 100), row("GST 212", 2, 200), row("GST 312", 2, 300)].map((item) => ({ ...item, generalEducation: true }));
    const share = nationalShare(block, [], list);
    expect(share.coveredByGeneralEducation.map((course) => course.code)).toEqual(["GST 113", "GST 121", "GST 211", "GST 222"]);
    // Any other national core course is still missing.
    expect(share.missing.map((course) => course.code)).toEqual(["CHM 101"]);
    // Without the block's own course, the national one is missing again.
    expect(nationalShare(block.slice(1), [], list).missing.map((course) => course.code)).toEqual(["GST 113", "CHM 101"]);
  });

  it("asks only the department's own BU- courses for their innovation", () => {
    const codes = babcockCourses([
      row("CHM 101", 3, 100),
      row("BU-CHM 102", 3, 100),
      row("BU-GST 105", 2, 100, { generalEducation: true }),
      row("BU-CHM 399", 6, 300, { title: "SIWES", semester: 2 }),
      row("BU-CHM 203", 3, 200, { nationalCode: "CHM 203" }),
      row("BU-PHY 204", 3, 200, { owned: false }),
    ]).map((course) => course.code);
    expect(codes).toEqual(["BU-CHM 102"]);
  });

  it("never rounds a share just under 70% up to 70%", () => {
    expect([0.696, 0.7, 0.704, 0.5].map(percent)).toEqual(["69%", "70%", "70%", "50%"]);
    expect([0.696, 0.7, 0.304].map(babcockPercent)).toEqual(["31%", "30%", "70%"]);
  });

  it("checks each specialisation on its own path, so one can be short when the whole programme isn't", () => {
    const courses = [
      { ...row("CHM 101", 6, 100), specialisationId: null },
      { ...row("CHM 301", 6, 300), specialisationId: "a" },
      { ...row("BU-CHM 301", 4, 300), specialisationId: "b" },
    ];
    expect(pathsUnderShare(courses, [], [])).toEqual([]);
    expect(pathsUnderShare(courses, [{ id: "a", name: "Analytical" }, { id: "b", name: "Industrial" }], [])).toEqual([
      { name: "Industrial", share: 0.6, national: 6, total: 10, unitsShort: 1 },
    ]);
  });
});

describe("the SIWES semester", () => {
  const siwes = (extra: Partial<ShareCourse> = {}) =>
    row("ABC 399", 6, 300, { title: "Industrial Training", semester: 2, ...extra });

  it("is 300 level second semester for four years and 400 level for five", () => {
    expect(siwesSemesterFor(4)).toEqual({ level: 300, semester: 2 });
    expect(siwesSemesterFor(5)).toEqual({ level: 400, semester: 2 });
    expect(siwesSemesterFor(6)).toBeNull();
  });

  it("asks for one 6-credit course, alone in its semester; General Education rows aren't the Head's to move", () => {
    expect(siwesProblems([siwes(), row("GST 312", 2, 300, { semester: 2, generalEducation: true })], 4)).toEqual([]);
    expect(
      siwesProblems([siwes({ units: 3 }), row("ABC 398", 3, 300, { title: "SIWES II", semester: 2 }), row("ABC 302", 3, 300, { semester: 2 })], 4),
    ).toEqual([
      { kind: "SEVERAL", codes: ["ABC 399", "ABC 398"] },
      { kind: "UNITS", code: "ABC 399", units: 3 },
      { kind: "UNITS", code: "ABC 398", units: 3 },
      { kind: "SHARED", codes: ["ABC 302"] },
    ]);
    expect(siwesProblems([siwes({ level: 200 })], 4)).toEqual([{ kind: "PLACE", code: "ABC 399", level: 200, semester: 2 }]);
    expect(siwesProblems([siwes()], 6)).toEqual([{ kind: "LENGTH_UNSET" }]);
    // Teaching practice and clinical postings follow their professional bodies, not the SIWES rule.
    expect(siwesProblems([row("EDU 499", 6, 400, { title: "Teaching Practice", semester: 2 })], 4)).toEqual([]);
  });

  it("follows the Head's answer when drafting starts (December 2, 2026)", () => {
    // Not answered: said first, with the rest read from the courses.
    expect(siwesProblems([siwes({ units: 3 })], 4, null)).toEqual([{ kind: "UNANSWERED" }, { kind: "UNITS", code: "ABC 399", units: 3 }]);
    expect(siwesProblems([], 4, null)).toEqual([{ kind: "UNANSWERED" }]);
    // Yes: the SIWES course must be there, alone.
    expect(siwesProblems([row("ABC 302", 3, 300, { semester: 2 })], 4, true)).toEqual([
      { kind: "MISSING", level: 300, semester: 2 },
      { kind: "SHARED", codes: ["ABC 302"] },
    ]);
    expect(siwesProblems([siwes()], 5, true)).toEqual([{ kind: "PLACE", code: "ABC 399", level: 300, semester: 2 }]);
    // No: a SIWES course left in the draft is flagged; other courses may use the semester.
    expect(siwesProblems([siwes(), row("ABC 302", 3, 300, { semester: 2 })], 4, false)).toEqual([{ kind: "DECLINED", codes: ["ABC 399"] }]);
    expect(siwesProblems([row("ABC 302", 3, 300, { semester: 2 })], 4, false)).toEqual([]);
  });

  it("refuses another course in the SIWES semester once the Head says yes", () => {
    const at300 = { code: "ABC 302", title: "Field Methods", level: 300, semester: 2 };
    expect(siwesRowRefusal(at300, true, 4)).toMatch(/^SIWES has 300 level, second semester to itself/);
    expect(siwesRowRefusal({ ...at300, semester: 1 }, true, 4)).toBeNull();
    expect(siwesRowRefusal({ ...at300, title: "SIWES" }, true, 4)).toBeNull();
    expect(siwesRowRefusal({ ...at300, code: "GST 312" }, true, 4)).toBeNull();
    expect(siwesRowRefusal(at300, false, 4)).toBeNull();
    expect(siwesRowRefusal(at300, null, 4)).toBeNull();
    expect(siwesRowRefusal(at300, true, 5)).toBeNull();
    expect(siwesRowRefusal({ ...at300, level: 400 }, true, 5)).not.toBeNull();
  });

  it("moves the General Education block out of the SIWES semester and drops its Citizenship Orientation", () => {
    const block = generalEducationBlockFor([100, 200, 300, 400], 300);
    const at = (code: string) => block.find((course) => course.code === code);
    expect(at("GST 312")).toMatchObject({ level: 300, semester: 1 });
    expect(at("ENT 312")).toMatchObject({ level: 300, semester: 1 });
    expect(at("BU-GST 312")).toMatchObject({ level: 300, semester: 1 });
    expect(at("BU-GST 032")).toBeUndefined();
    expect(at("BU-GST 031")).toMatchObject({ level: 300, semester: 1 });
    expect(block.some((course) => course.level === 300 && course.semester === 2)).toBe(false);
    // Without SIWES the block is unchanged.
    expect(generalEducationBlockFor([100, 200, 300, 400]).find((course) => course.code === "GST 312")).toMatchObject({ semester: 2 });
  });
});

describe("Citizenship Orientation", () => {
  it("is recognised with or without the code drafts add to keep titles unique", () => {
    expect(isCitizenshipOrientation("Citizenship Orientation")).toBe(true);
    expect(isCitizenshipOrientation("Citizenship Orientation (BU-GST 032)")).toBe(true);
    expect(isCitizenshipOrientation(" citizenship orientation (BU-GST 042) ")).toBe(true);
    expect(isCitizenshipOrientation("Citizenship Orientation and Ethics")).toBe(false);
    expect(isCitizenshipOrientation("Communication in English")).toBe(false);
  });
});

// DAP, December 7, 2026: GET 290 SIWES I and GET 390 SIWES II are ordinary
// courses in the engineering programmes, not the 6-credit SIWES placement.
describe("GET 290 and GET 390 are ordinary courses", () => {
  const get290 = row("GET 290", 3, 200, { title: "SIWES I: Students Industrial Work Experience", semester: 2 });
  const get390 = row("GET 390", 4, 300, { title: "SIWES II", semester: 2 });
  const placement = row("BU-GET 499", 6, 400, { title: "Students Industrial Work Experience Scheme", semester: 2 });

  it("are not SIWES courses, whatever their titles say", () => {
    expect(isSiwesCourse(get290)).toBe(false);
    expect(isSiwesCourse({ code: "GET390", title: "SIWES II" })).toBe(false);
    expect(isSiwesCourse(placement)).toBe(true);
    expect(isSiwesCourse({ code: "CSC 399", title: "SIWES II" })).toBe(true);
  });

  it("raise no SIWES problem beside the programme's own SIWES placement", () => {
    expect(siwesProblems([get290, get390, placement], 5, true)).toEqual([]);
  });

  it("are refused in the SIWES semester like any other course", () => {
    const inSiwesSemester = { code: "GET 390", title: "SIWES II", level: 400, semester: 2 };
    expect(siwesRowRefusal(inSiwesSemester, true, 5)).toMatch(/SIWES has 400 level, second semester to itself/);
    expect(siwesRowRefusal({ ...inSiwesSemester, code: "BU-GET 499" }, true, 5)).toBeNull();
  });
});
