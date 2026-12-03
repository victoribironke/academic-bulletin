/**
 * The draft page's own types (app/(main)/submissions/[id]/page.tsx), shared
 * with its section components (components/submissions/sections), S3.
 */
import type { SubmissionWorkflow } from "@/lib/submissions/phase-owners";

export interface Submission {
  id: string;
  title: string;

  currentPhase: number;
  status:
    | "DRAFT"
    | "CORRECTIONS_REQUIRED"
    | "IN_REVIEW"
    | "APPROVED"
    | "REJECTED";
  submittedAt: string | null;
  approvedAt: string | null;
  /** The Head's SIWES answer when drafting starts (December 2, 2026); null until answered. */
  offersSiwes?: boolean | null;
  programme: {
    id: string;
    name: string;
    code: string;
    duration?: number;
    department: {
      id: string;
      name: string;
      school: { id: string; name: string; code: string };
    };
  };
  createdBy: {
    firstName: string;
    lastName: string;
    role: string;
  };
  content: {
    programmeInfo?: { deanImageUrl?: string; hodImageUrl?: string };
    philosophy?: string;
    philosophyGracePass?: boolean;
    philosophyGrace?: {
      scores: Record<string, number>;
      pillarSummaries?: Record<string, string>;
      explanation: string;
      recommendation: string;
      passed: boolean;
      suggestedContent?: string;
    } | null;
    mission?: string;
    vision?: string;
    objectives?: string[];
    uniqueFeatures?: string[];
    employability?: string | string[];
    centurySkills?: string[];
    utmeRequirements?: string;
    directEntryRequirements?: string;
    transferRequirements?: string;
    minimumDuration?: string;
    graduationRequirements?: string;
    minimumCGPA?: number;
    totalUnits?: number | null;
    sectionA?: { content?: string };
    sectionB?: { content?: string };
    sectionC?: { content?: string };
    sectionD?: { content?: string };
    sectionE?: { content?: string };
    sectionF?: { content?: string };
    sectionG?: { content?: string };
    sectionH?: { content?: string };
  } | null;
  comments: Comment[];
  phaseTransitions: PhaseTransition[];
  /** What the signed-in person may do now, worked out by the server. */
  workflow?: SubmissionWorkflow & {
    canEdit: boolean;
    /** D6: approving here records the School Board meeting. */
    schoolBoard?: boolean;
    /** D7: a return here carries revision items; closed after DCP2 unless DAP allows it. */
    returnRules?: { turnaroundDays: number; due: string; closed: string | null; lateReturnAllowed: boolean } | null;
    /** N2: Academic Planning's Request revision carries items, due at the end of Departmental Revision. */
    requestRules?: { due: string } | null;
    /** N1: the vetting checklist is shown while in vetting or revision. */
    vetting?: boolean;
    /** R5: Approve for Senate waits for these sign-offs, or a reason this long. */
    signOff?: { missing: ("HOD" | "DEAN")[]; minLength: number } | null;
    /** N4: a Consolidated programme goes on with the whole bulletin (its phase). */
    edition?: { phase: number; locked: boolean } | null;
  };
  /** D7: when Academic Planning allowed a return after DCP2. */
  lateReturnAllowedAt?: string | null;
  /** Task A2: set when the draft's cycle is in the Archive. */
  cycle?: { name: string; isTest: boolean; archivedAt: string | null } | null;
  /** D5: when the Dean first opened it at School Board Harmonisation. */
  openedByDeanAt?: string | null;
}
export interface Comment {
  id: string;
  content: string;
  section: string | null;
  phase: number;
  type: "SUGGESTION" | "ISSUE" | "QUESTION" | "APPROVAL" | "REVISION";
  status: "OPEN" | "RESOLVED";
  /** D7 revision items: the field and the turnaround's end. */
  field?: string | null;
  dueAt?: string | null;
  /** N2: the send-back it came with, and the reviewer's verification or reopening note. */
  transitionId?: string | null;
  verifiedAt?: string | null;
  reviewNote?: string | null;
  createdAt: string;
  author: {
    firstName: string;
    lastName: string;
    role: string;
  };
}
export interface PhaseTransition {
  id: string;
  fromPhase: number;
  toPhase: number;
  action: string;
  remarks: string | null;
  transitionedAt: string;
  /** D4: set when someone acted on a phase they do not own. */
  phaseOverride?: { reason: string; role: string } | null;
  /** D6: the School Board meeting behind a Dean's approval. */
  reference?: string | null;
  meetingDate?: string | null;
  minutesFileKey?: string | null;
  performedBy: {
    firstName: string;
    lastName: string;
    role: string;
  };
}
export type ImageVerificationFeedback = {
  role: "dean" | "hod";
  status: "success" | "error";
  message: string;
};
