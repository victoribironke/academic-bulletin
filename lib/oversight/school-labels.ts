/** Task L1: the names of the school-wide checks (safe for the browser). */
export type SchoolFindingKind = "SHARED_COURSE_DIFFERS" | "DUPLICATE_CODE" | "NEAR_IDENTICAL" | "SEMESTER_LOAD";

export type SchoolFinding = {
  kind: SchoolFindingKind;
  key: string;
  message: string;
  programmes: { submissionId: string; name: string }[];
};

export const SCHOOL_FINDING_LABELS: Record<SchoolFindingKind, string> = {
  SHARED_COURSE_DIFFERS: "Shared courses that differ",
  DUPLICATE_CODE: "Codes used twice",
  NEAR_IDENTICAL: "Near-identical descriptions",
  SEMESTER_LOAD: "Semester loads outside the policy",
};
