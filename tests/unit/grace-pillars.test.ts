import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GRACE_COURSE_TEXT_NEEDS } from "@/lib/grace-config";

// DAP, December 29, 2026: Heads and lecturers see the five pillars by name before the first check.
describe("the GRACE pillars, named before the first check", () => {
  it("names the five pillars GRACE scores, and the word count", () => {
    const prompt = readFileSync("lib/grace.ts", "utf8");
    for (const letter of ["G", "R", "A", "C", "E"]) {
      const name = prompt.match(new RegExp(`^- ${letter} \\(([^)]+)\\):`, "m"))?.[1];
      expect(name).toBeTruthy();
      expect(GRACE_COURSE_TEXT_NEEDS).toContain(name);
    }
    expect(GRACE_COURSE_TEXT_NEEDS).toContain("150 words");
  });

  it("shows on Course Details and My Courses", () => {
    for (const page of ["components/forms/course-description-form.tsx", "app/(main)/my-courses/page.tsx"]) {
      expect(readFileSync(page, "utf8")).toContain("{GRACE_COURSE_TEXT_NEEDS}");
    }
  });
});
