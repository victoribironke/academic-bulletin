/**
 * Words for the whole bulletin's phases (N4) and their records. Browser-safe.
 */
export const EDITION_PHASES = [
  { phase: 6, name: "Senate Approval", owner: "Senate, through the Registry; DAP records the decision" },
  { phase: 7, name: "Copy-Editing", owner: "Babcock Press" },
  { phase: 8, name: "Typesetting and Proofs", owner: "Babcock Press" },
  { phase: 9, name: "Digital Publication", owner: "Babcock Press" },
  { phase: 10, name: "Errata and Archiving", owner: "Babcock Press" },
] as const;

export const editionPhaseName = (phase: number) => EDITION_PHASES.find((item) => item.phase === phase)?.name ?? `Phase ${phase}`;

export const VERSION_LABELS: Record<string, string> = {
  DRAFT: "Consolidated draft",
  SENATE_PACK: "Senate pack",
  APPROVED_MASTER: "Approved master",
  FINAL: "Final",
  CURRENT: "Current text",
};

export const FILE_KIND_LABELS: Record<string, string> = {
  SENATE_MINUTES: "Senate minutes",
  PROOF: "Proof",
  FINAL_PROOF: "Final proof",
  PUBLISHED: "Published file",
};

export const CHANGE_STATUS_LABELS: Record<string, string> = {
  PROPOSED: "Waiting for DAP",
  APPROVED: "Approved, to apply",
  DECLINED: "Declined",
  APPLIED: "Applied",
};

/** The links a publication record can carry (N8, DEC13). */
export const PUBLICATION_LINKS = [
  { key: "fullPdf", label: "Full bulletin (PDF)" },
  { key: "schoolPdfs", label: "School PDFs (folder)" },
  { key: "webEdition", label: "Web edition" },
  { key: "staffPortal", label: "Staff portal" },
  { key: "studentPortal", label: "Student portal" },
] as const;

/** The phase's own closing step, and what it needs (Appendix B: evidence). */
export const ADVANCE_LABELS: Record<number, { label: string; needs: string }> = {
  7: { label: "Copy-editing done: on to Typesetting", needs: "Every Senate amendment applied." },
  8: { label: "Proofs done: on to Digital Publication", needs: "DAP's sign-off of the final proof." },
  9: { label: "Published: on to Errata and Archiving", needs: "The publication record (version, links, date and recipients)." },
};
