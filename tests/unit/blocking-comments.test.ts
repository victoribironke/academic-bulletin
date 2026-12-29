import { describe, expect, it } from "vitest";
import { commentsToAnswer } from "@/lib/desk/waiting";
import { commentTypeHint } from "@/lib/submissions/blocking-comments";

// DAP, December 29, 2026: only concerns and revision items hold up Submit.
describe("comments that hold up Submit", () => {
  it("puts what holds Submit up first on My desk", () => {
    expect(commentsToAnswer([{ type: "SUGGESTION" }, { type: "ISSUE" }, { type: "QUESTION" }])).toBe("1 concern to resolve before Submit, 2 comments to read");
    expect(commentsToAnswer([{ type: "ISSUE" }, { type: "ISSUE" }])).toBe("2 concerns to resolve before Submit");
    expect(commentsToAnswer([{ type: "SUGGESTION" }])).toBe("1 comment to read");
  });

  it("says beside the comment box what the chosen type does", () => {
    expect(commentTypeHint("ISSUE")).toBe("A concern must be resolved before the programme can be submitted or approved.");
    expect(commentTypeHint("SUGGESTION")).toContain("A suggestion doesn't hold up Submit.");
    expect(commentTypeHint("QUESTION")).toContain("A question doesn't hold up Submit.");
  });
});
