import { describe, expect, it } from "vitest";
import { type ColumnPreferences, hiddenColumnsCss } from "@/components/shared/column-toggle";

// DAP, December 2, 2026: show or hide a table's columns.
const prefs = (hidden: string[]): ColumnPreferences => ({
  columns: [
    { key: "code", label: "Code", required: true },
    { key: "units", label: "Units" },
    { key: "level", label: "Level" },
    { key: "actions", label: "", required: true },
  ],
  hidden: new Set(hidden),
  isVisible: (key) => !hidden.includes(key),
  setVisible: () => undefined,
  showAll: () => undefined,
});

describe("hiding a table's columns by position", () => {
  it("hides each hidden column's cells, leaving rows with a spanning cell whole", () => {
    expect(hiddenColumnsCss("course-catalogue", prefs([]))).toBe("");
    expect(hiddenColumnsCss("course-catalogue", prefs(["level"]))).toBe(
      '[data-columns="course-catalogue"] tr:not(:has(> [colspan])) > :nth-child(3){display:none}',
    );
    expect(hiddenColumnsCss("course-catalogue", prefs(["units", "level"])).match(/nth-child\((\d)\)/g)).toEqual(["nth-child(2)", "nth-child(3)"]);
  });

  it("keeps the table key safe inside the style", () => {
    expect(hiddenColumnsCss('x"]{}*{', prefs(["units"]))).toContain('[data-columns="x"]');
  });
});
