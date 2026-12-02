import { describe, expect, it } from "vitest";
import { isSendBack, journeyFor, moveLabel, type JourneyTransition } from "@/lib/submissions/journey";

// The journey strip (site restructure, Stage 3, December 2, 2026).

const move = (id: string, action: string, fromPhase: number, toPhase: number, at: string, dueDate: string | null = null): JourneyTransition => ({
  id,
  action,
  fromPhase,
  toPhase,
  at,
  remarks: null,
  dueDate,
  by: { name: "A Person", role: "ADMIN" },
});
const people = { head: "Dr Head", dean: "Prof Dean", officer: "Mrs Officer" };
const base = { createdAt: "2026-12-08T08:00:00.000Z", people, phaseDue: { 1: "2027-02-16", 3: "2027-03-25", 4: "2027-04-16" }, openItemsDue: null, edition: null };

describe("the journey strip", () => {
  it("starts with the department, due at the end of drafting", () => {
    const journey = journeyFor({ ...base, currentPhase: 1, status: "DRAFT", transitions: [] });
    expect(journey.now).toEqual({ stage: 1, holder: "With the Head of Department, Dr Head", since: base.createdAt, dueDate: "2027-02-16", sentBack: false });
    expect(journey.stages.map((stage) => stage.state)).toEqual(["current", "next", "next", "next", "next"]);
    expect(journey.sentBackCount).toBe(0);
    expect(journey.bulletin).toBeNull();
  });

  it("names the holder at each desk, and the officer verifying a revision", () => {
    const transitions = [move("a", "SUBMIT", 1, 2, "2027-01-10T09:00:00.000Z"), move("b", "APPROVE", 2, 3, "2027-02-20T09:00:00.000Z")];
    expect(journeyFor({ ...base, currentPhase: 3, status: "IN_REVIEW", transitions }).now).toMatchObject({
      stage: 3,
      holder: "With the DAP officer, Mrs Officer",
      since: "2027-02-20T09:00:00.000Z",
      dueDate: "2027-03-25",
    });
    const revising = [...transitions, move("c", "REJECT", 3, 4, "2027-03-12T09:00:00.000Z", "2027-04-16"), move("d", "SUBMIT", 4, 4, "2027-04-01T09:00:00.000Z")];
    const journey = journeyFor({ ...base, currentPhase: 4, status: "IN_REVIEW", transitions: revising });
    expect(journey.now).toMatchObject({ stage: 4, holder: "With the DAP officer, Mrs Officer, to verify", sentBack: false });
    expect(journey.sentBackCount).toBe(1);
    expect(journey.history.map((row) => row.label)).toEqual([
      "Resubmitted to DAP",
      "Sent back: revision requested by DAP",
      "Approved to DAP vetting",
      "Submitted to the School Board",
    ]);
  });

  it("shows a send-back's due date, from the send-back or the open items", () => {
    const back = [move("a", "SUBMIT", 1, 2, "2027-01-10T09:00:00.000Z"), move("b", "RETURN", 2, 1, "2027-02-18T09:00:00.000Z", "2027-02-23")];
    expect(journeyFor({ ...base, currentPhase: 1, status: "CORRECTIONS_REQUIRED", transitions: back }).now).toMatchObject({ sentBack: true, dueDate: "2027-02-23" });
    const older = [back[0], { ...back[1], dueDate: null }];
    expect(journeyFor({ ...base, currentPhase: 1, status: "CORRECTIONS_REQUIRED", transitions: older, openItemsDue: "2027-02-22" }).now.dueDate).toBe("2027-02-22");
  });

  it("marks revision as not needed when a programme went straight to Consolidation, and follows the bulletin once Consolidated", () => {
    const straight = [
      move("a", "SUBMIT", 1, 2, "2027-01-10T09:00:00.000Z"),
      move("b", "APPROVE", 2, 3, "2027-02-20T09:00:00.000Z"),
      move("c", "APPROVE", 3, 5, "2027-03-15T09:00:00.000Z"),
      move("d", "APPROVE", 5, 6, "2027-04-30T09:00:00.000Z"),
    ];
    const journey = journeyFor({ ...base, currentPhase: 6, status: "APPROVED", transitions: straight, edition: { phase: 7, locked: false } });
    expect(journey.stages.map((stage) => stage.state)).toEqual(["done", "done", "done", "skipped", "done"]);
    expect(journey.now).toMatchObject({ stage: null, holder: "Consolidated: it goes on with the whole bulletin", dueDate: null });
    expect(journey.bulletin).toEqual({ phase: 7, name: "Copy-Editing", finished: false });
  });

  it("counts every kind of send-back, and only those", () => {
    expect(isSendBack({ action: "RETURN", fromPhase: 2, toPhase: 1 })).toBe(true);
    expect(isSendBack({ action: "REJECT", fromPhase: 5, toPhase: 4 })).toBe(true);
    expect(isSendBack({ action: "REOPEN", fromPhase: 6, toPhase: 4 })).toBe(true);
    expect(isSendBack({ action: "RETURN", fromPhase: 6, toPhase: 5 })).toBe(true);
    expect(isSendBack({ action: "RECALL", fromPhase: 2, toPhase: 1 })).toBe(false);
    expect(isSendBack({ action: "SUBMIT", fromPhase: 4, toPhase: 4 })).toBe(false);
    expect(moveLabel({ action: "RETURN", fromPhase: 6, toPhase: 5 })).toBe("Referred back by Senate");
    expect(moveLabel({ action: "APPROVE", fromPhase: 4, toPhase: 5 })).toBe("Verified to Consolidation");
  });
});
