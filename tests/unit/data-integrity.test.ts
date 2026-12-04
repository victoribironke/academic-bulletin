import { describe, expect, it } from "vitest";
import { copiedRequirements, requirementKey } from "@/lib/checks/copied-text";
import { runRules, type DraftCourse, type DraftData } from "@/lib/checks/rules";
import { courseRowTitle, graduationNumbersLines, programmePathTotals, semesterTotal } from "@/lib/bulletin/course-layout";
import { cleanSpecialisationName, specialisationPaths } from "@/lib/courses/specialisations";
import { leaderName, leaderRoleLabel, leaderTitleFrom, resolveLeaders } from "@/lib/leaders";
import { staffDuplicateKeys, staffDuplicateProbes, validateStaffEntryRows } from "@/lib/validation/staff-entry";
import type { BulletinCourse } from "@/lib/bulletin/generation";

// DAP, December 3, 2026: data integrity across the draft.

describe("Heads and Deans", () => {
  it("reads titles off the list only, and prints acting appointments", () => {
    expect(leaderTitleFrom("prof")).toBe("Prof.");
    expect(leaderTitleFrom("DR.")).toBe("Dr.");
    expect(leaderTitleFrom("Miss")).toBe("Miss");
    expect(leaderTitleFrom("Engr")).toBe("Engr.");
    expect(leaderTitleFrom("Pastor")).toBeNull();
    const leaders = resolveLeaders({ deanTitle: "Prof.", deanName: "Ada Dean", deanCapacity: "ACTING" }, { hodTitle: "Mrs.", hodName: "Bo Head" });
    expect(leaderRoleLabel("dean", leaders.dean)).toBe("Acting Dean");
    expect(leaderRoleLabel("hod", leaders.hod)).toBe("Head of Department");
    expect(leaderName(leaders.hod)).toBe("Mrs. Bo Head");
  });

  it("takes the photo from the record only, never a draft's old copy", () => {
    expect(resolveLeaders({ deanImageUrl: null }, { hodImageUrl: "/api/files/h.jpg" })).toMatchObject({
      dean: { imageUrl: null },
      hod: { imageUrl: "/api/files/h.jpg" },
    });
  });
});

describe("Staff Directory: one entry per person", () => {
  it("treats the same email, or the same full name, as the same person", () => {
    expect(staffDuplicateKeys({ email: " A@B.edu ", surname: "Ade", firstName: "Bola" })).toEqual(["email:a@b.edu", "name:ade|bola|", "no-middle:ade|bola"]);
    expect(staffDuplicateKeys({ surname: "Ade ", firstName: "  bola", middleName: null })).toEqual(["name:ade|bola|", "no-middle:ade|bola"]);
  });

  // UAT simulation, December 4, 2026: "Otuza, Evans" was accepted beside "Otuza, Evans Chima".
  it("matches a name without the middle name to the entry with one, but not two different middle names", () => {
    const same = (a: Parameters<typeof staffDuplicateKeys>[0], b: Parameters<typeof staffDuplicateKeys>[0]) =>
      staffDuplicateProbes(a).some((key) => staffDuplicateKeys(b).includes(key));
    const full = { surname: "Otuza", firstName: "Evans", middleName: "Chima" };
    expect(same({ surname: "otuza", firstName: "Evans" }, full)).toBe(true);
    expect(same(full, { surname: "Otuza", firstName: "Evans" })).toBe(true);
    expect(same({ surname: "Otuza", firstName: "Evans", middleName: "John" }, full)).toBe(false);
    expect(same({ surname: "Otuza", firstName: "Evans", middleName: "chima" }, full)).toBe(true);
    expect(same({ surname: "Otuza", firstName: "Ebere" }, full)).toBe(false);
  });

  it("holds a bulk row without the middle name beside an earlier row with it", () => {
    const base = { title: "DR", gender: "MALE", highestQualification: "PHD", academicRank: "LECTURER_I", type: "ACADEMIC" };
    const errors = validateStaffEntryRows([
      { ...base, surname: "Otuza", firstName: "Evans", middleName: "Chima" },
      { ...base, surname: "Otuza", firstName: "Evans", middleName: "John" },
      { ...base, surname: "Otuza", firstName: "Evans" },
    ]);
    expect(errors.map((error) => error.rowIndex)).toEqual([2]);
  });

  it("holds a table row that repeats an earlier one", () => {
    const base = { title: "DR", gender: "MALE", highestQualification: "PHD", academicRank: "LECTURER_I", type: "ACADEMIC" };
    const errors = validateStaffEntryRows([
      { ...base, surname: "Ade", firstName: "Bola", email: "ade@babcock.edu.ng" },
      { ...base, surname: "Okon", firstName: "Uche", email: "" },
      { ...base, surname: "ADE", firstName: "bola", email: "" },
      { ...base, surname: "Eze", firstName: "Ngozi", email: "ade@babcock.edu.ng" },
    ]);
    expect(errors.map((error) => error.message)).toEqual([
      "Row 3: ADE bola is already in row 1; keep one entry per person.",
      "Row 4: Eze Ngozi is already in row 1; keep one entry per person.",
    ]);
  });
});

describe("Requirements copied from another department", () => {
  const long = "Five credit passes at SSCE including English Language, Mathematics, Physics, Chemistry and Biology at not more than two sittings.";
  it("compares the words, not the formatting, and skips short stock lines", () => {
    expect(requirementKey(`<p>${long.toUpperCase()}</p>`)).toBe(requirementKey(long));
    expect(requirementKey("As approved by Senate.")).toBe("");
  });

  it("names the programmes in other departments with the same text", () => {
    const found = copiedRequirements({ utmeRequirements: long, graduationRequirements: "Own words for graduation here." }, [
      { programme: "Electrical Engineering", department: "Department of Electrical Engineering", content: { utmeRequirements: `<p>${long}</p>` } },
      { programme: "Biology", department: "Department of Basic Sciences", content: { utmeRequirements: "Something else entirely different from the text above, long enough to count." } },
    ]);
    expect(found).toEqual([
      { field: "utmeRequirements", label: "UTME requirements", section: "admission", programmes: ["Electrical Engineering (Department of Electrical Engineering)"] },
    ]);
  });
});

function course(code: string, level: number, semester: 1 | 2, units: number, specialisationId: string | null = null): DraftCourse {
  return {
    code,
    title: `Course ${code}`,
    units,
    level,
    semester,
    status: "CORE",
    inRegistry: true,
    generalEducation: false,
    owned: true,
    description: { learningOutcomes: ["Explain the subject"], courseContent: "Content of the course in words.", titleFit: null },
    specialisationId,
  };
}

describe("Specialisations inside a programme", () => {
  const specialisations = [
    { id: "chem", name: "Chemical Pathology" },
    { id: "haem", name: "Haematology" },
  ];
  // 18 common units a semester at 100 to 300 level; at 400 level, 18 of each specialisation's own.
  const common: DraftCourse[] = [];
  for (const level of [100, 200, 300]) for (const semester of [1, 2] as const) for (let i = 0; i < 6; i += 1) common.push(course(`MLS ${level / 100}${semester}${i}`, level, semester, 3));
  const own = (id: string, prefix: string) => {
    const rows: DraftCourse[] = [];
    for (const semester of [1, 2] as const) for (let i = 0; i < 6; i += 1) rows.push(course(`${prefix} 4${semester}${i}`, 400, semester, 3, id));
    return rows;
  };
  const courses = [...common, ...own("chem", "CHP"), ...own("haem", "HAE")];

  it("gives each specialisation the common courses and its own", () => {
    const paths = specialisationPaths(courses, specialisations);
    expect(paths.map((path) => [path.name, path.courses.length])).toEqual([
      ["Chemical Pathology", 48],
      ["Haematology", 48],
    ]);
    expect(specialisationPaths(courses, [])).toEqual([{ id: null, name: null, courses }]);
    expect(cleanSpecialisationName("  Chemical   pathology ")).toBe("Chemical pathology");
    expect(cleanSpecialisationName("")).toBeNull();
  });

  it("checks the stated total and semester loads per specialisation, so no course counts twice", () => {
    const data = (over: Partial<DraftData>): DraftData => ({
      submissionId: "d1",
      phase: 1,
      programme: { code: "SBMS-MLS-MLS", name: "Medical Laboratory Science", duration: 4, isNew: false },
      content: { totalUnits: 144 },
      courses,
      staff: [],
      openComments: [],
      courseListConfirmed: true,
      graceBlocked: [],
      specialisations,
      ...over,
    });
    const found = runRules(data({}));
    // 144 = 108 common + 36 of one specialisation; all together would be 180.
    expect(found.filter((finding) => finding.rule === "V1")).toEqual([]);
    // Every semester carries 18, inside 16 to 24, for each specialisation.
    expect(found.filter((finding) => finding.rule === "V3")).toEqual([]);

    const withoutSpecialisations = runRules(data({ specialisations: [] }));
    expect(withoutSpecialisations.find((finding) => finding.rule === "V1")?.message).toContain("180");

    const uneven = runRules(data({ courses: [...courses, course("HAE 419", 400, 1, 3, "haem")] }));
    const v1 = uneven.filter((finding) => finding.rule === "V1");
    expect(v1).toHaveLength(1);
    expect(v1[0].message).toBe("For the Haematology specialisation, the Course Structure adds up to 147 units, but the programme's total says 144.");
  });

  it("prints each specialisation's course labels, semester totals and graduation numbers", () => {
    const bulletinCourses: BulletinCourse[] = courses.map((item) => ({
      code: item.code,
      title: item.title,
      units: item.units,
      status: item.status,
      semester: item.semester,
      level: item.level,
      specialisationId: item.specialisationId,
    }));
    const programme = { courses: bulletinCourses, electiveGroups: [], specialisations };
    expect(courseRowTitle(bulletinCourses.find((item) => item.code === "HAE 410")!, programme)).toBe("Course HAE 410 (Haematology)");
    expect(courseRowTitle(bulletinCourses[0], programme)).toBe("Course MLS 110");
    const level400 = bulletinCourses.filter((item) => item.level === 400 && item.semester === 1);
    expect(semesterTotal(level400, programme)).toEqual({ label: "Total (common courses)", units: 0 });
    expect(semesterTotal(bulletinCourses.filter((item) => item.level === 100 && item.semester === 1), programme)).toEqual({ label: "Total", units: 18 });
    expect(programmePathTotals(programme)).toEqual([
      { name: "Chemical Pathology", total: 144 },
      { name: "Haematology", total: 144 },
    ]);
    const lines = graduationNumbersLines(programme);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Chemical Pathology specialisation \(the common courses and its own\): /);
  });
});
