/**
 * Task N5: the package for Babcock Press, so nothing is retyped. One zip:
 *
 * - bulletin.json: the whole text, structured (schools, departments,
 *   programmes, sections, courses, staff), as the version holds it;
 * - bulletin.docx: the volume in the DAP layout, with its styles;
 * - styles.json: the house style (fonts, sizes, colours);
 * - images/: every photo the text uses, and images/manifest.json saying
 *   which is which;
 * - changes.json: the Senate amendments and the corrections, when there are any;
 * - README.txt: what is in the package and where it came from.
 */
import { zipSync, strToU8 } from "fflate";
import type { BulletinData } from "@/lib/bulletin/generation";
import { generateBulletinDocx } from "@/lib/bulletin/export-docx";
import { loadPhoto } from "@/lib/storage";
import { volumeSchools } from "@/lib/bulletin/volume";

export const HOUSE_STYLE = {
  page: { size: "A4", marginsMm: 19 },
  colours: { navy: "#123B66", gold: "#C99A2E", paleBlue: "#EEF4FA", border: "#CBD5E1", text: "#172033" },
  word: {
    fonts: ["Aptos", "Aptos Display"],
    body: { font: "Aptos", sizePt: 11 },
    heading1: { font: "Aptos Display", sizePt: 15, bold: true, colour: "navy" },
    heading2: { font: "Aptos Display", sizePt: 12.5, bold: true, colour: "navy" },
    heading3: { font: "Aptos", sizePt: 11, bold: true },
    schoolDivider: { font: "Aptos Display", sizePt: 22, bold: true, colour: "navy" },
    departmentDivider: { font: "Aptos Display", sizePt: 18, bold: true, colour: "navy" },
    programmeTitle: { font: "Aptos Display", sizePt: 17, bold: true, colour: "navy" },
  },
  pdf: {
    fonts: ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique"],
    body: { font: "Helvetica", sizePt: 10.5 },
    sectionHeading: { font: "Helvetica-Bold", sizePt: 17, colour: "navy", rule: "gold" },
    subHeading: { font: "Helvetica-Bold", sizePt: 12.5, colour: "navy" },
  },
} as const;

const IMAGE_KEYS = new Set(["imageUrl", "deanImageUrl", "hodImageUrl", "photoUrl"]);

/** Every photo address in the text, with where it is used. */
export function imagesIn(data: unknown): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (value: unknown, where: string) => {
    if (Array.isArray(value)) value.forEach((item, index) => walk(item, `${where}[${index}]`));
    else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (IMAGE_KEYS.has(key) && typeof item === "string" && item) found.set(item, [...(found.get(item) ?? []), `${where}.${key}`]);
        else walk(item, where ? `${where}.${key}` : key);
      }
    }
  };
  walk(data, "");
  return found;
}

const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" };

export async function buildPressPackage(input: {
  bulletin: BulletinData;
  label: string;
  hash?: string | null;
  changes: unknown[];
  generatedBy: string;
}): Promise<Uint8Array> {
  const { bulletin } = input;
  const files: Record<string, Uint8Array> = {};
  files["bulletin.json"] = strToU8(JSON.stringify(bulletin, null, 2));
  files["bulletin.docx"] = new Uint8Array(await generateBulletinDocx(bulletin));
  files["styles.json"] = strToU8(JSON.stringify(HOUSE_STYLE, null, 2));
  if (input.changes.length > 0) files["changes.json"] = strToU8(JSON.stringify(input.changes, null, 2));

  const manifest: { file: string; source: string; usedAt: string[] }[] = [];
  let index = 0;
  for (const [url, usedAt] of imagesIn(bulletin.programmes)) {
    const photo = await loadPhoto(url);
    if (!photo) continue;
    index += 1;
    const file = `images/${String(index).padStart(4, "0")}.${EXTENSION[photo.contentType] ?? "bin"}`;
    files[file] = new Uint8Array(photo.data);
    manifest.push({ file, source: url.replace(/\?.*$/, ""), usedAt });
  }
  files["images/manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));

  const schools = volumeSchools(bulletin.programmes);
  files["README.txt"] = strToU8(
    [
      "Babcock University Academic Bulletin: package for Babcock Press",
      "",
      `Text: ${input.label}`,
      ...(input.hash ? [`Fingerprint (SHA-256 of the text): ${input.hash}`] : []),
      `Made: ${new Date().toISOString()} by ${input.generatedBy}`,
      `Programmes: ${bulletin.programmes.length} in ${schools.length} school${schools.length === 1 ? "" : "s"}`,
      "",
      "What is here",
      "  bulletin.json         The whole text, structured: each programme with its school, department,",
      "                        sections, courses (code, title, units, status, level, semester, outcomes,",
      "                        content) and staff. Use it to flow the text in; nothing needs retyping.",
      "  bulletin.docx         The same text in the DAP layout, with its paragraph styles.",
      "  styles.json           The house style: page, colours, fonts and sizes.",
      "  images/               Every photo the text uses; images/manifest.json says where each goes.",
      ...(input.changes.length > 0 ? ["  changes.json          The Senate amendments and corrections, numbered."] : []),
      "",
      "Fonts",
      `  Word layout: ${HOUSE_STYLE.word.fonts.join(", ")}`,
      `  PDF layout: ${HOUSE_STYLE.pdf.fonts.join(", ")}`,
      "",
      "After the Senate vote, change layout only. Any change to the words must match a Senate amendment",
      "or a correction Academic Planning approved in the app.",
      "",
    ].join("\n"),
  );
  return zipSync(files, { level: 6 });
}
