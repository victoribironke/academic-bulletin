import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { checkPassportStyle } from "@/lib/images/photo-rules";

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
