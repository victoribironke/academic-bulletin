import { describe, expect, it } from "vitest";
import { canEditSubmissionAtStage, getWorkflowAccess, resolveWorkflowTransition } from "@/lib/submissions/workflow";
import { approveActionLabel, requestRevisionLabel } from "@/lib/submissions/phases";
import { VettingError, checklistDone, emptyChecklist, readChecklist } from "@/lib/vetting/vetting";
import { attributeChanges, diffSnapshots, type RevisionItemView } from "@/lib/submissions/changes";
import type { Snapshot } from "@/lib/submissions/snapshots";
import { sectionsOfContent } from "@/lib/submissions/revision-scope";

// Release R4 (DAP Vetting): the parts that need no database.

describe("R4 workflow: vetting and Departmental Revision", () => {
  const access = (role: "HOD" | "ADMIN" | "SUPER_ADMIN" | "DEAN" | "PROGRAMME_COORDINATOR", phase: number, status: "IN_REVIEW" | "CORRECTIONS_REQUIRED") =>
    getWorkflowAccess({ role, currentPhase: phase, currentStatus: status });

  it("ends vetting in Approve to Consolidation or Request revision", () => {
    expect(access("ADMIN", 3, "IN_REVIEW")).toEqual({ actions: ["APPROVE", "REJECT"], viaOverride: false });
    expect(resolveWorkflowTransition({ action: "APPROVE", currentPhase: 3, currentStatus: "IN_REVIEW" })).toEqual({ ok: true, phase: 5, status: "IN_REVIEW" });
    expect(resolveWorkflowTransition({ action: "REJECT", currentPhase: 3, currentStatus: "IN_REVIEW", remarks: "x" })).toEqual({
      ok: true,
      phase: 4,
      status: "CORRECTIONS_REQUIRED",
    });
    expect(approveActionLabel(3)).toBe("Approve to Consolidation");
    expect(requestRevisionLabel(3)).toBe("Request revision");
  });

  it("gives Departmental Revision to the department to fix, then to Academic Planning to verify", () => {
    expect(access("HOD", 4, "CORRECTIONS_REQUIRED").actions).toEqual(["SUBMIT"]);
    expect(access("ADMIN", 4, "CORRECTIONS_REQUIRED").actions).toEqual([]);
    expect(access("PROGRAMME_COORDINATOR", 4, "CORRECTIONS_REQUIRED").actions).toEqual([]);
    expect(access("ADMIN", 4, "IN_REVIEW").actions).toEqual(["APPROVE", "REJECT"]);
    expect(access("HOD", 4, "IN_REVIEW").actions).toEqual([]);
    expect(access("SUPER_ADMIN", 4, "IN_REVIEW")).toEqual({ actions: ["APPROVE", "REJECT"], viaOverride: true });
    expect(resolveWorkflowTransition({ action: "SUBMIT", currentPhase: 4, currentStatus: "CORRECTIONS_REQUIRED" })).toEqual({ ok: true, phase: 4, status: "IN_REVIEW" });
    expect(resolveWorkflowTransition({ action: "APPROVE", currentPhase: 4, currentStatus: "IN_REVIEW" })).toEqual({ ok: true, phase: 5, status: "IN_REVIEW" });
    expect(resolveWorkflowTransition({ action: "REJECT", currentPhase: 4, currentStatus: "IN_REVIEW", remarks: "x" })).toMatchObject({ phase: 4, status: "CORRECTIONS_REQUIRED" });
    expect(approveActionLabel(4)).toBe("Verify to Consolidation");
    expect(requestRevisionLabel(4)).toBe("Request revision again");
    // The department edits while revising; Academic Planning doesn't.
    expect(canEditSubmissionAtStage({ role: "HOD", currentPhase: 4, currentStatus: "CORRECTIONS_REQUIRED" })).toBe(true);
    expect(canEditSubmissionAtStage({ role: "ADMIN", currentPhase: 4, currentStatus: "CORRECTIONS_REQUIRED" })).toBe(false);
  });

  it("sends Consolidation's revision requests to Departmental Revision too; from Phase 6 the whole bulletin moves", () => {
    expect(resolveWorkflowTransition({ action: "REJECT", currentPhase: 5, currentStatus: "IN_REVIEW", remarks: "x" })).toMatchObject({ phase: 4 });
    expect(resolveWorkflowTransition({ action: "REJECT", currentPhase: 6, currentStatus: "IN_REVIEW", remarks: "x" })).toMatchObject({ ok: false, statusCode: 409 });
    expect(access("ADMIN", 5, "IN_REVIEW").actions).toEqual(["APPROVE", "REJECT"]);
    expect(access("ADMIN", 6, "IN_REVIEW").actions).toEqual([]);
  });
});

describe("N1: the vetting checklist", () => {
  it("takes OK, a concern (with what it is) or not applicable for each of the six checks", () => {
    expect(checklistDone(emptyChecklist())).toEqual({ done: 0, total: 6, complete: false });
    expect(() => readChecklist({ policy: { status: "MAYBE" } })).toThrow(VettingError);
    expect(() => readChecklist({ grace: { status: "CONCERN", note: "" } })).toThrow(/what the concern is/);
    const full = readChecklist({
      policy: { status: "OK" },
      grace: { status: "CONCERN", note: "Two descriptions fail." },
      curriculum: { status: "OK" },
      innovation: { status: "OK" },
      local: { status: "NA" },
      benchmarking: { status: "OK", note: " Compared with UI and OAU. " },
      extra: { status: "OK" },
    });
    expect(Object.keys(full)).toEqual(["policy", "grace", "curriculum", "innovation", "local", "benchmarking"]);
    expect(full.benchmarking.note).toBe("Compared with UI and OAU.");
    expect(checklistDone(full).complete).toBe(true);
  });
});

describe("N3: what changed since the return", () => {
  const before: Snapshot = {
    fields: { mission: "To teach well.", vision: "To lead.", philosophy: "" },
    courses: [
      { code: "COS 201", title: "Data Structures", units: 3, level: 200, semester: 1, status: "CORE", outcomes: "Explain lists", content: "Lists and trees." },
      { code: "COS 202", title: "Algorithms", units: 3, level: 200, semester: 2, status: "CORE", outcomes: "", content: "" },
    ],
  };
  const after: Snapshot = {
    fields: { mission: "To teach well and serve the community.", vision: "To lead.", philosophy: "" },
    courses: [
      { code: "COS 201", title: "Data Structures", units: 3, level: 200, semester: 1, status: "CORE", outcomes: "Explain lists\nApply trees", content: "Lists and trees." },
      { code: "COS 203", title: "Discrete Mathematics", units: 2, level: 200, semester: 1, status: "CORE", outcomes: "", content: "" },
    ],
  };

  it("lists each changed field and course, and nothing that stayed the same", () => {
    const changes = diffSnapshots(before, after);
    expect(changes.map((change) => change.key).sort()).toEqual(["course:COS201:outcomes", "course:COS202", "course:COS203", "field:mission"]);
    expect(changes.find((change) => change.key === "course:COS203")).toMatchObject({ kind: "added", section: "courses" });
    expect(changes.find((change) => change.key === "course:COS202")).toMatchObject({ kind: "removed" });
    expect(diffSnapshots(before, before)).toEqual([]);
  });

  it("puts each change under the item that names it, and the rest under other changes", () => {
    const item = (id: string, section: string, field: string): RevisionItemView => ({
      id,
      section,
      sectionTitle: section,
      field,
      note: "Fix it.",
      state: "FIXED",
      reviewNote: null,
      dueAt: null,
    });
    const { items, other } = attributeChanges(
      [item("a", "overview", "Mission"), item("b", "descriptions", "COS 201 outcomes"), item("c", "admission", "UTME")],
      diffSnapshots(before, after),
    );
    expect(items.map((entry) => entry.changes.map((change) => change.key))).toEqual([["field:mission"], ["course:COS201:outcomes"], []]);
    expect(other.map((change) => change.key).sort()).toEqual(["course:COS202", "course:COS203"]);
  });
});

describe("N2: the department edits the flagged sections only", () => {
  it("knows which section a save touches", () => {
    expect(sectionsOfContent({ mission: "x", vision: "y" })).toEqual(["overview"]);
    expect(sectionsOfContent({ programmeInfo: {}, utmeRequirements: "x", sectionF: {} }).sort()).toEqual(["admission", "deans_hods", "regulations"]);
    expect(sectionsOfContent(null)).toEqual([]);
  });
});
