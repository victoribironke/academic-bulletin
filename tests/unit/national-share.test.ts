import { describe, expect, it } from "vitest";
import { isSiwesCourse, nationalShare, siwesProblems, siwesSemesterFor, type NationalList, type ShareCourse } from "@/lib/checks/national-share";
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
        row("BUC 210", 3, 200),
        row("BUC 211", 3, 200, { status: "ELECTIVE", electiveGroupId: "g1" }),
        row("BUC 212", 3, 200, { status: "ELECTIVE", electiveGroupId: "g1" }),
      ],
      [{ id: "g1", chooseUnits: 3 }],
      national,
    );
    expect(share).toMatchObject({ known: true, national: 8, babcock: 8, total: 16 });
    expect(share.share).toBe(0.5);
    expect(share.levels).toEqual([
      { level: 100, national: 5, babcock: 2, total: 7 },
      { level: 200, national: 3, babcock: 6, total: 9 },
    ]);
    // Without SIWES the national SIWES courses are simply missing.
    expect(share.missing.map((course) => course.code)).toEqual(["CSC 299", "CSC 399"]);
  });

  it("lets Babcock's 6-credit SIWES stand in for the national SIWES courses, and counts it as national", () => {
    const share = nationalShare(
      [row("CSC 101", 3, 100), row("CSC201", 3, 200), row("BUC 399", 6, 300, { title: "Students Industrial Work Experience Scheme (SIWES)", semester: 2 })],
      [],
      national,
    );
    expect(share.missing).toEqual([]);
    expect(share.coveredBySiwes.map((course) => course.code)).toEqual(["CSC 299", "CSC 399"]);
    expect(share).toMatchObject({ national: 12, total: 12, share: 1 });
  });

  it("shows no share until DAP has named the national list", () => {
    expect(nationalShare([row("XYZ 101", 3, 100)], [], { known: false, courses: [] })).toMatchObject({ known: false, missing: [] });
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
