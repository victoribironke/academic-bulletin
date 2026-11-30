import { describe, expect, it } from "vitest";
import catalogue from "@/data/ccmas/catalogue.json";
import sources from "@/data/ccmas/sources.json";
import {
  NATIONAL_MATCHES,
  approvedNationalLinks,
  nationalMatchCounts,
  nationalMatchFor,
  nationalMatchText,
  nationalMatchesApproved,
} from "@/lib/courses/national-match";
import optionFamilies from "@/data/programmes/option-families.json";

// Task B1: every programme matched to the national curriculum it follows,
// or to its NUC document when the national programme isn't known.

const nationalNames = new Set(
  (catalogue as { courses: { variants: { sourceProgramme: string }[] }[] }).courses.flatMap((course) =>
    course.variants.map((variant) => variant.sourceProgramme),
  ),
);

describe("programmes matched to the national curriculum (B1)", () => {
  it("covers every programme in the code standard once", () => {
    expect(NATIONAL_MATCHES).toHaveLength(68);
    expect(new Set(NATIONAL_MATCHES.map((match) => match.code)).size).toBe(68);
    expect(nationalMatchCounts()).toEqual({ total: 68, SAME_NAME: 35, PROPOSED: 23, DISCIPLINE_ONLY: 10 });
  });

  it("uses only national programmes and NUC documents that exist", () => {
    const disciplines = new Set((sources as { name: string }[]).map((source) => source.name));
    for (const match of NATIONAL_MATCHES) {
      expect(disciplines.has(match.discipline), match.code).toBe(true);
      for (const name of match.national) expect(nationalNames.has(name), `${match.code}: ${name}`).toBe(true);
      expect(match.national.length === 0, match.code).toBe(match.status === "DISCIPLINE_ONLY");
    }
  });

  it("links only DAP's approved, specific matches whose national list is clean", () => {
    expect(nationalMatchesApproved()).toEqual({ by: "Directorate of Academic Planning", on: "2026-11-30" });
    const links = approvedNationalLinks();
    expect(links.get("Human Anatomy")).toEqual(["SBMS-ANA-ANA"]);
    expect(links.get("Political Science")).toEqual(["VSSS-PSP-ILD"]);
    // Whole-document matches and mixed national lists link nothing automatically.
    expect(links.has("education")).toBe(false);
    expect(links.has("Physics")).toBe(false);
    expect(links.has("Environmental Management and Toxicology")).toBe(false);
    expect(links.has("Modern European Languages B.A")).toBe(false);
    for (const codes of links.values()) for (const code of codes) expect(nationalMatchFor(code)?.status).toBe("PROPOSED");
  });

  it("keeps a reason for every decision", () => {
    for (const match of NATIONAL_MATCHES.filter((item) => item.status !== "SAME_NAME")) {
      expect(match.note, match.code).toMatch(/November 30, 2026/);
    }
  });

  it("matches the B.Agric. options to their national programmes", () => {
    for (const programme of optionFamilies.families.flatMap((family) => family.programmes)) {
      expect(nationalMatchFor(programme.code), programme.code).not.toBeNull();
    }
    // The 2023-2027 B.Agric. is the national B. Agriculture with options at 500 level, not the separate programmes.
    expect(nationalMatchFor("SSAT-AIT-AGE")?.national).toEqual([]);
    expect(nationalMatchText(nationalMatchFor("SSAT-AIT-AGE")!)).toBe(
      "B. Agriculture (Agricultural Economics and Extension option) (Agriculture document; not listed separately in the national course list)",
    );
    expect(nationalMatchText(nationalMatchFor("ssat-ait-ans")!)).toBe("Animal Science (Agriculture)");
    expect(nationalMatchText(nationalMatchFor("JSEH-EDU-BED")!)).toBe("Business Education (Education document as a whole)");
    expect(nationalMatchText(nationalMatchFor("SNSC-NRS-NRS")!)).toBe(
      "Nursing Science (Allied Health Sciences document; not listed separately in the national course list)",
    );
    expect(nationalMatchText(nationalMatchFor("SOCO-COS-AIN")!)).toBe("Computing document");
  });
});
