import { describe, expect, it } from "vitest";
import { courseRefusalLine, courseRowPrint } from "@/lib/courses/course-row-save";

// UAT simulation, December 4, 2026: a Course Structure save sent every row
// (over 300 requests in a few saves), and a refused row showed only
// "Failed to create BU-CSC 398", without the server's reason.
describe("Course Structure save", () => {
  const loaded = {
    id: "c1",
    code: "CSC 308",
    title: "Operating Systems",
    units: 3,
    status: "CORE",
    semester: 2,
    level: 300,
    prerequisites: null,
    masterCourseId: "m1",
    lectureHours: null,
    practicalHours: null,
    electiveGroupId: null,
    specialisationId: null,
    description: { courseContent: "not part of the row" },
  };

  it("sees a row sent back unchanged as unchanged", () => {
    const aboutToSend = { ...loaded, units: "3", prerequisites: "", submissionId: "s1", isNew: false, description: undefined };
    expect(courseRowPrint(aboutToSend)).toBe(courseRowPrint(loaded));
  });

  it("sees a change to any saved field", () => {
    for (const change of [{ semester: 1 }, { level: 200 }, { units: 2 }, { title: "Operating Systems II" }, { electiveGroupId: "g1" }, { specialisationId: "sp1" }, { lectureHours: 2 }]) {
      expect(courseRowPrint({ ...loaded, ...change })).not.toBe(courseRowPrint(loaded));
    }
  });

  it("gives the server's reason for a refused row", async () => {
    const refusal = new Response(JSON.stringify({ error: "SIWES has 300 level, second semester to itself.", code: "SIWES_SEMESTER" }), { status: 409 });
    expect(await courseRefusalLine(refusal, "BU-CSC 398", true)).toBe("BU-CSC 398: SIWES has 300 level, second semester to itself.");
  });

  it("still says which row when the server gives no reason", async () => {
    expect(await courseRefusalLine(new Response("oops", { status: 500 }), "CSC 308", false)).toBe("CSC 308 wasn't saved.");
    expect(await courseRefusalLine(new Response("{}", { status: 500 }), "", true)).toBe("A new course wasn't added.");
  });
});
