/**
 * Task N7: after the Senate vote the text changes only through a numbered
 * change: a Senate amendment, or a correction DAP approved (and, after
 * publication, an erratum, N9). Each change names its programme and the exact
 * text it replaces; applying it replaces that text once. So the final text is
 * the approved master plus the applied changes, and comparing the two shows
 * every difference with the change that made it.
 *
 * Browser-safe: plain data in, plain data out.
 */

/** The part of the whole bulletin's data these functions read. */
export type EditionProgramme = {
  id: string;
  code: string;
  name: string;
  school: string;
  schoolCode?: string;
  [key: string]: unknown;
};
export type EditionText = { programmes: EditionProgramme[]; [key: string]: unknown };

export type TextChange = {
  kind: string;
  number: number;
  programme: string | null;
  before: string | null;
  after: string | null;
};

/** Fields that never print (ids and bookkeeping); changes never touch them. */
const SKIP_KEYS = new Set(["id", "submissionId", "submissionStatus", "electiveGroupId", "imageUrl", "deanImageUrl", "hodImageUrl", "photoUrl", "email"]);

type Leaf = { path: (string | number)[]; value: string };

function leaves(value: unknown, path: (string | number)[] = [], out: Leaf[] = []): Leaf[] {
  if (typeof value === "string") out.push({ path, value });
  else if (Array.isArray(value)) value.forEach((item, index) => leaves(item, [...path, index], out));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (!SKIP_KEYS.has(key)) leaves(item, [...path, key], out);
    }
  }
  return out;
}

function setAt(root: unknown, path: (string | number)[], value: string) {
  let node = root as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) node = node[key] as Record<string | number, unknown>;
  node[path[path.length - 1]] = value;
}

function occurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  for (let index = haystack.indexOf(needle); index !== -1; index = haystack.indexOf(needle, index + needle.length)) count += 1;
  return count;
}

export const kindLabel = (kind: string) =>
  kind === "AMENDMENT" ? "Senate amendment" : kind === "CORRECTION" ? "Correction" : kind === "ERRATUM" ? "Erratum" : kind;

export const changeName = (change: Pick<TextChange, "kind" | "number">) => `${kindLabel(change.kind)} ${change.number}`;

/** Finds a programme by its code (or id). */
export function findProgramme(text: EditionText, programme: string | null): EditionProgramme | undefined {
  if (!programme) return undefined;
  const wanted = programme.trim().toUpperCase();
  return text.programmes.find((item) => item.code.toUpperCase() === wanted || item.id === programme);
}

/**
 * Applies one change to a copy of the text. Returns the new text, or why it
 * can't be applied: the programme isn't in the bulletin, or the text to
 * replace isn't there exactly once.
 */
export function applyTextChange(text: EditionText, change: TextChange): { ok: true; text: EditionText } | { ok: false; message: string } {
  if (change.before === null || change.before === "") return { ok: true, text };
  const programme = findProgramme(text, change.programme);
  if (!programme) return { ok: false, message: `${changeName(change)} names a programme that isn't in this bulletin.` };
  const found = leaves(programme).filter((leaf) => leaf.value.includes(change.before!));
  const count = found.reduce((sum, leaf) => sum + occurrences(leaf.value, change.before!), 0);
  if (count === 0) {
    return { ok: false, message: `The text ${changeName(change)} replaces isn't in ${programme.name} now. Check it against the approved text.` };
  }
  if (count > 1) {
    return {
      ok: false,
      message: `The text ${changeName(change)} replaces appears ${count} times in ${programme.name}. Make it longer so it names one place.`,
    };
  }
  const copy = structuredClone(text);
  const target = findProgramme(copy, change.programme)!;
  const leaf = found[0];
  setAt(target, leaf.path, leaf.value.replace(change.before, change.after ?? ""));
  return { ok: true, text: copy };
}

/** Applies changes in order; stops at the first that can't be applied. */
export function applyTextChanges(text: EditionText, changes: TextChange[]): { ok: true; text: EditionText } | { ok: false; message: string; change: TextChange } {
  let current = text;
  for (const change of changes) {
    const result = applyTextChange(current, change);
    if (!result.ok) return { ...result, change };
    current = result.text;
  }
  return { ok: true, text: current };
}

const FIELD_NAMES: Record<string, string> = {
  name: "Programme name",
  department: "Department",
  school: "School",
  philosophy: "Philosophy",
  mission: "Mission",
  vision: "Vision",
  objectives: "Objectives",
  uniqueFeatures: "Unique features",
  employability: "Employability",
  centurySkills: "21st-century skills",
  utmeRequirements: "UTME requirements",
  directEntryRequirements: "Direct Entry requirements",
  transferRequirements: "Transfer requirements",
  minimumDuration: "Minimum duration",
  graduationRequirements: "Graduation requirements",
  sectionF: "Regulations",
  sectionG: "Summary of changes",
  title: "title",
  prerequisites: "prerequisites",
  learningOutcomes: "learning outcomes",
  courseContent: "course content",
  labWork: "lab or practical work",
  entrepreneurialAspect: "entrepreneurial aspect",
  fullName: "name",
  qualification: "qualification",
  specialization: "specialisation",
  rank: "rank",
};

/** "COS 201 course content", "Mission", "Staff: Dr A. Bello, rank". */
export function describePath(programme: EditionProgramme, path: (string | number)[]): string {
  const [head, index, ...rest] = path;
  const words = (keys: (string | number)[]) =>
    keys
      .filter((key) => typeof key === "string" && key !== "content" && key !== "description")
      .map((key) => FIELD_NAMES[key as string] ?? String(key))
      .join(", ");
  if (head === "courses" && typeof index === "number") {
    const course = (programme.courses as { code?: string }[] | undefined)?.[index];
    return `${course?.code ?? "A course"} ${words(rest) || "entry"}`.trim();
  }
  if (head === "staff" && typeof index === "number") {
    const person = (programme.staff as { fullName?: string }[] | undefined)?.[index];
    return `Staff: ${person?.fullName ?? "a member"}${words(rest) ? `, ${words(rest)}` : ""}`;
  }
  if (head === "content") return words([index, ...rest].filter((key) => typeof key === "string")) || "Content";
  return words(path) || "Text";
}

export type TextDifference = {
  programme: string;
  programmeName: string;
  where: string;
  before: string;
  after: string;
  /** The applied changes that explain it; empty means nobody authorised it. */
  authorisedBy: string[];
};

/**
 * Every printed text that differs between the approved master and the final
 * text, with the changes that explain each. A difference no applied change
 * explains is listed with no authority, so DAP sees it before signing off.
 */
export function compareTexts(master: EditionText, final: EditionText, applied: TextChange[]): TextDifference[] {
  const differences: TextDifference[] = [];
  const finalById = new Map(final.programmes.map((programme) => [programme.id, programme]));
  for (const programme of master.programmes) {
    const after = finalById.get(programme.id);
    if (!after) {
      differences.push({ programme: programme.code, programmeName: programme.name, where: "Whole programme", before: programme.name, after: "(left out)", authorisedBy: [] });
      continue;
    }
    const finalLeaves = new Map(leaves(after).map((leaf) => [JSON.stringify(leaf.path), leaf.value]));
    for (const leaf of leaves(programme)) {
      const key = JSON.stringify(leaf.path);
      const now = finalLeaves.get(key);
      finalLeaves.delete(key);
      if (now === leaf.value) continue;
      differences.push({
        programme: programme.code,
        programmeName: programme.name,
        where: describePath(programme, leaf.path),
        before: leaf.value,
        after: now ?? "(removed)",
        authorisedBy: applied
          .filter(
            (change) =>
              change.before &&
              findProgramme(master, change.programme)?.id === programme.id &&
              leaf.value.includes(change.before) &&
              (now ?? "").includes(change.after ?? ""),
          )
          .map(changeName),
      });
    }
    for (const [key, value] of finalLeaves) {
      differences.push({
        programme: programme.code,
        programmeName: programme.name,
        where: describePath(after, JSON.parse(key)),
        before: "(not there)",
        after: value,
        authorisedBy: [],
      });
    }
  }
  const masterIds = new Set(master.programmes.map((programme) => programme.id));
  for (const programme of final.programmes) {
    if (!masterIds.has(programme.id)) {
      differences.push({ programme: programme.code, programmeName: programme.name, where: "Whole programme", before: "(not in the approved master)", after: programme.name, authorisedBy: [] });
    }
  }
  return differences;
}

/** JSON with keys sorted, so equal data always gives the same fingerprint. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value instanceof Date ? value.toISOString() : value) ?? "null";
}
