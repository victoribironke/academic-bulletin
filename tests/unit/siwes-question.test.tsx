// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SiwesAnswerLine, SiwesQuestion } from "@/components/submissions/siwes-question";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const saved = () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sharing: [] }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

// DAP, December 3, 2026: a wrong click is not recorded; the answer is confirmed first.
describe("the SIWES question", () => {
  it("asks the Head to confirm, and saves only once they tick that they are sure", async () => {
    const fetchMock = saved();
    const onAnswered = vi.fn();
    render(<SiwesQuestion submissionId="d1" programmeName="Medical Laboratory Science" duration={5} offersSiwes={null} canAnswer onAnswered={onAnswered} />);

    fireEvent.click(screen.getByRole("button", { name: "Yes, it runs SIWES" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Please confirm: it runs SIWES")).toBeTruthy();
    expect(screen.getByText("Medical Laboratory Science runs SIWES in 400 level, second semester.")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Confirm: it runs SIWES" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    // Go back returns to the question, and nothing is saved.
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect(screen.getByRole("button", { name: "No, it has no SIWES" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "No, it has no SIWES" }));
    expect(screen.getByText("Medical Laboratory Science has no SIWES.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm: no SIWES" }));
    await waitFor(() => expect(onAnswered).toHaveBeenCalledWith(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ offersSiwes: false });
  });

  it("confirms a change of answer on Course Structure too", async () => {
    const fetchMock = saved();
    const onAnswered = vi.fn();
    render(<SiwesAnswerLine submissionId="d1" programmeName="Nursing Science" duration={5} offersSiwes={false} canAnswer onAnswered={onAnswered} />);

    fireEvent.click(screen.getByRole("button", { name: "Change: runs SIWES" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("I'm sure Nursing Science runs SIWES in 400 level, second semester.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm: it runs SIWES" }));
    await waitFor(() => expect(onAnswered).toHaveBeenCalledWith(true));
  });
});
