// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  ProgrammeRail,
  RailGroup,
  WIDE_TABLE_SECTIONS,
  readRailPreferences,
  saveRailPreferences,
} from "@/components/submissions/programme-rail";

// Site restructure, Stage 4: the programme page's right-hand rail.

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function Rail({ startOpen = true }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const isSuper = false;
  const overrides: string[] = [];
  return (
    <ProgrammeRail open={open} onToggle={() => setOpen(!open)}>
      <RailGroup label="Where it stands">
        <p>66 days left</p>
      </RailGroup>
      <RailGroup title="Notices">
        {overrides.length > 0 && <p>1 phase override</p>}
        {null}
      </RailGroup>
      <RailGroup title="Super Administrator">{isSuper && <p>Allow a late return</p>}</RailGroup>
      <RailGroup title="Academic Planning">
        <label>
          Vetting note <input defaultValue="" />
        </label>
      </RailGroup>
    </ProgrammeRail>
  );
}

describe("the programme page's rail", () => {
  it("shows each group with its heading, and leaves out groups with nothing in them", () => {
    render(<Rail />);
    const rail = screen.getByRole("complementary", { name: "Deadline, checks and notices" });
    expect(rail.textContent).toContain("66 days left");
    expect(screen.getByRole("region", { name: "Where it stands" }).textContent).toContain("66 days left");
    expect(screen.getByRole("heading", { name: "Academic Planning" })).toBeTruthy();
    // Nothing to show: no empty "Notices" or "Super Administrator" heading.
    expect(screen.queryByRole("heading", { name: "Notices" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Super Administrator" })).toBeNull();
  });

  it("tucks away and comes back without losing what was typed in it", () => {
    render(<Rail />);
    fireEvent.change(screen.getByLabelText("Vetting note"), { target: { value: "Check the SIWES semester" } });

    fireEvent.click(screen.getByRole("button", { name: "Hide panel" }));
    const show = screen.getByRole("button", { name: "Show deadline, checks and notices" });
    expect(show.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "Where it stands" })).toBeNull();

    fireEvent.click(show);
    expect((screen.getByLabelText("Vetting note") as HTMLInputElement).value).toBe("Check the SIWES semester");
  });

  it("starts tucked away on the wide-table sections, and remembers each choice in this browser", () => {
    expect([...WIDE_TABLE_SECTIONS].sort()).toEqual(["courses", "staff"]);
    expect(readRailPreferences()).toEqual({ normal: true, wide: false });
    saveRailPreferences({ normal: false, wide: true });
    expect(readRailPreferences()).toEqual({ normal: false, wide: true });
    window.localStorage.setItem("abrs-programme-rail", "not json");
    expect(readRailPreferences()).toEqual({ normal: true, wide: false });
  });
});
