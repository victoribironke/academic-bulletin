import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { unzipSync, strFromU8 } from "fflate";
import { planPressPhases, shareWorkingDays } from "@/lib/edition/plan";
import { applyTextChange, applyTextChanges, compareTexts, type EditionText } from "@/lib/edition/text";
import { courseIndex, schoolVolume, volumeCreditRows, volumeProgrammes, volumeSchools } from "@/lib/bulletin/volume";
import { generateBulletinDocx } from "@/lib/bulletin/export-docx";
import { generateBulletinPdf } from "@/lib/bulletin/export-pdf";
import type { BulletinData, BulletinProgramme } from "@/lib/bulletin/generation";
import { buildPressPackage, imagesIn } from "@/lib/edition/package";
import { editionYears } from "@/lib/edition/edition";
import type { WorkingCalendar } from "@/lib/calendar/dates";

// Release R5 (Publication): the parts that need no database.

const weekdays: WorkingCalendar = { workingWeek: ["MON", "TUE", "WED", "THU", "FRI"], holidays: [], breaks: [] };

describe("C7: Babcock Press's dates from the Senate vote", () => {
  it("shares the working days 1 to 1.5 to 1.5, at least 2 each", () => {
    expect(shareWorkingDays(13)).toEqual([3, 5, 5]);
    expect(shareWorkingDays(8)).toEqual([2, 3, 3]);
    expect(shareWorkingDays(6)).toEqual([2, 2, 2]);
    expect(shareWorkingDays(7)).toEqual([2, 3, 2]);
  });

  it("gives the target schedule for a vote on Friday, June 11, 2027", () => {
    const plan = planPressPhases("2027-06-11", "2027-06-30", weekdays);
    expect(plan.startsOn).toBe("2027-06-14");
    expect(plan.workingDays).toBe(13);
    expect(plan.phases).toEqual([
      { phase: 7, opensAt: "2027-06-14", dueAt: "2027-06-16", workingDays: 3 },
      { phase: 8, opensAt: "2027-06-17", dueAt: "2027-06-23", workingDays: 5 },
      { phase: 9, opensAt: "2027-06-24", dueAt: "2027-06-30", workingDays: 5 },
    ]);
    expect(plan.short).toBe(false);
  });

  it("gives the latest schedule for a vote on Friday, June 18, 2027", () => {
    const plan = planPressPhases("2027-06-18", "2027-06-30", weekdays);
    expect(plan.workingDays).toBe(8);
    expect(plan.phases).toEqual([
      { phase: 7, opensAt: "2027-06-21", dueAt: "2027-06-22", workingDays: 2 },
      { phase: 8, opensAt: "2027-06-23", dueAt: "2027-06-25", workingDays: 3 },
      { phase: 9, opensAt: "2027-06-28", dueAt: "2027-06-30", workingDays: 3 },
    ]);
  });

  it("skips holidays, and alerts when fewer than 6 working days remain", () => {
    const withHoliday = planPressPhases("2027-06-11", "2027-06-30", { ...weekdays, holidays: ["2027-06-14"] });
    expect(withHoliday.startsOn).toBe("2027-06-15");
    expect(withHoliday.workingDays).toBe(12);
    const late = planPressPhases("2027-06-24", "2027-06-30", weekdays);
    expect(late.workingDays).toBe(4);
    expect(late.short).toBe(true);
    expect(late.shortBy).toBe(2);
    expect(late.phases.at(-1)?.dueAt).toBe("2027-06-30");
    const afterTheDate = planPressPhases("2027-07-02", "2027-06-30", weekdays);
    expect(afterTheDate.workingDays).toBe(0);
    expect(afterTheDate.phases.every((item) => item.dueAt === "2027-06-30")).toBe(true);
  });
});

const programme = (overrides: Partial<BulletinProgramme> & Pick<BulletinProgramme, "id" | "code" | "name" | "school" | "schoolCode" | "department" | "departmentCode">): BulletinProgramme => ({
  submissionStatus: "APPROVED",
  staff: [],
  courses: [
    { code: "GST 111", title: "Communication in English", units: 2, status: "CORE", semester: 1, level: 100, generalEducation: true },
    { code: `${overrides.departmentCode} 101`, title: "Introduction", units: 3, status: "CORE", semester: 1, level: 100, description: { courseContent: "Basic ideas." } },
  ],
  content: { mission: "To teach well.", vision: "To lead.", philosophy: "Learning by doing.", utmeRequirements: "Five credits." },
  ...overrides,
});

const whole: BulletinData = {
  level: "institution",
  title: "Babcock University Academic Bulletin 2027–2031",
  generatedAt: new Date("2027-05-21T00:00:00.000Z"),
  programmes: [
    programme({ id: "p2", code: "SBMS-NUR-BNSC", name: "Nursing Science", school: "School of Nursing", schoolCode: "SN", department: "Nursing", departmentCode: "NUR" }),
    programme({ id: "p1", code: "SCE-CSC-BSC", name: "Computer Science", school: "School of Computing", schoolCode: "SC", department: "Computer Science", departmentCode: "CSC" }),
    programme({ id: "p3", code: "SCE-SEN-BSC", name: "Software Engineering", school: "School of Computing", schoolCode: "SC", department: "Software Engineering", departmentCode: "SEN" }),
  ],
  summary: { totalProgrammes: 3, totalCourses: 6, totalStaff: 0 },
};

describe("N7: text changes only through numbered changes", () => {
  const text = whole as unknown as EditionText;

  it("replaces the named text once, in the named programme", () => {
    const result = applyTextChange(text, { kind: "AMENDMENT", number: 1, programme: "SCE-CSC-BSC", before: "To teach well.", after: "To teach and serve." });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const changed = result.text.programmes.find((item) => item.id === "p1") as unknown as BulletinProgramme;
    expect(changed.content?.mission).toBe("To teach and serve.");
    // Only that programme changed, and the original is untouched.
    expect((result.text.programmes.find((item) => item.id === "p3") as unknown as BulletinProgramme).content?.mission).toBe("To teach well.");
    expect(whole.programmes[1].content?.mission).toBe("To teach well.");
  });

  it("refuses text that isn't there, or is there more than once", () => {
    expect(applyTextChange(text, { kind: "CORRECTION", number: 2, programme: "SCE-CSC-BSC", before: "Not in it", after: "x" })).toMatchObject({ ok: false });
    expect(applyTextChange(text, { kind: "CORRECTION", number: 2, programme: "SCE-CSC-BSC", before: "e", after: "x" })).toMatchObject({
      ok: false,
      message: expect.stringContaining("appears"),
    });
    expect(applyTextChange(text, { kind: "CORRECTION", number: 2, programme: "NOPE", before: "To", after: "x" })).toMatchObject({ ok: false });
    // A change with no text to replace changes nothing.
    expect(applyTextChange(text, { kind: "AMENDMENT", number: 3, programme: null, before: null, after: null })).toEqual({ ok: true, text });
  });

  it("shows every difference from the approved master with its authority", () => {
    const changes = [
      { kind: "AMENDMENT", number: 1, programme: "SCE-CSC-BSC", before: "To teach well.", after: "To teach and serve." },
      { kind: "CORRECTION", number: 1, programme: "SN", before: null, after: null },
      { kind: "CORRECTION", number: 2, programme: "SBMS-NUR-BNSC", before: "Basic ideas.", after: "Basic ideas of nursing." },
    ];
    const applied = applyTextChanges(text, changes);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const differences = compareTexts(text, applied.text, changes);
    expect(differences.map((item) => [item.programme, item.where, item.authorisedBy])).toEqual([
      ["SBMS-NUR-BNSC", "NUR 101 course content", ["Correction 2"]],
      ["SCE-CSC-BSC", "Mission", ["Senate amendment 1"]],
    ]);
    // A change nobody authorised is listed with none.
    const tampered = structuredClone(applied.text) as unknown as BulletinData;
    tampered.programmes[2].content!.vision = "To lead the world.";
    const flagged = compareTexts(text, tampered as unknown as EditionText, changes).filter((item) => item.authorisedBy.length === 0);
    expect(flagged).toEqual([expect.objectContaining({ programme: "SCE-SEN-BSC", where: "Vision", before: "To lead.", after: "To lead the world." })]);
  });
});

describe("N5: the whole bulletin and each school's volume", () => {
  it("orders schools, departments and programmes, and indexes the courses", () => {
    const schools = volumeSchools(whole.programmes);
    expect(schools.map((school) => school.school)).toEqual(["School of Computing", "School of Nursing"]);
    expect(volumeProgrammes(schools).map((item) => item.name)).toEqual(["Computer Science", "Software Engineering", "Nursing Science"]);
    const index = courseIndex(whole.programmes);
    expect(index.map((entry) => entry.code)).toEqual(["CSC 101", "GST 111", "NUR 101", "SEN 101"]);
    expect(index.find((entry) => entry.code === "GST 111")?.programmes.map((item) => item.code)).toHaveLength(3);
    expect(volumeCreditRows([whole.programmes[1]])).toEqual([["Computer Science", "2", "3", "0", "5"]]);
  });

  it("makes a school's volume of that school's programmes only", () => {
    const one = schoolVolume(whole, "sc", { scope: "WHOLE", title: "Babcock University Academic Bulletin", years: "2027–2031" });
    expect(one?.programmes.map((item) => item.code)).toEqual(["SCE-CSC-BSC", "SCE-SEN-BSC"]);
    expect(one?.volume).toMatchObject({ scope: "SCHOOL", school: "School of Computing" });
    expect(schoolVolume(whole, "NONE", { scope: "WHOLE", title: "x" })).toBeNull();
    expect(editionYears("2027-2031 Bulletin Development Cycle")).toBe("2027–2031");
  });

  it("prints the volume in Word with contents, running headers per school and a course index", async () => {
    const output = await generateBulletinDocx({ ...whole, volume: { scope: "WHOLE", title: "Babcock University Academic Bulletin", years: "2027–2031", edition: "Senate pack" } });
    const zip = await JSZip.loadAsync(output);
    const xml = await zip.file("word/document.xml")!.async("string");
    // Word's contents field lists the school, department and programme headings.
    expect(xml).toContain("TOC \\h \\t &quot;VolumeSchool,1,VolumeDepartment,2,VolumeProgramme,3&quot;");
    expect(xml).toContain("Course Index");
    expect(xml).toContain("Credit Summary: School of Computing");
    expect(xml.indexOf("School of Computing")).toBeLessThan(xml.indexOf("School of Nursing"));
    const headers = await Promise.all(
      Object.keys(zip.files)
        .filter((name) => /^word\/header\d+\.xml$/.test(name))
        .map((name) => zip.file(name)!.async("string")),
    );
    expect(headers.some((header) => header.includes("School of Nursing"))).toBe(true);
    expect(await zip.file("word/settings.xml")!.async("string")).toContain("updateFields");
  });

  it("prints the volume as a PDF", async () => {
    const output = await generateBulletinPdf({ ...whole, volume: { scope: "WHOLE", title: "Babcock University Academic Bulletin", years: "2027–2031" } });
    expect(output.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // Cover, contents, the university page (if any), 2 school and 3 department dividers, 3 programmes, summaries, index.
    const pages = output.toString("latin1").match(/\/Type \/Page\b/g)?.length ?? 0;
    expect(pages).toBeGreaterThan(12);
  });

  it("packs the text, the Word file, the styles and the photos list for Babcock Press", async () => {
    const zip = unzipSync(await buildPressPackage({ bulletin: { ...whole, volume: { scope: "WHOLE", title: "Babcock University Academic Bulletin" } }, label: "Approved master", hash: "abc", changes: [{ kind: "AMENDMENT", number: 1 }], generatedBy: "Test" }));
    expect(Object.keys(zip).sort()).toEqual(["README.txt", "bulletin.docx", "bulletin.json", "changes.json", "images/manifest.json", "styles.json"]);
    expect(JSON.parse(strFromU8(zip["bulletin.json"])).programmes).toHaveLength(3);
    expect(strFromU8(zip["README.txt"])).toContain("Aptos");
    expect(imagesIn({ programmes: [{ staff: [{ imageUrl: "/api/files/a.jpg" }], leaders: { dean: { imageUrl: "/api/files/b.jpg" } } }] }).size).toBe(2);
  });
});
