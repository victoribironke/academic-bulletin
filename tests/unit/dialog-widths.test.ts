import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The opening tag starting at `start`, past any ">" inside its props. */
function openingTag(source: string, start: number): string {
  let depth = 0;
  let quote = "";
  for (let i = start; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return source.slice(start, i);
  }
  return source.slice(start);
}

// The shared window caps itself with sm:max-w-lg, which beats a plain max-w-*:
// a wider window has to ask with sm:max-w-*, or its content spills out
// (the Bulletin Preview, December 29, 2026).
describe("pop-up window widths", () => {
  it("are asked for with sm:max-w-*, so they take effect", () => {
    const wrong: string[] = [];
    let seen = 0;
    for (const root of ["app", "components"]) {
      for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
        if (!file.endsWith(".tsx") || join(root, file) === "components/ui/dialog.tsx") continue;
        const source = readFileSync(join(root, file), "utf8");
        for (const match of source.matchAll(/<DialogContent\b/g)) {
          seen++;
          if (/(?<![:\w-])max-w-/.test(openingTag(source, match.index))) wrong.push(join(root, file));
        }
      }
    }
    expect(seen).toBeGreaterThan(40);
    expect(wrong).toEqual([]);
  });
});
