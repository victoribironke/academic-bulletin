/**
 * Editing the draft Academic Policy one section at a time (DAP, December 2,
 * 2026). The draft is one markdown text; these find a section's lines by the
 * same headings and anchors lib/policy/sections.ts reads, and change only
 * those lines, so the rest of the text stays exactly as written. Pure; no
 * database.
 */
import { inlineText, parseInline } from "@/lib/policy/markdown";
import { policyAnchor } from "@/lib/policy/sections";

const HEADING = /^(#{1,6})\s*(.*?)\s*#*\s*$/;

type Located = {
  id: string;
  level: number;
  title: string;
  /** The heading's line. */
  heading: number;
  /** The first line after the section's body (the next heading, or the end). */
  end: number;
};

/** Every section's lines, with the anchors splitPolicy gives them. */
function locate(lines: string[]): Located[] {
  const found: Located[] = [];
  const used = new Map<string, number>();
  let titled = false;
  let open: Located | null = null;
  lines.forEach((line, index) => {
    const heading = line.match(HEADING);
    if (!heading) return;
    const text = inlineText(parseInline(heading[2])).trim();
    if (!text) return;
    if (!titled) {
      titled = true;
      return;
    }
    if (open) open.end = index;
    open = null;
    if (/^table of contents$/i.test(text)) return;
    const base = policyAnchor(text);
    const seen = used.get(base) ?? 0;
    used.set(base, seen + 1);
    open = { id: seen === 0 ? base : `${base}-${seen}`, level: heading[1].length, title: text, heading: index, end: lines.length };
    found.push(open);
  });
  return found;
}

export class DraftTextError extends Error {}

const split = (markdown: string) => markdown.replace(/\r/g, "").split("\n");

function find(lines: string[], sectionId: string): Located {
  const section = locate(lines).find((item) => item.id === sectionId);
  if (!section) throw new DraftTextError("That section isn't in the draft any more; reload the page.");
  return section;
}

const headingLine = (level: number, title: string) => `${"#".repeat(Math.min(Math.max(level, 1), 6))} ${title.trim()}`;

/** The draft with one section's title and text replaced. */
export function replaceSection(markdown: string, sectionId: string, title: string, body: string): string {
  const lines = split(markdown);
  const section = find(lines, sectionId);
  const next = [headingLine(section.level, title), "", ...body.replace(/\r/g, "").trim().split("\n"), ""];
  return [...lines.slice(0, section.heading), ...next, ...lines.slice(section.end)].join("\n");
}

/** The draft with a new section after the given one (at the same level), or at the end. */
export function insertSection(markdown: string, afterId: string | null, title: string, body: string): string {
  const lines = split(markdown);
  const after = afterId ? find(lines, afterId) : null;
  const level = after ? Math.max(after.level, 1) : 1;
  const at = after ? after.end : lines.length;
  const next = ["", headingLine(level, title), "", ...body.replace(/\r/g, "").trim().split("\n"), ""];
  return [...lines.slice(0, at), ...next, ...lines.slice(at)].join("\n");
}

/** The draft without the given section (its heading and its own text; the sections under it stay). */
export function removeSection(markdown: string, sectionId: string): string {
  const lines = split(markdown);
  const section = find(lines, sectionId);
  return [...lines.slice(0, section.heading), ...lines.slice(section.end)].join("\n");
}
