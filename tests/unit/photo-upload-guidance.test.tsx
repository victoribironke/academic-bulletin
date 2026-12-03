// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PhotoUploadGuidance } from "@/components/shared/photo-upload-guidance";

afterEach(cleanup);

// DAP, December 3, 2026: passport-style rules, white background enforced.
describe("photo upload guidance", () => {
  it("shows the checked rules, the reviewed ones, the limits and the examples", () => {
    render(<PhotoUploadGuidance />);

    expect(screen.getByRole("region", { name: "How to take a photo that passes" })).toBeTruthy();
    expect(screen.getByText("A passport-style photo, on a white background")).toBeTruthy();
    expect(screen.getByText(/Checked automatically/)).toBeTruthy();
    expect(screen.getByText("1. White background")).toBeTruthy();
    expect(screen.getByText(/At least 600 by 600 pixels/)).toBeTruthy();
    expect(screen.getByText(/Clear glasses are fine if your eyes show/)).toBeTruthy();
    expect(screen.getByText(/up to 4 MB/)).toBeTruthy();
    // DAP's examples: two that pass, four that are refused.
    expect(screen.getAllByText("Passes")).toHaveLength(2);
    expect(screen.getAllByText("Refused")).toHaveLength(4);
    expect(screen.getAllByRole("img").length).toBeGreaterThanOrEqual(6);
  });

  it("keeps the checked rules but hides the rest in compact lists", () => {
    render(<PhotoUploadGuidance compact />);

    expect(screen.getByText("1. White background")).toBeTruthy();
    expect(screen.queryByText("Passes")).toBeNull();
    expect(screen.queryByText(/Clear glasses/)).toBeNull();
  });
});
