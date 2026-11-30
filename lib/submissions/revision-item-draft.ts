/**
 * Task D7: a revision item while a Dean or DAP writes it (section, field and
 * what should change). Kept apart from the editor so the draft page can load
 * the editor only when a return is being written (S3).
 */
export type RevisionItemDraft = { section: string; field: string; note: string };

export const blankRevisionItem = (section = "overview"): RevisionItemDraft => ({ section, field: "", note: "" });

/** Every item names its field and says what should change. */
export function revisionItemsReady(items: RevisionItemDraft[]): boolean {
  return items.length > 0 && items.every((item) => item.section && item.field.trim() && item.note.trim().length >= 5);
}
