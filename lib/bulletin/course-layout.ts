/**
 * Tasks W4, W5 and W15: how the bulletin lays out a programme's credit
 * summary, its graduation numbers and each course description. Shared by the
 * preview and the Word and PDF exports, so all three print the same thing.
 */
import { type CreditSummary, creditSummary, graduationNumbersText } from "@/lib/courses/credit-summary";
import type { BulletinCourse, BulletinProgramme } from "@/lib/bulletin/generation";
import { specialisationPaths } from "@/lib/courses/specialisations";

/** W15: the line that opens the learning outcomes. */
export const OUTCOMES_LEAD = "At the end of this course, students should be able to:";

const STATUS_WORD: Record<string, string> = { CORE: "Core", ELECTIVE: "Elective", REQUIRED: "Required", MANDATORY: "Core" };

/** W15: "CODE: Title (N units, Core or Elective; lecture hours, practical hours)". */
export function courseHeading(course: Pick<BulletinCourse, "code" | "title" | "units" | "status" | "lectureHours" | "practicalHours">): string {
  const parts = [`${course.units} unit${course.units === 1 ? "" : "s"}, ${STATUS_WORD[course.status] ?? "Core"}`];
  if (course.lectureHours != null || course.practicalHours != null) {
    parts.push(`${course.lectureHours ?? 0} lecture hours, ${course.practicalHours ?? 0} practical hours`);
  }
  return `${course.code}: ${course.title} (${parts.join("; ")})`;
}

/** DAP, December 3, 2026: "Title (Haematology)" for a specialisation's own course. */
export function courseRowTitle(course: Pick<BulletinCourse, "title" | "specialisationId">, programme: Pick<BulletinProgramme, "specialisations">): string {
  const name = course.specialisationId ? programme.specialisations?.find((item) => item.id === course.specialisationId)?.name : null;
  return name ? `${course.title} (${name})` : course.title;
}

const creditCourses = (courses: BulletinCourse[]) =>
  courses.map((course) => ({
    code: course.code,
    level: course.level,
    units: course.units,
    status: course.status,
    generalEducation: course.generalEducation ?? false,
    owned: course.owned ?? true,
    electiveGroupId: course.electiveGroupId ?? null,
    specialisationId: course.specialisationId ?? null,
  }));

/**
 * W4: the programme's credit summary, counting elective groups' minimums (W3).
 * DAP, December 3, 2026: with specialisations, the table is of the courses
 * common to the programme; each specialisation's numbers follow it.
 */
export function programmeCreditSummary(programme: Pick<BulletinProgramme, "courses" | "electiveGroups" | "specialisations">): CreditSummary {
  const common = programme.specialisations?.length ? programme.courses.filter((course) => !course.specialisationId) : programme.courses;
  return creditSummary(creditCourses(common), programme.electiveGroups ?? []);
}

/** W5 per specialisation (DAP, December 3, 2026): the lines the bulletin prints under the credit summary. */
export function graduationNumbersLines(programme: Pick<BulletinProgramme, "courses" | "electiveGroups" | "specialisations">): string[] {
  const paths = specialisationPaths(creditCourses(programme.courses), programme.specialisations);
  return paths.flatMap((path) => {
    const totals = creditSummary(path.courses, programme.electiveGroups ?? []).totals;
    if (totals.total === 0) return [];
    const text = graduationNumbersText(totals);
    return [path.name ? `${path.name} specialisation (the common courses and its own): ${text}` : text];
  });
}

/**
 * A semester table's total row (DAP, December 3, 2026): with specialisations,
 * the courses common to the programme, so no student's load is overstated.
 */
export function semesterTotal(courses: Pick<BulletinCourse, "units" | "specialisationId">[], programme: Pick<BulletinProgramme, "specialisations">): { label: string; units: number } {
  const counted = programme.specialisations?.length ? courses.filter((course) => !course.specialisationId) : courses;
  return {
    label: counted.length === courses.length ? "Total" : "Total (common courses)",
    units: counted.reduce((sum, course) => sum + course.units, 0),
  };
}

/** Each path's total: one for a programme without specialisations, else one per specialisation. */
export function programmePathTotals(programme: Pick<BulletinProgramme, "courses" | "electiveGroups" | "specialisations">): { name: string | null; total: number }[] {
  return specialisationPaths(creditCourses(programme.courses), programme.specialisations).map((path) => ({
    name: path.name,
    total: creditSummary(path.courses, programme.electiveGroups ?? []).totals.total,
  }));
}

/** W4 as table rows: Level, General Education, Departmental, Non-departmental, Total. */
export const CREDIT_SUMMARY_HEADERS = ["Level", "General Education", "Departmental", "Non-departmental", "Total"];

export function creditSummaryRows(summary: CreditSummary): string[][] {
  const rows = summary.rows.map((row) => [
    `${row.level} Level`,
    String(row.generalEducation),
    String(row.departmental),
    String(row.outside),
    String(row.total),
  ]);
  rows.push([
    "Total",
    String(summary.totals.generalEducation),
    String(summary.totals.departmental),
    String(summary.totals.outside),
    String(summary.totals.total),
  ]);
  return rows;
}

/** W5: the graduation numbers in words, or nothing for an empty structure. */
export function graduationNumbersLine(summary: CreditSummary): string | null {
  return summary.totals.total > 0 ? graduationNumbersText(summary.totals) : null;
}
