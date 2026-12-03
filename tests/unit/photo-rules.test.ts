import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { WHITE_SHARE_MIN, backgroundWhiteShare, checkPassportStyle } from "@/lib/images/photo-rules";

// DAP, December 3, 2026: passport-style photos on a white background.
const portrait = async (background: string, width = 600, height = 800) => {
  const head = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="${background}"/>
      <ellipse cx="${width / 2}" cy="${height * 0.38}" rx="${width * 0.2}" ry="${height * 0.2}" fill="#8d5524"/>
      <rect x="${width * 0.15}" y="${height * 0.62}" width="${width * 0.7}" height="${height * 0.38}" fill="#1f2937"/>
    </svg>`,
  );
  return sharp(head).jpeg().toBuffer();
};

describe("passport-style photo rules", () => {
  it("accepts a head and shoulders on a white or off-white background", async () => {
    expect((await checkPassportStyle(await portrait("#ffffff"))).ok).toBe(true);
    expect((await checkPassportStyle(await portrait("#f2f0ea"))).ok).toBe(true);
    expect((await checkPassportStyle(await portrait("#ffffff", 700, 700))).ok).toBe(true);
  });

  it("refuses a coloured or grey background with the reason", async () => {
    const blue = await checkPassportStyle(await portrait("#3b82f6"));
    expect(blue).toMatchObject({ ok: false, rule: "background" });
    if (!blue.ok) expect(blue.error).toMatch(/background must be plain white/);
    expect(await checkPassportStyle(await portrait("#9ca3af"))).toMatchObject({ ok: false, rule: "background" });
  });

  it("refuses a sideways or small photo", async () => {
    expect(await checkPassportStyle(await portrait("#ffffff", 900, 600))).toMatchObject({ ok: false, rule: "upright" });
    expect(await checkPassportStyle(await portrait("#ffffff", 300, 400))).toMatchObject({ ok: false, rule: "size" });
  });
});

describe("DAP's example photos (public/photo-examples)", () => {
  const share = (name: string) => backgroundWhiteShare(readFileSync(`public/photo-examples/${name}.jpg`));

  it("measures the two that pass as white behind the head", async () => {
    expect(await share("passes-1")).toBeGreaterThanOrEqual(WHITE_SHARE_MIN);
    expect(await share("passes-2")).toBeGreaterThanOrEqual(WHITE_SHARE_MIN);
  });

  it("measures the office and night ones as not white", async () => {
    expect(await share("refused-blinds")).toBeLessThan(WHITE_SHARE_MIN);
    expect(await share("refused-night")).toBeLessThan(WHITE_SHARE_MIN);
  });
});
