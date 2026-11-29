/**
 * Task L1: the school-wide checks on a Dean's workspace, across every
 * programme in the school:
 *
 * - a shared course whose title, units or description differs between
 *   programmes;
 * - a course code used twice in one programme;
 * - near-identical descriptions under different codes;
 * - semester loads outside the Academic Policy (the programmes' own V3).
 *
 * Suggestions for the Dean to look at; nothing changes by itself.
 */
import { courseCodeKey } from "@/lib/courses/code-key";
import { similarity, type DraftCourse } from "@/lib/checks/rules";
import type { SchoolFinding } from "@/lib/oversight/school-labels";

export { SCHOOL_FINDING_LABELS, type SchoolFinding, type SchoolFindingKind } from "@/lib/oversight/school-labels";

export type SchoolProgrammeInput = {
  submissionId: string;
  programme: string;
  courses: Pick<DraftCourse, "code" | "title" | "units" | "generalEducation" | "description">[];
  /** The programme's own V3 findings (semester loads). */
  loadFindings: { message: string }[];
};

const DESCRIPTION_MIN_WORDS = 20;
const NEAR_IDENTICAL = 0.9;
const plain = (value: string | null | undefined) =>
  (value ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const wordCount = (value: string) => (value ? value.split(" ").length : 0);
const titleKey = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const names = (items: { name: string }[]) => {
  const list = [...new Set(items.map((item) => item.name))];
  return list.length <= 2 ? list.join(" and ") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
};

export function schoolChecks(programmes: SchoolProgrammeInput[]): SchoolFinding[] {
  const findings: SchoolFinding[] = [];

  // One row per programme and course code; General Education is set centrally (W1).
  type Row = { submissionId: string; name: string; code: string; title: string; units: number; content: string };
  const rows: Row[] = [];
  for (const programme of programmes) {
    const seen = new Map<string, number>();
    for (const course of programme.courses) {
      const key = courseCodeKey(course.code);
      seen.set(key, (seen.get(key) ?? 0) + 1);
      if (course.generalEducation) continue;
      if ((seen.get(key) ?? 0) > 1) continue;
      rows.push({
        submissionId: programme.submissionId,
        name: programme.programme,
        code: course.code,
        title: course.title,
        units: course.units,
        content: plain(course.description?.courseContent),
      });
    }
    // A code used twice in one programme.
    for (const [key, count] of seen) {
      if (count < 2) continue;
      const code = programme.courses.find((course) => courseCodeKey(course.code) === key)!.code;
      findings.push({
        kind: "DUPLICATE_CODE",
        key: `DUPLICATE_CODE:${programme.submissionId}:${key}`,
        message: `${programme.programme} lists ${code} ${count} times.`,
        programmes: [{ submissionId: programme.submissionId, name: programme.programme }],
      });
    }
  }

  // A shared course whose title, units or description differs between programmes.
  const byCode = new Map<string, Row[]>();
  for (const row of rows) {
    const key = courseCodeKey(row.code);
    byCode.set(key, [...(byCode.get(key) ?? []), row]);
  }
  for (const [codeKey, group] of [...byCode].sort(([a], [b]) => a.localeCompare(b))) {
    if (new Set(group.map((row) => row.submissionId)).size < 2) continue;
    const code = group[0].code;
    const differs = (label: "title" | "units", key: (row: Row) => string, shown: (row: Row) => string) => {
      const variants = new Map<string, Row[]>();
      for (const row of group) variants.set(key(row), [...(variants.get(key(row)) ?? []), row]);
      if (variants.size < 2) return;
      const parts = [...variants.values()].map((items) => `${names(items)}: ${shown(items[0])}`);
      findings.push({
        kind: "SHARED_COURSE_DIFFERS",
        key: `SHARED:${courseCodeKey(code)}:${label}`,
        message: `${code} has a different ${label === "units" ? "number of units" : "title"} in ${names(group)} (${parts.join("; ")}).`,
        programmes: group.map((row) => ({ submissionId: row.submissionId, name: row.name })),
      });
    };
    differs("title", (row) => titleKey(row.title), (row) => `"${row.title}"`);
    differs("units", (row) => String(row.units), (row) => `${row.units} unit${row.units === 1 ? "" : "s"}`);
    const described = group.filter((row) => wordCount(row.content) >= DESCRIPTION_MIN_WORDS);
    if (described.length >= 2) {
      const first = described[0];
      if (described.some((row) => similarity(row.content, first.content) < NEAR_IDENTICAL)) {
        findings.push({
          kind: "SHARED_COURSE_DIFFERS",
          key: `SHARED:${codeKey}:description`,
          message: `${code} has different descriptions in ${names(described)}.`,
          programmes: described.map((row) => ({ submissionId: row.submissionId, name: row.name })),
        });
      }
    }
  }

  // Near-identical descriptions under different codes, anywhere in the
  // school: one finding per pair of codes, naming every programme it is in.
  const described = rows.filter((row) => wordCount(row.content) >= DESCRIPTION_MIN_WORDS);
  const pairs = new Map<string, { codes: [string, string]; programmes: Map<string, string> }>();
  for (let i = 0; i < described.length; i += 1) {
    for (let j = i + 1; j < described.length; j += 1) {
      const [a, b] = [described[i], described[j]].sort((x, y) => courseCodeKey(x.code).localeCompare(courseCodeKey(y.code)));
      if (courseCodeKey(a.code) === courseCodeKey(b.code)) continue;
      if (similarity(a.content, b.content) < NEAR_IDENTICAL) continue;
      const key = `${courseCodeKey(a.code)}|${courseCodeKey(b.code)}`;
      const pair = pairs.get(key) ?? { codes: [a.code, b.code] as [string, string], programmes: new Map<string, string>() };
      pair.programmes.set(a.submissionId, a.name).set(b.submissionId, b.name);
      pairs.set(key, pair);
    }
  }
  for (const [key, pair] of [...pairs].sort(([x], [y]) => x.localeCompare(y))) {
    const programmesHere = [...pair.programmes].map(([submissionId, name]) => ({ submissionId, name })).sort((x, y) => x.name.localeCompare(y.name));
    findings.push({
      kind: "NEAR_IDENTICAL",
      key: `NEAR:${key}`,
      message: `${pair.codes[0]} and ${pair.codes[1]} have nearly the same description (${names(programmesHere)}).`,
      programmes: programmesHere,
    });
  }

  // Semester loads outside the policy, from each programme's own check (V3).
  for (const programme of programmes) {
    for (const finding of programme.loadFindings) {
      findings.push({
        kind: "SEMESTER_LOAD",
        key: `LOAD:${programme.submissionId}:${finding.message}`,
        message: `${programme.programme}: ${finding.message}`,
        programmes: [{ submissionId: programme.submissionId, name: programme.programme }],
      });
    }
  }
  return findings;
}
