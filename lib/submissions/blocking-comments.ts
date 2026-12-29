/**
 * Which open comments hold up Submit and approval (DAP, December 29, 2026):
 * a Concern, and an item a programme was returned with. A suggestion or a
 * question stays on the list to read and answer, and holds nothing up.
 */
export const BLOCKING_COMMENT_TYPES = ["ISSUE", "REVISION"] as const;

export const blocksSubmit = (type: string | null | undefined): boolean =>
  (BLOCKING_COMMENT_TYPES as readonly string[]).includes(type ?? "");

/** Said beside the comment box, for the type chosen there. */
export const commentTypeHint = (type: string): string =>
  blocksSubmit(type)
    ? "A concern must be resolved before the programme can be submitted or approved."
    : `A ${type === "QUESTION" ? "question" : "suggestion"} doesn't hold up Submit. For something that must change, choose Concern.`;
