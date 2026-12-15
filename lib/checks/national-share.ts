/**
 * The 70/30 national curriculum check and Babcock's SIWES semester (site
 * restructure, Stage 2; DAP's decisions of December 1 and 2, 2026).
 *
 * NUC's CCMAS 2023 sets 70% of each programme's graduation requirement; each
 * university adds the other 30% "for other innovative courses". Read from
 * NUC's own documents, the share is measured in credit units over the whole
 * programme: a four-year programme's national core comes to about 84 of the
 * 120-unit minimum, unevenly from level to level. So the share passes or fails
 * for the whole programme, and each level is shown only to help the Head plan.
 *
 * Which is which follows the course code (DAP, December 15, 2026): a code that
 * starts "BU-" is one of Babcock's innovation courses, the 30%; every other
 * code is NUC's, the 70%. Until then a course was national only when it was on
 * the programme's linked CCMAS list, and most lists held just four general
 * studies courses, so CHM 101 or MTH 101 counted as Babcock's. The list is
 * still used to find the national core courses a programme is missing.
 *
 * Babcock runs SIWES as one contiguous 6-credit placement of six months, in
 * place of the CCMAS's usual two 3-credit ones. It has a semester to itself:
 * 300 level, second semester in a four-year programme; 400 level, second
 * semester in a five-year one. That course stands in for the programme's
 * national SIWES courses.
 *
 * Pure, so the checks, the Course Structure screen and the tests share it.
 */

import { type SpecialisationRef, specialisationPaths } from "@/lib/courses/specialisations";

/** At least this share of the programme's credit units comes from the CCMAS. */
export const NATIONAL_SHARE_MIN = 0.7;

/** Babcock's SIWES: one course of 6 credits. */
export const SIWES_UNITS = 6;

/**
 * SIWES and its variants (decision 12): industrial training, attachment and
 * work experience, internships, and anything with SIWES in its name. Teaching
 * practice, clinical postings, clerkships and practicums follow their
 * professional bodies' timetables and are not SIWES.
 */
export const SIWES_TITLE = /\b(siwes|industrial (training|attachment|work experience)|work experience|internship)\b/i;

/**
 * One of Babcock's own courses, the 30%: the code starts "BU-" ("BU-COS 101").
 * "BUA 101" is Business Administration's national code, not Babcock's.
 */
export function isBabcockCode(code: string | null | undefined): boolean {
  return /^BU[\s-]/i.test((code ?? "").trim());
}

/**
 * National general studies that Babcock's General Education block teaches
 * under another code (DAP, December 15, 2026): the national code, then the
 * block's. With the block's course in the programme the national one isn't
 * missing; the Head can't add it anyway, as its title is already there.
 */
export const COVERED_BY_GENERAL_EDUCATION: Readonly<Record<string, string>> = {
  "GST 113": "GST 112", // Nigerian Peoples and Culture
  "GST 121": "BU-GST 105", // Use of Library, Study Skills (and ICT)
  "GST 211": "GST 212", // Philosophy, Logic and Human Existence
  "GST 222": "GST 312", // Peace and Conflict Resolution
};

export type NationalCourse = { code: string; title: string; units: number; level: number; core: boolean };

/** The programme's national (CCMAS) course list; `known` is false until DAP has named it. */
export type NationalList = { known: boolean; courses: NationalCourse[] };

export type ShareCourse = {
  /** The draft row, where the screen has it. */
  id?: string;
  code: string;
  title: string;
  units: number;
  level: number;
  semester?: number | null;
  status: string;
  electiveGroupId?: string | null;
  generalEducation?: boolean;
  /** False when another department teaches it (its owner writes its innovation). */
  owned?: boolean;
  /** A Babcock course that teaches a national course; national once DAP confirms the link. */
  nationalCode?: string | null;
  nationalLinkConfirmed?: boolean;
  innovationTypes?: string[];
  innovationStatement?: string | null;
};

/**
 * Decision 10 (December 2, 2026): the kinds of innovation a Babcock course
 * shows. The last follows NUC's own aim for the 30%: courses that reflect each
 * university's uniqueness and mission.
 */
export const INNOVATION_TYPES = [
  { key: "TECHNOLOGY", label: "Emerging technology and digital skills" },
  { key: "ENTERPRISE", label: "Entrepreneurship and venture creation" },
  { key: "RESEARCH", label: "Research and problem-solving" },
  { key: "PRACTICE", label: "Industry, community or professional practice" },
  { key: "INTERDISCIPLINARY", label: "Interdisciplinary or global perspective" },
  { key: "MISSION", label: "Babcock's mission: health, service, whole-person education" },
] as const;
export type InnovationType = (typeof INNOVATION_TYPES)[number]["key"];
export const INNOVATION_STATEMENT = { min: 40, max: 800 } as const;

export type ShareGroup = { id: string; chooseUnits: number };

export type LevelShare = { level: number; national: number; babcock: number; total: number };

export type NationalShare = {
  /** False when DAP hasn't named the programme's national list yet: its missing core courses can't be listed. */
  known: boolean;
  national: number;
  babcock: number;
  total: number;
  /** National units over all units, 0 to 1; null when there is nothing to count. */
  share: number | null;
  /** Credit units to change from Babcock to national to reach 70%, the total unchanged; 0 at 70% or more. */
  unitsShort: number;
  levels: LevelShare[];
  /** National core courses not in the programme. */
  missing: NationalCourse[];
  /** National SIWES courses that Babcock's 6-credit SIWES stands in for. */
  coveredBySiwes: NationalCourse[];
  /** National general studies the General Education block teaches under another code. */
  coveredByGeneralEducation: NationalCourse[];
};

/** Codes match in any spacing or hyphenation ("CSC 101", "CSC101", "CSC-101"). */
export function codeKey(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]+/g, "");
}

const GENERAL_EDUCATION_COVER = new Map(Object.entries(COVERED_BY_GENERAL_EDUCATION).map(([national, block]) => [codeKey(national), codeKey(block)]));

export const isSiwesTitle = (title: string | null | undefined) => SIWES_TITLE.test(title ?? "");

/**
 * DAP, December 7, 2026: GET 290 SIWES I and GET 390 SIWES II, in the
 * engineering programmes, are courses like any other, not the programme's
 * 6-credit SIWES placement: no SIWES rule applies to them.
 */
export const ORDINARY_COURSES_NAMED_SIWES: readonly string[] = ["GET 290", "GET 390"];
const ORDINARY_SIWES_KEYS = new Set(ORDINARY_COURSES_NAMED_SIWES.map(codeKey));

/** One of the ordinary courses above, whatever its title says. */
export const isOrdinaryCourseNamedSiwes = (code: string | null | undefined) => Boolean(code && ORDINARY_SIWES_KEYS.has(codeKey(code)));

/** A course row that is the programme's SIWES placement: named so, and not one of the ordinary courses above. */
export function isSiwesCourse(course: { code?: string | null; title?: string | null }): boolean {
  if (isOrdinaryCourseNamedSiwes(course.code)) return false;
  return isSiwesTitle(course.title);
}

/** The semester SIWES has to itself, by programme length; null where DAP sets it. */
export function siwesSemesterFor(durationYears: number | null | undefined): { level: number; semester: 2 } | null {
  if (durationYears === 4) return { level: 300, semester: 2 };
  if (durationYears === 5) return { level: 400, semester: 2 };
  return null;
}

export function siwesPlaceLabel(place: { level: number; semester: number }): string {
  return `${place.level} level, ${place.semester === 1 ? "first" : "second"} semester`;
}

/**
 * The programme's split between national (NUC) and Babcock (BU-) credit units.
 * National too: Babcock's one SIWES placement, which stands in for NUC's, and a
 * BU- course DAP has confirmed teaches a national one.
 * Counted as students take them: compulsory courses in full, each elective
 * group at the units a student chooses from it (national only when every
 * course in the group is). Electives outside a group aren't counted.
 */
export function nationalShare(courses: ShareCourse[], groups: ShareGroup[], list: NationalList): NationalShare {
  const rows = courses.filter((course) => course.code.trim());
  const hasSiwes = rows.some((course) => !course.generalEducation && isSiwesCourse(course));
  const nationalSiwes = list.courses.filter((course) => isSiwesCourse(course));
  const isNational = (course: ShareCourse) =>
    !isBabcockCode(course.code) || isSiwesCourse(course) || Boolean(course.nationalCode && course.nationalLinkConfirmed);

  const byLevel = new Map<number, LevelShare>();
  const add = (level: number, units: number, national: boolean) => {
    const row = byLevel.get(level) ?? { level, national: 0, babcock: 0, total: 0 };
    row.total += units;
    if (national) row.national += units;
    else row.babcock += units;
    byLevel.set(level, row);
  };
  const groupIds = new Set(groups.map((group) => group.id));
  for (const course of rows) {
    if (course.status !== "CORE" || (course.electiveGroupId && groupIds.has(course.electiveGroupId))) continue;
    if (!(course.units > 0)) continue;
    add(course.level, course.units, isNational(course));
  }
  for (const group of groups) {
    const members = rows.filter((course) => course.electiveGroupId === group.id);
    if (members.length === 0 || !(group.chooseUnits > 0)) continue;
    add(Math.min(...members.map((course) => course.level)), group.chooseUnits, members.every(isNational));
  }

  const levels = [...byLevel.values()].sort((a, b) => a.level - b.level);
  const national = levels.reduce((sum, row) => sum + row.national, 0);
  const total = levels.reduce((sum, row) => sum + row.total, 0);
  const present = new Set([
    ...rows.map((course) => codeKey(course.code)),
    // A confirmed link stands in for the national course it teaches.
    ...rows.filter((course) => course.nationalCode && course.nationalLinkConfirmed).map((course) => codeKey(course.nationalCode as string)),
  ]);
  const coveredBySiwes = hasSiwes ? nationalSiwes : [];
  const coveredByGeneralEducation = list.courses.filter((course) => {
    const blockCode = GENERAL_EDUCATION_COVER.get(codeKey(course.code));
    return blockCode !== undefined && present.has(blockCode) && !present.has(codeKey(course.code));
  });
  const covered = new Set([...coveredBySiwes, ...coveredByGeneralEducation].map((course) => codeKey(course.code)));
  const missing = list.courses.filter(
    (course) => course.core && !present.has(codeKey(course.code)) && !covered.has(codeKey(course.code)),
  );
  return {
    known: list.known,
    national,
    babcock: total - national,
    total,
    share: total > 0 ? national / total : null,
    unitsShort: Math.max(0, Math.ceil(total * NATIONAL_SHARE_MIN - 1e-9) - national),
    levels,
    missing,
    coveredBySiwes,
    coveredByGeneralEducation,
  };
}

export type SiwesProblem =
  | { kind: "UNANSWERED" }
  | { kind: "MISSING"; level: number; semester: number }
  | { kind: "DECLINED"; codes: string[] }
  | { kind: "LENGTH_UNSET" }
  | { kind: "SEVERAL"; codes: string[] }
  | { kind: "UNITS"; code: string; units: number }
  | { kind: "PLACE"; code: string; level: number; semester: number | null }
  | { kind: "SHARED"; codes: string[] };

/**
 * What stands between the programme's SIWES and Babcock's rule: one 6-credit
 * course, alone in its semester. General Education rows aren't the Head's to
 * move; the app places them in the first semester (DAP, December 2, 2026).
 */
export function siwesProblems(
  courses: ShareCourse[],
  durationYears: number | null | undefined,
  /**
   * The Head's answer when drafting starts (December 2, 2026): true, the
   * programme runs SIWES; false, it doesn't; null, not answered yet. Left
   * out (undefined), SIWES is read from the courses, as before.
   */
  offersSiwes?: boolean | null,
): SiwesProblem[] {
  const siwes = courses.filter((course) => course.code.trim() && !course.generalEducation && isSiwesCourse(course));
  if (offersSiwes === false) return siwes.length > 0 ? [{ kind: "DECLINED", codes: siwes.map((course) => course.code) }] : [];
  // Not answered yet: say so, and read the rest from the courses as before.
  const problems: SiwesProblem[] = offersSiwes === null ? [{ kind: "UNANSWERED" }] : [];
  if (siwes.length === 0 && offersSiwes !== true) return problems;
  const place = siwesSemesterFor(durationYears);
  if (!place) return [...problems, { kind: "LENGTH_UNSET" }];
  if (siwes.length === 0) problems.push({ kind: "MISSING", level: place.level, semester: place.semester });
  if (siwes.length > 1) problems.push({ kind: "SEVERAL", codes: siwes.map((course) => course.code) });
  for (const course of siwes) {
    if (course.units !== SIWES_UNITS) problems.push({ kind: "UNITS", code: course.code, units: course.units });
    if (course.level !== place.level || course.semester !== place.semester) {
      problems.push({ kind: "PLACE", code: course.code, level: course.level, semester: course.semester ?? null });
    }
  }
  const sharing = courses.filter(
    (course) =>
      course.code.trim() &&
      !course.generalEducation &&
      !isSiwesCourse(course) &&
      course.level === place.level &&
      course.semester === place.semester,
  );
  if (sharing.length > 0) problems.push({ kind: "SHARED", codes: sharing.map((course) => course.code) });
  return problems;
}

/** Whole percent; a share just under 70% never reads as 70%. */
export function percent(share: number): string {
  const whole = Math.round(share * 100);
  return `${share < NATIONAL_SHARE_MIN && whole >= NATIONAL_SHARE_MIN * 100 ? whole - 1 : whole}%`;
}

/** Babcock's side of the split, so the two always add up to 100%. */
export function babcockPercent(share: number): string {
  return `${100 - Number.parseInt(percent(share), 10)}%`;
}

/**
 * The paths through a programme that are under 70% national: the whole
 * programme, or each specialisation with the common courses (DAP, December 3,
 * 2026). Empty when nothing is short.
 */
export function pathsUnderShare(
  courses: (ShareCourse & { specialisationId?: string | null })[],
  specialisations: SpecialisationRef[] | null | undefined,
  groups: ShareGroup[],
): { name: string | null; share: number; national: number; total: number; unitsShort: number }[] {
  return specialisationPaths(courses, specialisations).flatMap((path) => {
    const { share, national, total, unitsShort } = nationalShare(path.courses, groups, { known: false, courses: [] });
    return share !== null && share < NATIONAL_SHARE_MIN ? [{ name: path.name, share, national, total, unitsShort }] : [];
  });
}

/** True when the course states its innovation: at least one type and a statement long enough to say something. */
export function hasInnovation(course: Pick<ShareCourse, "innovationTypes" | "innovationStatement">): boolean {
  return (course.innovationTypes?.length ?? 0) > 0 && (course.innovationStatement?.trim().length ?? 0) >= INNOVATION_STATEMENT.min;
}

/**
 * The Babcock courses (the 30%) the department must give an innovation
 * statement: the BU- courses it teaches, outside the General Education block,
 * that aren't SIWES and aren't linked to a national course.
 */
export function babcockCourses(courses: ShareCourse[]): ShareCourse[] {
  return courses.filter(
    (course) =>
      isBabcockCode(course.code) &&
      course.units > 0 &&
      !course.generalEducation &&
      course.owned !== false &&
      !isSiwesCourse(course) &&
      !course.nationalCode,
  );
}
