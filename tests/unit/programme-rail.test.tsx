// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProgrammeRail, RailGroup } from "@/components/submissions/programme-rail";

// Site restructure, Stage 4: the programme page's right-hand rail.

afterEach(() => cleanup());

describe("the programme page's rail", () => {
  it("shows each group with its heading, and leaves out groups with nothing in them", () => {
    const isSuper = false;
    const overrides: string[] = [];
    render(
      <ProgrammeRail>
        <RailGroup label="Where it stands">
          <p>66 days left</p>
        </RailGroup>
        <RailGroup title="Notices">
          {overrides.length > 0 && <p>1 phase override</p>}
          {null}
        </RailGroup>
        <RailGroup title="Super Administrator">{isSuper && <p>Allow a late return</p>}</RailGroup>
        <RailGroup title="Academic Planning">
          <p>Vetting checklist (0 of 12)</p>
        </RailGroup>
      </ProgrammeRail>,
    );

    const rail = screen.getByRole("complementary", { name: "Deadline, checks and notices" });
    expect(rail.textContent).toContain("66 days left");
    expect(screen.getByRole("region", { name: "Where it stands" }).textContent).toContain("66 days left");
    expect(screen.getByRole("heading", { name: "Academic Planning" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Academic Planning" }).textContent).toContain("Vetting checklist");
    // Nothing to show: no empty "Notices" or "Super Administrator" heading.
    expect(screen.queryByRole("heading", { name: "Notices" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Super Administrator" })).toBeNull();
  });
});
