/**
 * Passport-style photo rules for staff, Dean and Head photos (DAP, December
 * 3, 2026), modelled on the rules US embassies use for visa photos. Three are
 * measured on every upload and refused if not met:
 * - a plain white (or off-white) background;
 * - an upright (portrait) or square photo, not a sideways one;
 * - at least 600 pixels on the shorter side.
 * The rest (face to the camera, head and shoulders, even light, no glasses or
 * hat, recent and unedited) are in the advice and judged by the AI review.
 */
import sharp from "sharp";
import { PHOTO_MIN_SIDE, WHITE_SHARE_MIN } from "@/lib/images/photo-limits";

export { PHOTO_MIN_SIDE, WHITE_SHARE_MIN };
/** A pixel counts as white when every channel is at least this bright... */
const WHITE_MIN_CHANNEL = 190;
/** ...and its channels differ by no more than this (no colour cast). */
const WHITE_MAX_SPREAD = 40;

/** The rules, in the words the page and the refusals use. */
export const PHOTO_RULES = {
  background: "Plain white background",
  upright: "Upright or square, not sideways",
  size: `At least ${PHOTO_MIN_SIDE} by ${PHOTO_MIN_SIDE} pixels`,
} as const;

export type PassportCheck =
  | { ok: true; width: number; height: number; whiteShare: number }
  | { ok: false; rule: keyof typeof PHOTO_RULES; error: string };

/** Width and height as the photo is seen, after the camera's rotation flag. */
async function uprightSize(bytes: Buffer): Promise<{ width: number; height: number }> {
  const meta = await sharp(bytes, { failOn: "error" }).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  // EXIF orientations 5 to 8 turn the picture a quarter turn.
  return (meta.orientation ?? 1) >= 5 ? { width: height, height: width } : { width, height };
}

/**
 * The share of the area around the head that is white: a band along the top
 * and bands down both sides of the upper part of the photo, where only the
 * background should show in a head-and-shoulders portrait.
 */
export async function backgroundWhiteShare(bytes: Buffer): Promise<number> {
  const { data, info } = await sharp(bytes, { failOn: "error" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize({ width: 160, height: 160, fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  let white = 0;
  let sampled = 0;
  for (let y = 0; y < Math.round(height * 0.55); y++) {
    for (let x = 0; x < width; x++) {
      const inTop = y < Math.round(height * 0.07);
      const inSides = x < Math.round(width * 0.14) || x >= width - Math.round(width * 0.14);
      if (!inTop && !inSides) continue;
      const at = (y * width + x) * channels;
      const r = data[at];
      const g = data[at + 1];
      const b = data[at + 2];
      sampled += 1;
      if (Math.min(r, g, b) >= WHITE_MIN_CHANNEL && Math.max(r, g, b) - Math.min(r, g, b) <= WHITE_MAX_SPREAD) white += 1;
    }
  }
  return sampled === 0 ? 0 : white / sampled;
}

/** Checks the three measured rules; the first unmet one is the refusal. */
export async function checkPassportStyle(bytes: Buffer): Promise<PassportCheck> {
  const { width, height } = await uprightSize(bytes);
  if (width > height * 1.05) {
    return {
      ok: false,
      rule: "upright",
      error: `The photo is sideways (${width} by ${height} pixels). Hold the camera upright, or crop the photo to a square or a portrait, so the head and shoulders fill it.`,
    };
  }
  if (Math.min(width, height) < PHOTO_MIN_SIDE) {
    return {
      ok: false,
      rule: "size",
      error: `The photo is too small (${width} by ${height} pixels). It must be at least ${PHOTO_MIN_SIDE} by ${PHOTO_MIN_SIDE}: use the original photo from the camera, not a thumbnail or a screenshot.`,
    };
  }
  const whiteShare = await backgroundWhiteShare(bytes);
  if (whiteShare < WHITE_SHARE_MIN) {
    return {
      ok: false,
      rule: "background",
      error: `The background must be plain white, as in a passport photo; only ${Math.round(whiteShare * 100)}% of the area around the head is white. Stand about a metre in front of a white wall or a white sheet, in even light with no shadows, and take the photo again.`,
    };
  }
  return { ok: true, width, height, whiteShare };
}
