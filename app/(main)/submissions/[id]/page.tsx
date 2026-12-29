"use client";

import { commentTypeHint } from "@/lib/submissions/blocking-comments";
import { AskDap } from "@/components/submissions/ask-dap";
import { SectionVideoLink } from "@/components/help/section-video-link";
import { rememberLastPlace } from "@/components/desk/continue-where-stopped";
import { SectionMarkIcon, sectionMarkWords, useSectionMarks } from "@/components/submissions/section-marks";
import { useState, useEffect, use, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import type { Comment, ImageVerificationFeedback, Submission } from "@/lib/submissions/draft-page-types";
import type { ComponentProps } from "react";
import { useUser, usePermission } from "@/contexts/user-context";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  ArrowLeft,
  Send,
  CheckCircle,
  XCircle,
  RotateCcw,
  Undo2,
  MessageSquare,
  Loader2,
  Plus,
  AlertCircle,
  Archive,
  Users,
  BookOpen,
  FileText,
  GraduationCap,
  Building,
  Target,
  ClipboardList,
  AlertTriangle,
} from "lucide-react";
import {
  RECALL_LABEL,
  REQUEST_REVISION_LABEL,
  returnActionLabel,
  requestRevisionLabel,
  TOTAL_PHASES,
  approveActionLabel,
  phaseHeading,
} from "@/lib/submissions/phases";
import { COORDINATOR_SUBMIT_NOTE } from "@/lib/submissions/workflow";
import { PageHeader } from "@/components/shared/page-header";
import { formatDate, formatTime } from "@/lib/dates/format";
import { StatusBadge } from "@/components/shared/status-badge";
import { JourneyStrip } from "@/components/submissions/journey-strip";
import {
  ProgrammeRail,
  RailGroup,
  WIDE_TABLE_SECTIONS,
  readRailPreferences,
  saveRailPreferences,
} from "@/components/submissions/programme-rail";
import { LateReopen, tomorrowInLagos } from "@/components/submissions/late-reopen";
import { EmptyState } from "@/components/shared/states";
import { cn } from "@/lib/utils";
import {
  GRACE_OVERRIDE_REASON_LENGTH,
  GRACE_SUBMISSION_REQUIRED,
} from "@/lib/grace-config";
import { UNIVERSITY_MINIMUM_CGPA } from "@/lib/submissions/cgpa-rule";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirmDelete } from "@/components/shared/typed-delete-dialog";
import { ProgrammeCountdown } from "@/components/calendar/countdown";
import { CommentsList } from "@/components/submissions/comments-list";
import { blankRevisionItem, revisionItemsReady, type RevisionItemDraft } from "@/lib/submissions/revision-item-draft";
import type { UploadedMinutes } from "@/components/submissions/school-board-fields";
import { COPYABLE_SECTIONS } from "@/lib/submissions/copy-section";
import { SaveStatus } from "@/components/shared/save-status";
import { useOnline } from "@/hooks/use-online";
import { changedSince, conflictSnapshot } from "@/lib/submissions/edit-conflicts";
import type { LeaderRole, Leaders } from "@/lib/leaders";
import { CarriedTextProvider } from "@/components/submissions/carried-text";
import { SiwesAnswerLine, SiwesQuestion } from "@/components/submissions/siwes-question";


// U4 and S3: the section editors load when a section opens, so the page
// shows quickly on a slow connection.
const SectionLoading = () => <div className="h-40 animate-pulse rounded-lg border bg-muted/40" aria-hidden="true" />;
const StaffTable = dynamic(() => import("@/components/forms/staff-table").then((m) => m.StaffTable), { loading: SectionLoading });
const CourseTable = dynamic(() => import("@/components/forms/course-table").then((m) => m.CourseTable), { loading: SectionLoading });
const CourseDescriptionForm = dynamic(
  () => import("@/components/forms/course-description-form").then((m) => m.CourseDescriptionForm),
  { loading: SectionLoading },
);
const BulletinPreview = dynamic(() => import("@/components/preview/bulletin-preview").then((m) => m.BulletinPreview));
type BulletinPreviewProps = ComponentProps<typeof import("@/components/preview/bulletin-preview").BulletinPreview>;
const AiHelper = dynamic(() => import("@/components/submissions/ai-helper").then((m) => m.AiHelper));
const LecturerAssignments = dynamic(() => import("@/components/courses/lecturer-assignments").then((m) => m.LecturerAssignments));
// S3 (November 30): panels for later phases and occasional actions load when they show,
// so a Head drafting in Departmental Drafting downloads less.
const RevisionItemsList = dynamic(() => import("@/components/submissions/revision-items-list").then((m) => m.RevisionItemsList));
const SchoolBoardFields = dynamic(() => import("@/components/submissions/school-board-fields").then((m) => m.SchoolBoardFields));
const LateReturnControl = dynamic(() => import("@/components/submissions/late-return-control").then((m) => m.LateReturnControl));
const ChangesSinceReturn = dynamic(() => import("@/components/submissions/changes-since-return").then((m) => m.ChangesSinceReturn));
const VettingPanel = dynamic(() => import("@/components/vetting/vetting-panel").then((m) => m.VettingPanel));
const FinalSignOff = dynamic(() => import("@/components/submissions/final-sign-off").then((m) => m.FinalSignOff));
const ObservationsPanel = dynamic(() => import("@/components/vetting/observations-panel").then((m) => m.ObservationsPanel));
const EarlyAdviceNotes = dynamic(() => import("@/components/vetting/early-advice-notes").then((m) => m.EarlyAdviceNotes));
const CopySection = dynamic(() => import("@/components/submissions/copy-section").then((m) => m.CopySection));
const RevisionItemsEditor = dynamic(() => import("@/components/submissions/revision-items-editor").then((m) => m.RevisionItemsEditor));
// S3: the draft's own sections load when they open.
const DeansHodsSection = dynamic(() => import("@/components/submissions/sections/deans-hods-section").then((m) => m.DeansHodsSection), { loading: SectionLoading });
const OverviewSection = dynamic(() => import("@/components/submissions/sections/overview-section").then((m) => m.OverviewSection), { loading: SectionLoading });
const AdmissionSection = dynamic(() => import("@/components/submissions/sections/admission-section").then((m) => m.AdmissionSection), { loading: SectionLoading });
const GraduationSection = dynamic(() => import("@/components/submissions/sections/graduation-section").then((m) => m.GraduationSection), { loading: SectionLoading });
const RegulationsSection = dynamic(() => import("@/components/submissions/sections/regulations-section").then((m) => m.RegulationsSection), { loading: SectionLoading });
const ReadinessPanel = dynamic(() => import("@/components/submissions/readiness-panel").then((m) => m.ReadinessPanel), {
  loading: () => <div className="h-12 animate-pulse rounded-lg border bg-muted/40" aria-hidden="true" />,
});

// Updated section structure based on template
const sections = [
  {
    key: "deans_hods",
    title: "Deans & HODs",
    icon: Users,
    description: "Profiles of the Dean and Head of Department",
  },
  {
    key: "staff",
    title: "Staff Directory",
    icon: Users,
    description: "Academic, Adjunct Academic, and Non-Academic Staff",
  },
  {
    key: "overview",
    title: "Programme Overview",
    icon: Building,
    description: "Philosophy, Objectives, Unique Features",
  },
  {
    key: "admission",
    title: "Admission Requirements",
    icon: GraduationCap,
    description: "UTME, Direct Entry, Transfer requirements",
  },
  {
    key: "graduation",
    title: "Graduation Requirements",
    icon: Target,
    description: "Credit units, minimum CGPA",
  },
  {
    key: "courses",
    title: "Course Structure",
    icon: BookOpen,
    description: "Courses by level with lecturers",
  },
  {
    key: "descriptions",
    title: "Course Details",
    icon: FileText,
    description: "Learning outcomes and content",
  },
  {
    key: "regulations",
    title: "Regulations & Changes",
    icon: ClipboardList,
    description: "Programme regulations, summary of changes",
  },
];

export default function SubmissionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { currentUser } = useUser();
  const { hasPermission } = usePermission();

  const [submission, setSubmission] = useState<Submission | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  // T1: "?section=courses" opens the draft on that section (links from My desk).
  const searchParams = useSearchParams();
  const requestedSection = searchParams.get("section");
  const firstSection =
    requestedSection && sections.some((section) => section.key === requestedSection)
      ? requestedSection
      : "deans_hods";
  const [activeSection, setActiveSectionState] = useState(firstSection);
  // Sections opened so far; their editors stay mounted once visited.
  const [visitedSections, setVisitedSections] = useState<Set<string>>(
    () => new Set([firstSection]),
  );
  const setActiveSection = (key: string) => {
    setActiveSectionState(key);
    setVisitedSections((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  };

  // These sections have their own Save button inside the section.
  const sectionSavesSeparately = ["staff", "courses", "descriptions"].includes(activeSection);
  // Stage 4: the right-hand rail. On the wide-table sections (Staff Directory, Course Structure)
  // it starts tucked away so the tables keep their width; the person's choice for those sections
  // and for the others is remembered in this browser.
  const railForWideTable = WIDE_TABLE_SECTIONS.has(activeSection);
  const [railPreferences, setRailPreferences] = useState(readRailPreferences);
  const railOpen = railForWideTable ? railPreferences.wide : railPreferences.normal;
  const toggleRail = () => {
    const next = { ...railPreferences, [railForWideTable ? "wide" : "normal"]: !railOpen };
    setRailPreferences(next);
    saveRailPreferences(next);
  };
  // S2: once the programme is open, load the staff directory and the course
  // structure in the background, so a first visit to them is instant too.
  // (Course Details loads on its first visit: opening it starts GRACE checks.)
  const programmeLoaded = Boolean(submission);
  useEffect(() => {
    if (!programmeLoaded) return;
    const timer = window.setTimeout(() => {
      setVisitedSections((prev) => (prev.has("staff") && prev.has("courses") ? prev : new Set([...prev, "staff", "courses"])));
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [programmeLoaded]);
  const [hasChanges, setHasChanges] = useState(false);
  // Q7: one DELETE box for removing photos and written items on this page.
  const { confirmDelete, dialog: deleteDialog } = useConfirmDelete();
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  // Form state for structured sections
  const [deanImageUrl, setDeanImageUrl] = useState("");
  const [hodImageUrl, setHodImageUrl] = useState("");
  // E4: the Dean and Head as the school and department records keep them.
  const [leaders, setLeaders] = useState<Leaders | null>(null);
  const leadersRef = useRef<Leaders | null>(null);
  const [leaderPlaces, setLeaderPlaces] = useState<{ school: string; department: string } | null>(null);
  // DAP, December 3, 2026: who may change the Dean's and the Head's records.
  const [leaderCanEdit, setLeaderCanEdit] = useState<{ dean: boolean; hod: boolean }>({ dean: false, hod: false });
  const applyLeaders = useCallback((next: Leaders) => {
    leadersRef.current = next;
    setLeaders(next);
    setDeanImageUrl(next.dean.imageUrl ?? "");
    setHodImageUrl(next.hod.imageUrl ?? "");
  }, []);
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    fetch(`/api/submissions/${id}/leaders`)
      .then(async (res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        applyLeaders(data.leaders);
        setLeaderPlaces({ school: data.school, department: data.department });
        if (data.canEdit) setLeaderCanEdit(data.canEdit);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [id, applyLeaders]);
  const saveLeaderPhoto = useCallback(
    async (role: LeaderRole, imageUrl: string | null) => {
      const res = await fetch(`/api/submissions/${id}/leaders`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, imageUrl }),
      }).catch(() => null);
      const body = res ? await res.json().catch(() => ({})) : {};
      if (res?.ok) applyLeaders(body.leaders);
      else toast.error("Couldn't save the photo", { description: body.error ?? "Check your connection and try again." });
    },
    [id, applyLeaders],
  );
  const [philosophy, setPhilosophy] = useState("");
  const [mission, setMission] = useState("");
  const [vision, setVision] = useState("");
  const [objectives, setObjectives] = useState<string[]>([""]);
  const [uniqueFeatures, setUniqueFeatures] = useState<string[]>([""]);
  const [employability, setEmployability] = useState<string[]>([""]);
  const [utmeRequirements, setUtmeRequirements] = useState("");
  const [directEntryRequirements, setDirectEntryRequirements] = useState("");
  const [transferRequirements, setTransferRequirements] = useState("");
  const [minimumDuration, setMinimumDuration] = useState("");
  const [graduationRequirements, setGraduationRequirements] = useState("");
  const [minimumCGPA, setMinimumCGPA] = useState<number>(UNIVERSITY_MINIMUM_CGPA);
  // DAP, December 3, 2026: no assumed total; the Head states it (V1 compares it with the Course Structure).
  const [totalUnits, setTotalUnits] = useState<number | null>(null);
  const [regulations, setRegulations] = useState("");
  const [summaryOfChanges, setSummaryOfChanges] = useState("");
  // E3: a drafted Summary of Changes reloads the editor with it.
  const [summaryVersion, setSummaryVersion] = useState(0);
  // H7: text accepted from the AI helper reloads the regulations editor.
  const [regulationsVersion, setRegulationsVersion] = useState(0);

  // GRACE compliance check state
  const [graceCheckingPhilosophy, setGraceCheckingPhilosophy] = useState(false);
  const [gracePhilosophyResult, setGracePhilosophyResult] = useState<{
    scores: Record<string, number>;
    pillarSummaries?: Record<string, string>;
    explanation: string;
    recommendation: string;
    passed: boolean;
    suggestedContent?: string;
  } | null>(null);
  const [gracePhilosophyError, setGracePhilosophyError] = useState<string | null>(
    null,
  );

  // Review decision dialog (approve / send back) and submit blockers dialog
  const [reviewAction, setReviewAction] = useState<
    "APPROVE" | "REJECT" | "RETURN" | null
  >(null);
  const [reviewRemarks, setReviewRemarks] = useState("");
  // Evidence some phases need to close, e.g. the Senate minute reference
  const [reviewReference, setReviewReference] = useState("");
  // D6: the School Board meeting date and minutes behind a Dean's approval
  const [meetingDate, setMeetingDate] = useState("");
  const [minutes, setMinutes] = useState<UploadedMinutes | null>(null);
  // D7: the revision items a Dean returns a programme with
  const [revisionItems, setRevisionItems] = useState<RevisionItemDraft[]>([blankRevisionItem()]);
  // Stage 3: at Consolidation the officer may choose when the items are due back.
  const [sendBackDue, setSendBackDue] = useState("");
  const [tomorrowKey] = useState(() => tomorrowInLagos());
  // Approving past GRACE results that haven't passed (allowed roles only)
  const [graceOverrideOn, setGraceOverrideOn] = useState(false);
  const [graceOverrideReason, setGraceOverrideReason] = useState("");
  // D4: acting on a phase you don't own needs a written reason.
  const [phaseOverrideReason, setPhaseOverrideReason] = useState("");
  // R5: approving for Senate without the final sign-off needs a reason.
  const [signOffReason, setSignOffReason] = useState("");
  const [submitOverrideOpen, setSubmitOverrideOpen] = useState(false);
  // Decision 5 (December 2, 2026): under 70% national, the Head says why before it goes to the Dean.
  const [shareReasonPrompt, setShareReasonPrompt] = useState<string | null>(null);
  const [shareReason, setShareReason] = useState("");
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [submitBlockers, setSubmitBlockers] = useState<string[] | null>(null);

  // Comments state
  const [newComment, setNewComment] = useState("");
  const [commentType, setCommentType] = useState<string>("SUGGESTION");
  const [isAddingComment, setIsAddingComment] = useState(false);

  // Auto-save state (G3: one way to save; U2: never lost)
  const [autoSaveStatus, setAutoSaveStatus] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const online = useOnline();
  // A failed or offline save is tried again: when the connection returns, and every 15 seconds.
  const [retryTick, setRetryTick] = useState(0);
  // G3: what this page last saw on the server, field by field.
  const snapshotRef = useRef<Record<string, string> | null>(null);
  const [conflict, setConflict] = useState<{ labels: string[]; by: string | null; at: string | null } | null>(null);
  useEffect(() => {
    const retry = () => setRetryTick((value) => value + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  useEffect(() => {
    if (autoSaveStatus !== "error" || conflict) return;
    const timer = window.setTimeout(() => setRetryTick((value) => value + 1), 15_000);
    return () => window.clearTimeout(timer);
  }, [autoSaveStatus, conflict, retryTick]);
  // G4: the section list's marks, refreshed after a save, when comments
  // change, and on moving to another section.
  // G1: remember the last section opened, for "Continue where you stopped".
  useEffect(() => {
    if (!currentUser || !submission) return;
    rememberLastPlace(currentUser.id, {
      submissionId: id,
      programme: submission.programme.name,
      section: activeSection,
      sectionTitle: sections.find((section) => section.key === activeSection)?.title ?? activeSection,
      at: new Date().toISOString(),
    });
  }, [currentUser, submission, id, activeSection]);
  const sectionMarks = useSectionMarks(
    id,
    `${lastSavedAt?.getTime() ?? 0}:${submission?.comments.filter((c) => c.status === "OPEN").length ?? 0}:${activeSection}`,
  );
  const autoSaveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const deanFileRef = useRef<HTMLInputElement>(null);
  const hodFileRef = useRef<HTMLInputElement>(null);
  const [uploadingDean, setUploadingDean] = useState(false);
  const [uploadingHod, setUploadingHod] = useState(false);
  const [imageVerificationFeedback, setImageVerificationFeedback] =
    useState<ImageVerificationFeedback | null>(null);

  const isAssignedSubmission =
    !currentUser ||
    (currentUser.role === "HOD" &&
      submission?.programme.department.id === currentUser.departmentId) ||
    (currentUser.role === "PROGRAMME_COORDINATOR" &&
      !!submission?.programme.id &&
      currentUser.programmeIds.includes(submission.programme.id)) ||
    !["HOD", "PROGRAMME_COORDINATOR"].includes(currentUser.role);

  const submissionsBackHref = "/submissions";

  // The server decides from the phase owners, the person's unit (or their
  // read-only browsing) and who cleared the last gate.
  const workflowActions = submission?.workflow?.actions ?? [];
  const requiredEvidence = submission?.workflow?.requiredEvidence ?? null;
  // GRACE results that stop Approve, and whether this person may override them
  const graceGate = submission?.workflow?.graceGate ?? null;
  const approvingWithOverride = Boolean(graceGate?.canOverride && graceOverrideOn);
  const graceOverrideReasonOk =
    graceOverrideReason.trim().length >= GRACE_OVERRIDE_REASON_LENGTH.min &&
    graceOverrideReason.trim().length <= GRACE_OVERRIDE_REASON_LENGTH.max;
  const approvalStoppedByGrace =
    Boolean(graceGate?.blocked) && !(approvingWithOverride && graceOverrideReasonOk);
  const canEdit = Boolean(currentUser && submission?.workflow?.canEdit);
  // DAP, December 2, 2026: the SIWES answer, kept on the page once given.
  const setOffersSiwes = (offersSiwes: boolean) =>
    setSubmission((current) => (current ? { ...current, offersSiwes } : current));
  const canComment =
    (hasPermission("comment:submission") || hasPermission("review:submission")) &&
    isAssignedSubmission;
  const canSubmit = workflowActions.includes("SUBMIT");
  const phaseOverride = submission?.workflow?.override ?? null;
  const phaseOverrideReasonOk =
    !phaseOverride || phaseOverrideReason.trim().length >= phaseOverride.minLength;
  const signOffGate = submission?.workflow?.signOff?.missing.length ? submission.workflow.signOff : null;
  const signOffReasonOk = !signOffGate || signOffReason.trim().length >= signOffGate.minLength;
  // F0: Submit stays off, with the reason shown, until submissions open.
  const submitClosed = submission?.workflow?.submitClosed ?? null;
  const canApprove = workflowActions.includes("APPROVE");
  const canReturn = workflowActions.includes("RETURN");
  const schoolBoardApproval = Boolean(submission?.workflow?.schoolBoard);
  const returnRules = submission?.workflow?.returnRules ?? null;
  const requestRules = submission?.workflow?.requestRules ?? null;
  // D7 and N2: a Dean's return, and Academic Planning's Request revision,
  // carry revision items.
  const returningWithItems =
    (reviewAction === "RETURN" && Boolean(returnRules)) || (reviewAction === "REJECT" && Boolean(requestRules));
  const canReject = workflowActions.includes("REJECT");
  // D5: the department can take it back until the Dean opens it.
  const canRecall = workflowActions.includes("RECALL");
  const submitActionLabel =
    submission?.currentPhase === 1
      ? "Submit to School"
      : submission?.currentPhase === 2
        ? "Resubmit to DAP Vetting"
        : submission?.currentPhase === 4
          ? "Resubmit to Academic Planning"
          : "Resubmit revision";
  // Q6: buttons say what they do.
  const returnLabel = returnActionLabel(submission?.currentPhase);

  // Puts freshly loaded submission data (or a local unsaved draft) into the form.
  const applySubmissionData = useCallback((data: Submission) => {
    setSubmission(data);

    // Try restoring from localStorage draft first (crash recovery)
    let draft: Record<string, any> | null = null;
    try {
      const raw = localStorage.getItem(`submission-draft-${id}`);
      if (raw) draft = JSON.parse(raw);
    } catch { /* corrupt data – ignore */ }

    const src = draft || data.content || {};
    snapshotRef.current = conflictSnapshot(data.content ?? null);

    // E4: the school's and department's records come first.
    setDeanImageUrl(leadersRef.current?.dean.imageUrl || src.programmeInfo?.deanImageUrl || data.content?.programmeInfo?.deanImageUrl || "");
    setHodImageUrl(leadersRef.current?.hod.imageUrl || src.programmeInfo?.hodImageUrl || data.content?.programmeInfo?.hodImageUrl || "");
    setPhilosophy(src.philosophy ?? data.content?.philosophy ?? "");
    setMission(src.mission ?? data.content?.mission ?? "");
    setVision(src.vision ?? data.content?.vision ?? "");
    setObjectives(
      (src.objectives?.length ? src.objectives : null) ??
      (data.content?.objectives?.length ? data.content.objectives : [""])
    );
    setUniqueFeatures(
      (src.uniqueFeatures?.length ? src.uniqueFeatures : null) ??
      (data.content?.uniqueFeatures?.length ? data.content.uniqueFeatures : [""])
    );
    setEmployability(
      Array.isArray(src.employability) ? src.employability :
        Array.isArray(data.content?.employability) ? data.content.employability :
          data.content?.employability ? [data.content.employability] : [""]
    );
    setUtmeRequirements(src.utmeRequirements ?? data.content?.utmeRequirements ?? "");
    setDirectEntryRequirements(src.directEntryRequirements ?? data.content?.directEntryRequirements ?? "");
    setTransferRequirements(src.transferRequirements ?? data.content?.transferRequirements ?? "");
    setMinimumDuration(src.minimumDuration ?? data.content?.minimumDuration ?? "");
    setGraduationRequirements(src.graduationRequirements ?? data.content?.graduationRequirements ?? "");
    setMinimumCGPA(src.minimumCGPA ?? data.content?.minimumCGPA ?? UNIVERSITY_MINIMUM_CGPA);
    setTotalUnits(src.totalUnits ?? data.content?.totalUnits ?? null);
    setRegulations(src.sectionF?.content ?? data.content?.sectionF?.content ?? "");
    setSummaryOfChanges(src.sectionG?.content ?? data.content?.sectionG?.content ?? "");

    if (src.philosophyGrace || data.content?.philosophyGrace) {
      setGracePhilosophyResult(src.philosophyGrace ?? data.content?.philosophyGrace);
    }

    if (draft) {
      setHasChanges(true);
      toast.info("Restored unsaved changes from your last session");
    }
  }, [id]);

  // Reload after an action (save, review decision).
  const fetchSubmission = useCallback(async () => {
    try {
      const response = await fetch(`/api/submissions/${id}`);
      if (response.ok) applySubmissionData(await response.json());
    } catch (err) {
      console.error("Failed to fetch submission:", err);
    }
  }, [id, applySubmissionData]);

  // First load.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/submissions/${id}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Submission | null) => {
        if (!cancelled && data) applySubmissionData(data);
      })
      .catch((err) => console.error("Failed to fetch submission:", err))
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, applySubmissionData]);

  // Word count helper
  const getWordCount = (text: string) => {
    return text.trim().split(/\s+/).filter(Boolean).length;
  };

  const uploadRoleImage = async (role: "dean" | "hod", file: File) => {
    if (!submission) return;
    const setUploading = role === "dean" ? setUploadingDean : setUploadingHod;
    const setUrl = role === "dean" ? setDeanImageUrl : setHodImageUrl;

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("image", file);
      formData.append("role", role);

      const res = await fetch(`/api/submissions/${id}/image`, {
        method: "POST",
        body: formData,
      });

      if (res.ok) {
        const data = await res.json();
        setUrl(data.imageUrl);
        // E4: one photo, on the school's or department's record, for every programme there.
        void saveLeaderPhoto(role, data.imageUrl);
        setImageVerificationFeedback({
          role,
          status: "success",
          message:
            data.message ||
            `${role === "dean" ? "Dean" : "HOD"} photo passed verification and was uploaded successfully.`,
        });
        toast.success(`${role === "dean" ? "Dean" : "HOD"} photo uploaded`);
      } else {
        const err = await res.json();
        setImageVerificationFeedback({
          role,
          status: "error",
          message:
            err.error ||
            `${role === "dean" ? "Dean" : "HOD"} photo failed verification. Please use a clearer professional passport-style image and try again.`,
        });
        toast.error(err.error || "Upload failed");
      }
    } catch {
      setImageVerificationFeedback({
        role,
        status: "error",
        message:
          "Image upload failed due to a network or server issue. Please try again.",
      });
      toast.error("Failed to upload image");
    } finally {
      setUploading(false);
    }
  };

  const philosophyWordCount = getWordCount(philosophy);
  const isPhilosophyValid =
    philosophyWordCount >= 150 && philosophyWordCount <= 250;

  const buildContentPayload = useCallback(() => ({
    // DAP, December 3, 2026: the Dean's and Head's photos live only on the
    // school's and department's records, so the draft's old copies are dropped.
    programmeInfo: Object.fromEntries(
      Object.entries((submission?.content?.programmeInfo ?? {}) as Record<string, unknown>).filter(([key]) => key !== "deanImageUrl" && key !== "hodImageUrl"),
    ),
    philosophy,
    philosophyGracePass: gracePhilosophyResult?.passed || false,
    philosophyGrace: gracePhilosophyResult || null,
    mission,
    vision,
    objectives: objectives.filter((o) => o.trim()),
    uniqueFeatures: uniqueFeatures.filter((f) => f.trim()),
    employability,
    utmeRequirements,
    directEntryRequirements,
    transferRequirements,
    minimumDuration,
    graduationRequirements,
    minimumCGPA,
    totalUnits,
    sectionF: { content: regulations },
    sectionG: { content: summaryOfChanges },
  }), [
    submission?.content?.programmeInfo,
    philosophy, gracePhilosophyResult,
    mission, vision, objectives, uniqueFeatures, employability,
    utmeRequirements, directEntryRequirements, transferRequirements,
    minimumDuration, graduationRequirements, minimumCGPA, totalUnits,
    regulations, summaryOfChanges,
  ]);

  // Persist draft to localStorage as a crash-recovery backup
  useEffect(() => {
    if (!hasChanges || !canEdit || !submission) return;
    try {
      localStorage.setItem(
        `submission-draft-${id}`,
        JSON.stringify(buildContentPayload()),
      );
    } catch { /* quota exceeded – non-critical */ }
  }, [hasChanges, canEdit, submission, id, buildContentPayload]);

  // Auto-save effect - debounced save after 3 seconds of no changes
  useEffect(() => {
    if (!hasChanges || !canEdit || !submission || conflict) return;
    // U2: offline, the change waits on this device (the backup above).
    if (!navigator.onLine) return;

    if (autoSaveTimeoutRef.current) {
      clearTimeout(autoSaveTimeoutRef.current);
    }

    autoSaveTimeoutRef.current = setTimeout(async () => {
      setAutoSaveStatus("saving");
      try {
        const contentToSave = buildContentPayload();
        const previous = snapshotRef.current ? changedSince(contentToSave, snapshotRef.current) : undefined;

        const response = await fetch(`/api/submissions/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: contentToSave, previous }),
        });

        if (response.ok) {
          setHasChanges(false);
          setAutoSaveStatus("saved");
          setLastSavedAt(new Date());
          snapshotRef.current = conflictSnapshot(contentToSave);
          setSubmission((prev) =>
            prev ? { ...prev, content: { ...prev.content, ...contentToSave } } : prev,
          );
          localStorage.removeItem(`submission-draft-${id}`);
        } else {
          const refusal = await response.json().catch(() => ({}));
          if (refusal.code === "EDIT_CONFLICT") setConflict({ labels: refusal.labels ?? [], by: refusal.by ?? null, at: refusal.at ?? null });
          setAutoSaveStatus("error");
        }
      } catch (err) {
        console.error("Auto-save failed:", err);
        setAutoSaveStatus("error");
      }
    }, 3000);

    return () => {
      if (autoSaveTimeoutRef.current) {
        clearTimeout(autoSaveTimeoutRef.current);
      }
    };
  }, [hasChanges, canEdit, submission, id, buildContentPayload, conflict, retryTick]);

  // H7: a suggestion the person chose to use goes into its field, then saves as usual.
  const applyHelperText = (field: string, text: string) => {
    const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
    const setters: Record<string, (value: string) => void> = {
      philosophy: setPhilosophy,
      mission: setMission,
      vision: setVision,
      utmeRequirements: setUtmeRequirements,
      directEntryRequirements: setDirectEntryRequirements,
      transferRequirements: setTransferRequirements,
      graduationRequirements: setGraduationRequirements,
    };
    if (setters[field]) setters[field](text);
    else if (field === "objectives") setObjectives(lines.length ? lines : [""]);
    else if (field === "uniqueFeatures") setUniqueFeatures(lines.length ? lines : [""]);
    else if (field === "employability") setEmployability(lines.length ? lines : [""]);
    else if (field === "regulations") {
      setRegulations(lines.map((line) => `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`).join(""));
      setRegulationsVersion((value) => value + 1);
    } else return;
    setHasChanges(true);
  };

  const handleSave = async (force = false): Promise<boolean> => {
    if (!submission) return false;
    setIsSaving(true);

    try {
      const contentToSave = buildContentPayload();
      const previous = snapshotRef.current ? changedSince(contentToSave, snapshotRef.current) : undefined;

      const response = await fetch(`/api/submissions/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: contentToSave, previous, ...(force && { force: true }) }),
      });

      if (response.ok) {
        setHasChanges(false);
        setAutoSaveStatus("saved");
        setLastSavedAt(new Date());
        snapshotRef.current = conflictSnapshot(contentToSave);
        setConflict(null);
        setSubmission((prev) =>
          prev ? { ...prev, content: { ...prev.content, ...contentToSave } } : prev,
        );
        localStorage.removeItem(`submission-draft-${id}`);
        return true;
      } else {
        const refusal = await response.json().catch(() => ({}));
        if (refusal.code === "EDIT_CONFLICT") {
          setConflict({ labels: refusal.labels ?? [], by: refusal.by ?? null, at: refusal.at ?? null });
        } else {
          toast.error("Your changes couldn't be saved yet", { description: refusal.error ?? "They are kept on this device." });
        }
        return false;
      }
    } catch (err) {
      console.error("Failed to save:", err);
      toast.error("Your changes couldn't be saved yet", { description: "They are kept on this device." });
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleTransition = async (action: string, remarks: string | null = null) => {
    if (!submission || !currentUser) return;

    // Flush pending saves before transition
    if (hasChanges && canEdit) {
      if (autoSaveTimeoutRef.current) {
        clearTimeout(autoSaveTimeoutRef.current);
      }
      const saved = await handleSave();
      if (!saved) {
        toast.error("Please save your changes before continuing");
        return;
      }
    }

    // Validate before submission
    if (action === "SUBMIT") {
      const errors: string[] = [];
      if (!isPhilosophyValid) {
        errors.push("Philosophy must be 150-250 words");
      }
      if (!minimumDuration) {
        errors.push("Programme duration must be selected (4-6 years)");
      }
      // GRACE remains available as guidance, but can be made advisory while
      // the service is unavailable during the current review exercise.
      if (GRACE_SUBMISSION_REQUIRED && !gracePhilosophyResult?.passed) {
        errors.push("Programme philosophy must pass GRACE compliance check");
      }
      // Course descriptions are always required. GRACE compliance is only a
      // submission blocker when the deployment enables the gate.
      try {
        const coursesRes = await fetch(
          `/api/courses?submissionId=${submission.id}`,
        );
        if (coursesRes.ok) {
          const courses = await coursesRes.json();
          if (GRACE_SUBMISSION_REQUIRED) {
            const failedCourses = courses.filter(
              (c: {
                description?: { gracePass?: boolean; courseContent?: string };
                code: string;
              }) => c.description?.courseContent && !c.description?.gracePass,
            );
            if (failedCourses.length > 0) {
              const codes = failedCourses
                .map((c: { code: string }) => c.code)
                .join(", ");
              errors.push(`Course descriptions not GRACE compliant: ${codes}`);
            }
          }
          const missingDesc = courses.filter(
            (c: { description?: { courseContent?: string } }) =>
              !c.description?.courseContent,
          );
          if (missingDesc.length > 0) {
            const codes = missingDesc
              .map((c: { code: string }) => c.code)
              .join(", ");
            errors.push(`Course descriptions missing: ${codes}`);
          }
        }
      } catch {
        errors.push("Could not verify the required course descriptions");
      }
      if (validationErrors.length > 0) {
        errors.push(...validationErrors);
      }
      if (errors.length > 0) {
        setSubmitBlockers(errors);
        return;
      }
    }

    const withItems =
      (action === "RETURN" && Boolean(submission.workflow?.returnRules)) ||
      (action === "REJECT" && Boolean(submission.workflow?.requestRules));
    if ((action === "REJECT" || action === "RETURN") && !withItems && !remarks?.trim()) return;

    setIsTransitioning(true);
    try {
      const response = await fetch(`/api/submissions/${id}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          remarks,
          ...(action === "APPROVE" &&
            requiredEvidence && { reference: reviewReference.trim() }),
          ...(action === "APPROVE" &&
            submission.workflow?.schoolBoard && {
              meetingDate,
              minutesFileKey: minutes?.key ?? null,
            }),
          ...(withItems && { revisionItems }),
          ...(action === "REJECT" && submission.currentPhase === 5 && sendBackDue && { dueDate: sendBackDue }),
          ...(action === "APPROVE" &&
            graceGate?.blocked &&
            approvingWithOverride && {
              graceOverride: { reason: graceOverrideReason.trim() },
            }),
          ...(phaseOverride && { override: { reason: phaseOverrideReason.trim() } }),
          ...(action === "APPROVE" && signOffGate && { signOffOverride: { reason: signOffReason.trim() } }),
          ...(action === "SUBMIT" && shareReason.trim() && { nationalShareReason: shareReason.trim() }),
        }),
      });

      if (response.ok) {
        const messages: Record<string, string> = {
          SUBMIT:
            submission.currentPhase === 1
              ? "Sent to the School Board"
              : submission.currentPhase === 2
                ? "Sent to DAP Vetting"
                : "Revision resubmitted",
          APPROVE: `Done: ${approveActionLabel(submission.currentPhase).replace(/^Approve/, "approved")}`,
          REJECT: "Revision requested from the department",
          RETURN: withItems
            ? `Returned to the department with ${revisionItems.length} revision item${revisionItems.length === 1 ? "" : "s"}`
            : "Returned to the previous phase for changes",
          RECALL: "Recalled from the Dean. It's a draft again; submit it when it's ready.",
        };
        toast.success(messages[action] || "Action completed");
        setReviewAction(null);
        setReviewRemarks("");
        setReviewReference("");
        setMeetingDate("");
        setMinutes(null);
        setRevisionItems([blankRevisionItem()]);
        setGraceOverrideOn(false);
        setGraceOverrideReason("");
        fetchSubmission();
      } else {
        const data = await response.json().catch(() => ({}));
        if (data.code === "NATIONAL_SHARE_REASON_REQUIRED") {
          setShareReasonPrompt(data.error ?? "Say why the programme is under 70% national.");
          return;
        }
        if (
          typeof data.code === "string" &&
          data.code.startsWith("GRACE_") &&
          action === "APPROVE"
        ) {
          // The approve dialog lists what hasn't passed; refresh it.
          fetchSubmission();
        } else if (Array.isArray(data.issues) && data.issues.length > 0) {
          setSubmitBlockers(data.issues);
        }
        toast.error(data.error || "Failed to complete action");
      }
    } catch (err) {
      console.error("Failed to transition:", err);
      toast.error("Failed to complete action");
    } finally {
      setIsTransitioning(false);
    }
  };

  const openReview = (action: "APPROVE" | "REJECT" | "RETURN") => {
    setReviewRemarks("");
    setReviewReference("");
    setMeetingDate("");
    setMinutes(null);
    setRevisionItems([blankRevisionItem(activeSection)]);
    setGraceOverrideOn(false);
    setGraceOverrideReason("");
    setPhaseOverrideReason("");
    setSignOffReason("");
    setReviewAction(action);
  };

  const graceCheckAbortRef = useRef<AbortController | null>(null);

  const checkPhilosophyGrace = async () => {
    if (!philosophy.trim() || !submission) return;

    if (graceCheckAbortRef.current) {
      graceCheckAbortRef.current.abort();
    }
    const controller = new AbortController();
    graceCheckAbortRef.current = controller;

    setGraceCheckingPhilosophy(true);
    setGracePhilosophyResult(null);
    setGracePhilosophyError(null);

    try {
      const res = await fetch("/api/grace-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "philosophy",
          submissionId: submission.id,
          title: `${submission.programme.name} - Programme Philosophy`,
          content: philosophy,
        }),
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (res.ok) {
        const result = await res.json();
        setGracePhilosophyResult(result);
      } else {
        const error = (await res.json().catch(() => null)) as
          | { error?: string }
          | null;
        setGracePhilosophyError(
          error?.error || "The GRACE service could not complete the check.",
        );
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setGracePhilosophyError(
        "Could not reach the GRACE compliance service. Please try again later.",
      );
    } finally {
      if (!controller.signal.aborted) {
        setGraceCheckingPhilosophy(false);
        setHasChanges(true);
      }
    }
  };

  const applyPhilosophyGraceSuggestion = (content: string) => {
    setPhilosophy(content);
    setGracePhilosophyResult(null);
    setGracePhilosophyError(null);
    setHasChanges(true);
    toast.success("Corrected philosophy applied", {
      description: "Review it, make any edits you need, then run GRACE again.",
    });
  };

  const handleAddComment = async () => {
    if (!newComment.trim() || !currentUser) return;
    setIsAddingComment(true);

    try {
      const response = await fetch(`/api/submissions/${id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: newComment,
          section: activeSection,
          type: commentType,
        }),
      });

      if (response.ok) {
        const created = await response.json();
        setSubmission((prev) =>
          prev ? { ...prev, comments: [...prev.comments, created] } : prev,
        );
        setNewComment("");
      }
    } catch (err) {
      console.error("Failed to add comment:", err);
    } finally {
      setIsAddingComment(false);
    }
  };

  // N2: mark a revision item fixed, or (the reviewer) verify or reopen it.
  const handleRevisionAction = async (itemId: string, action: "fixed" | "verify" | "reopen", note?: string) => {
    try {
      const response = await fetch(`/api/submissions/${id}/revision-items/${itemId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error("Couldn't update the item", { description: body.error ?? "Please try again." });
        return;
      }
      toast.success(action === "fixed" ? "Marked fixed." : action === "verify" ? "Verified." : "Reopened; the department sees your note.");
      fetchSubmission();
    } catch (err) {
      console.error("Failed to update a revision item:", err);
    }
  };

  const handleResolveComment = async (
    commentId: string,
    currentStatus: string,
  ) => {
    const newStatus = currentStatus === "OPEN" ? "RESOLVED" : "OPEN";
    try {
      const response = await fetch(
        `/api/submissions/${id}/comments/${commentId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: newStatus }),
        },
      );

      if (response.ok) {
        setSubmission((prev) =>
          prev
            ? {
              ...prev,
              comments: prev.comments.map((c) =>
                c.id === commentId ? { ...c, status: newStatus as Comment["status"] } : c,
              ),
            }
            : prev,
        );
      }
    } catch (err) {
      console.error("Failed to update comment:", err);
    }
  };

  const addListItem = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
  ) => {
    setter((prev) => [...prev, ""]);
    setHasChanges(true);
  };

  const updateListItem = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    index: number,
    value: string,
  ) => {
    setter((prev) => {
      const newItems = [...prev];
      newItems[index] = value;
      return newItems;
    });
    setHasChanges(true);
  };

  // Q7: removing written text asks for DELETE first; an empty line is just
  // unsaved typing and goes at once.
  const removeListItem = async (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    index: number,
    items: string[],
    noun: string,
  ) => {
    const text = items[index]?.trim() ?? "";
    if (text) {
      const confirmed = await confirmDelete({
        title: `Delete this ${noun}?`,
        description: `"${text.length > 160 ? `${text.slice(0, 160)}...` : text}" is removed from this programme when the page saves.`,
        actionLabel: `Delete ${noun}`,
      });
      if (!confirmed) return;
    }
    setter((prev) => prev.filter((_, i) => i !== index));
    setHasChanges(true);
  };
  const removePhoto = async (who: "Dean" | "Head of Department", clear: () => void) => {
    const where = who === "Dean" ? leaderPlaces?.school : leaderPlaces?.department;
    const confirmed = await confirmDelete({
      title: `Remove the ${who}'s photo?`,
      description: `It is removed from every programme in ${where ?? (who === "Dean" ? "the school" : "the department")}. You can upload it again.`,
      actionLabel: "Remove photo",
    });
    if (!confirmed) return;
    clear();
    void saveLeaderPhoto(who === "Dean" ? "dean" : "hod", null);
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-72 animate-pulse rounded bg-muted" />
        <div className="h-24 animate-pulse rounded-lg border bg-card" />
        <div className="h-96 animate-pulse rounded-lg border bg-card" />
      </div>
    );
  }

  if (!submission) {
    return (
      <EmptyState
        icon={FileText}
        title="Submission not found"
        description="It may have been removed, or you may not have access to it."
        action={
          <Button asChild variant="outline">
            <Link href={submissionsBackHref}>Back to submissions</Link>
          </Button>
        }
        className="mt-8"
      />
    );
  }

  const currentSection = sections.find((s) => s.key === activeSection);
  const SectionIcon = currentSection?.icon || FileText;

  const latestSendBack = [...(submission.phaseTransitions ?? [])]
    .filter((t) => t.action === "REJECT" || t.action === "RETURN")
    .sort(
      (a, b) =>
        new Date(b.transitionedAt).getTime() - new Date(a.transitionedAt).getTime(),
    )[0];
  const overrides = (submission.phaseTransitions ?? []).filter((t) => t.phaseOverride);
  // D6: the School Board meetings behind the Dean's approvals, latest first.
  const schoolBoardRecords = (submission.phaseTransitions ?? []).filter((t) => t.action === "APPROVE" && t.fromPhase === 2 && t.meetingDate);
  // D7: the Dean's revision items still open.
  // D7 and N2: the items of the latest send-back (the Dean's or Academic Planning's).
  const revisionComments = submission.comments.filter(
    (comment) => comment.type === "REVISION" && (!latestSendBack || !comment.transitionId || comment.transitionId === latestSendBack.id),
  );
  const isAcademicPlanning = currentUser?.role === "ADMIN" || currentUser?.role === "SUPER_ADMIN";
  const phaseOverrideField = phaseOverride ? (
    <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
      <Label htmlFor="phase-override-reason">
        Override reason (at least {phaseOverride.minLength} characters)
      </Label>
      <p className="text-xs">
        You don&apos;t own this phase. Your reason is flagged on the programme and in the Activity Log.
      </p>
      <Textarea
        id="phase-override-reason"
        rows={3}
        value={phaseOverrideReason}
        onChange={(event) => setPhaseOverrideReason(event.target.value)}
        className="bg-background text-foreground"
      />
      <p className="text-xs">
        {phaseOverrideReason.trim().length} of {phaseOverride.minLength} characters
      </p>
    </div>
  ) : null;
  const openCommentCount = submission.comments.filter((c) => c.status === "OPEN").length;

  return (
    <CarriedTextProvider submissionId={id} refreshKey={String(lastSavedAt?.getTime() ?? 0)} canEdit={canEdit}>
    <div className="space-y-4">
      {/* DAP, December 2, 2026: the Head states first whether the programme runs SIWES. */}
      <SiwesQuestion
        submissionId={submission.id}
        programmeName={submission.programme.name}
        duration={submission.programme.duration}
        offersSiwes={submission.offersSiwes}
        canAnswer={canEdit && (currentUser?.role === "HOD" || currentUser?.role === "PROGRAMME_COORDINATOR")}
        onAnswered={setOffersSiwes}
      />
      <PageHeader
        className="mb-2"
        title={submission.programme.name}
        description={
          <>
            {submission.programme.department.name} ·{" "}
            {submission.programme.department.school.name}
            {currentUser?.role === "HOD" && isAssignedSubmission && (
              <>
                {" · "}
                <Link href="/submissions/browse" className="text-primary hover:underline">
                  Browse other programmes
                </Link>
              </>
            )}
          </>
        }
        actions={
          <>
            <StatusBadge status={submission.status} />
            <Button asChild variant="ghost" size="sm">
              <Link href={submissionsBackHref}>
                <ArrowLeft />
                Back
              </Link>
            </Button>
          </>
        }
      />

      {/* Stage 3: the journey strip, with the full history below it. */}
      <JourneyStrip
        submissionId={submission.id}
        refreshKey={`${submission.currentPhase}:${submission.status}:${submission.phaseTransitions?.length ?? 0}`}
      />

      {/* Action Bar */}
      <div className="sticky top-14 z-10 -mx-1 rounded-lg border bg-card/95 px-3 py-2.5 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-card/85">
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {/* G3: everything saves as you type; this says where it stands. */}
              {canEdit && !sectionSavesSeparately && (
                <SaveStatus
                  state={
                    conflict
                      ? "error"
                      : !online && hasChanges
                        ? "offline"
                        : autoSaveStatus === "saving"
                          ? "saving"
                          : autoSaveStatus === "error"
                            ? "error"
                            : hasChanges
                              ? "pending"
                              : autoSaveStatus === "saved"
                                ? "saved"
                                : "idle"
                  }
                  savedAt={lastSavedAt}
                  note={conflict ? "Not saved: someone else changed this too" : undefined}
                />
              )}
              {canSubmit && (
                <div className="flex flex-col items-start gap-1">
                  <Button
                    variant="default"
                    onClick={() => {
                      if (phaseOverride) {
                        setPhaseOverrideReason("");
                        setSubmitOverrideOpen(true);
                      } else {
                        void handleTransition("SUBMIT");
                      }
                    }}
                    disabled={Boolean(submitClosed)}
                    aria-describedby={submitClosed ? "submit-closed-note" : undefined}
                  >
                    <Send className="mr-2 h-4 w-4" />
                    {submitActionLabel}
                  </Button>
                  {submitClosed && (
                    <p id="submit-closed-note" className="max-w-xs text-xs text-muted-foreground">
                      {submitClosed.message}
                    </p>
                  )}
                </div>
              )}
              {/* G2: a coordinator drafts; only the Head of Department submits. */}
              {currentUser?.role === "PROGRAMME_COORDINATOR" &&
                isAssignedSubmission &&
                submission.currentPhase === 1 &&
                (submission.status === "DRAFT" || submission.status === "CORRECTIONS_REQUIRED") && (
                  <p className="max-w-xs text-xs text-muted-foreground">{COORDINATOR_SUBMIT_NOTE}</p>
                )}
              {/* Preview button - available to all viewers */}
              <BulletinPreview
                submission={submission as BulletinPreviewProps["submission"]}
                departmentId={submission.programme.department.id}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canRecall &&
                (submission.openedByDeanAt ? (
                  <p className="max-w-sm text-xs text-muted-foreground">
                    The Dean opened this programme on {formatDate(submission.openedByDeanAt)}, so it can no longer be
                    recalled. If it needs changes, ask the Dean to use &quot;{returnActionLabel(2)}&quot;.
                  </p>
                ) : (
                  <Button
                    variant="outline"
                    disabled={isTransitioning}
                    onClick={() => {
                      if (
                        confirm(
                          `${RECALL_LABEL}? ${submission.programme.name} goes back to Draft so you can keep working on it; submit it again when it's ready.`,
                        )
                      ) {
                        void handleTransition("RECALL");
                      }
                    }}
                  >
                    <Undo2 className="mr-2 h-4 w-4" />
                    {RECALL_LABEL}
                  </Button>
                ))}
              {(canReturn || canReject || canApprove) &&
                submission.status === "IN_REVIEW" && (
                <>
                  {canReturn && (
                    <Button variant="outline" onClick={() => openReview("RETURN")}>
                      <RotateCcw className="mr-2 h-4 w-4" />
                      {returnLabel}
                    </Button>
                  )}
                  {canReject && (
                    <Button
                      variant="outline"
                      className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => openReview("REJECT")}
                    >
                      <XCircle className="mr-2 h-4 w-4" />
                      {requestRevisionLabel(submission.currentPhase)}
                    </Button>
                  )}
                  {canApprove && (
                    <Button
                      className="bg-emerald-600 text-white hover:bg-emerald-700"
                      onClick={() => openReview("APPROVE")}
                    >
                      <CheckCircle className="mr-2 h-4 w-4" />
                      {approveActionLabel(submission.currentPhase)}
                    </Button>
                  )}
                </>
              )}
              {submission.workflow?.clearedPreviousGate && (
                <p className="text-sm text-muted-foreground">
                  You moved this bulletin into this phase, so someone else must clear it.
                </p>
              )}

              <Sheet>
                <SheetTrigger asChild>
                  <Button variant="outline">
                    <MessageSquare className="mr-2 h-4 w-4" />
                    Comments
                    {openCommentCount > 0 && (
                      <span className="ml-1 rounded-full bg-muted px-1.5 text-xs font-semibold text-foreground">
                        {openCommentCount}
                      </span>
                    )}
                  </Button>
                </SheetTrigger>
                <SheetContent
                  side="right"
                  className="w-full overflow-y-auto p-6 sm:max-w-lg sm:p-8"
                >
                  <SheetHeader className="mb-4">
                    <SheetTitle className="flex items-center gap-2">
                      <MessageSquare className="h-5 w-5" />
                      Comments
                      <Badge variant="secondary" className="ml-2">
                        {currentSection?.title}
                      </Badge>
                    </SheetTitle>
                  </SheetHeader>

                  <div className="space-y-4">
                    {/* Validation Errors */}
                    {validationErrors.length > 0 && (
                      <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>
                          {validationErrors.map((error, i) => (
                            <div key={i}>{error}</div>
                          ))}
                        </AlertDescription>
                      </Alert>
                    )}

                    {/* Add Comment Form */}
                    {canComment && (
                      <div className="space-y-3 pb-4 border-b">
                        <Textarea
                          placeholder="Add a comment..."
                          value={newComment}
                          onChange={(e) => setNewComment(e.target.value)}
                          rows={3}
                        />
                        <div className="flex items-center gap-2">
                          <Select
                            value={commentType}
                            onValueChange={setCommentType}
                          >
                            <SelectTrigger className="w-32">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="SUGGESTION">
                                Suggestion
                              </SelectItem>
                              <SelectItem value="ISSUE">Concern</SelectItem>
                              <SelectItem value="QUESTION">Question</SelectItem>
                            </SelectContent>
                          </Select>
                          <Button
                            size="sm"
                            onClick={handleAddComment}
                            disabled={!newComment.trim() || isAddingComment}
                          >
                            {isAddingComment ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Plus className="h-4 w-4" />
                            )}
                            Add comment
                          </Button>
                        </div>
                        <p className="text-xs text-muted-foreground" aria-live="polite">{commentTypeHint(commentType)}</p>
                      </div>
                    )}

                    {/* G7: comments in one place, with filters and decision notes. */}
                    <CommentsList
                      comments={submission.comments}
                      decisions={submission.phaseTransitions ?? []}
                      sections={sections.map((section) => ({ key: section.key, title: section.title }))}
                      activeSection={activeSection}
                      canResolve={canComment || canEdit}
                      onResolve={handleResolveComment}
                    />
                  </div>
                </SheetContent>
              </Sheet>
            </div>
          </div>
      </div>

      {/* Stage 4 (site restructure): the sections on the left, the editor in the centre, and this
          programme's deadline, checks and notices in a slim rail on the right. With less than about
          70rem of room the rail moves above the editor, so the course tables keep their width. */}
      <div className="@container">
        <div
          className={cn(
            "grid gap-4 [grid-template-areas:'rail'_'nav'_'main'] lg:@max-[70rem]:grid-cols-[14rem_minmax(0,1fr)] lg:@max-[70rem]:[grid-template-areas:'nav_rail'_'nav_main'] @min-[70rem]:[grid-template-areas:'nav_main_rail']",
            railOpen ? "@min-[70rem]:grid-cols-[14rem_minmax(0,1fr)_18rem]" : "@min-[70rem]:grid-cols-[14rem_minmax(0,1fr)_2.75rem]",
          )}
        >
            {/* Section navigation */}
            <nav aria-label="Bulletin sections" className="[grid-area:nav] lg:sticky lg:top-32 lg:self-start">
              <div className="lg:hidden">
                <Label htmlFor="section-select" className="sr-only">
                  Section
                </Label>
                <Select value={activeSection} onValueChange={setActiveSection}>
                  <SelectTrigger id="section-select" className="w-full bg-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {sections.map((section, index) => (
                      <SelectItem key={section.key} value={section.key}>
                        {index + 1}. {section.title}
                        {sectionMarkWords(sectionMarks?.[section.key])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <ol className="hidden space-y-0.5 rounded-lg border bg-card p-2 lg:block">
                {sections.map((section, index) => {
                  const Icon = section.icon;
                  const active = section.key === activeSection;
                  return (
                    <li key={section.key}>
                      <button
                        type="button"
                        onClick={() => setActiveSection(section.key)}
                        aria-current={active ? "step" : undefined}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        <span
                          className={cn(
                            "flex size-6 shrink-0 items-center justify-center rounded-md text-xs",
                            active ? "bg-primary text-primary-foreground" : "bg-muted",
                          )}
                        >
                          {index + 1}
                        </span>
                        <Icon className="size-4 shrink-0" />
                        <span className="min-w-0 flex-1 leading-snug">{section.title}</span>
                        {/* G4: a tick, an amber dot, or a red number (to fix plus open concerns). */}
                        <SectionMarkIcon mark={sectionMarks?.[section.key]} />
                      </button>
                    </li>
                  );
                })}
              </ol>
            </nav>

          {/* The work: what the department must do now, then the editor. */}
          <div className="min-w-0 space-y-4 [grid-area:main]">
            {/* A2: a draft of an archived cycle opens read-only. */}
            {submission.cycle?.archivedAt && (
              <Alert>
                <Archive className="h-4 w-4" />
                <AlertDescription>
                  This draft belongs to {submission.cycle.name}
                  {submission.cycle.isTest ? ", a TEST cycle," : ","} which is in the Archive. It is
                  read-only; restore the cycle from the Archive to work on it.
                </AlertDescription>
              </Alert>
            )}

            {/* Read-only banner for departmental users outside their assignment
                (the practice programme is nobody's, and everyone may edit it). */}
            {["HOD", "PROGRAMME_COORDINATOR"].includes(currentUser?.role || "") &&
              !isAssignedSubmission && !canEdit && (
              <Alert>
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  This submission is outside your assigned department or programme. This view is read-only.
                </AlertDescription>
              </Alert>
            )}

            {/* Revision requested: show the reviewer's remarks up front */}
            {submission.status === "CORRECTIONS_REQUIRED" && latestSendBack && (
              <Alert className="border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                <AlertTriangle className="size-4" />
                <AlertDescription className="text-inherit">
                  <p className="font-medium">
                    Revision requested by {latestSendBack.performedBy.firstName}{" "}
                    {latestSendBack.performedBy.lastName} on{" "}
                    {formatDate(latestSendBack.transitionedAt)}
                  </p>
                  {latestSendBack.remarks && !revisionComments.some((comment) => comment.status === "OPEN") && (
                    <p className="mt-1 whitespace-pre-wrap">{latestSendBack.remarks}</p>
                  )}
                  {canSubmit && (
                    <p className="mt-2 text-sm">
                      Make the changes, then use <strong>{submitActionLabel}</strong> to send it onward.
                    </p>
                  )}
                </AlertDescription>
              </Alert>
            )}

            {/* D7: the Dean's revision items, with the turnaround countdown. */}
            <RevisionItemsList
              items={revisionComments}
              canMarkDone={canEdit}
              canVerify={submission.status === "IN_REVIEW" && canApprove}
              onAction={(itemId, action, note) => void handleRevisionAction(itemId, action, note)}
              onOpenSection={setActiveSection}
            />

            {/* N2, widened in Stage 3: while a send-back is open, only the flagged sections can change. */}
            {(submission.currentPhase === 4 || submission.currentPhase === 1) && submission.status === "CORRECTIONS_REQUIRED" && canEdit && revisionComments.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {submission.currentPhase === 1 ? "While the Dean's return is open, only the flagged sections can change:" : "At Departmental Revision only the flagged sections can change:"}{" "}
                {[...new Set(revisionComments.map((comment) => sections.find((section) => section.key === comment.section)?.title ?? comment.section))].join(", ")}.
              </p>
            )}

            {/* N3: what changed since the return, item by item. */}
            {latestSendBack && (submission.status === "IN_REVIEW" || submission.status === "CORRECTIONS_REQUIRED") && (
              <ChangesSinceReturn
                submissionId={submission.id}
                refreshKey={`${submission.status}:${submission.phaseTransitions?.length ?? 0}:${lastSavedAt?.getTime() ?? 0}`}
                heading={submission.status === "IN_REVIEW" ? "What changed since the return" : "Your changes since the return"}
              />
            )}

            {/* R5: the final sign-off by the Head and the Dean, in Consolidation and Sign-off. */}
            {submission.currentPhase === 5 && submission.status === "IN_REVIEW" && (
              <FinalSignOff submissionId={submission.id} onSigned={fetchSubmission} />
            )}

            {/* Editor Panel */}
            <Card>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h3 className="font-semibold flex items-center gap-2">
                        <SectionIcon className="h-5 w-5" />
                        {currentSection?.title}
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        {currentSection?.description}
                      </p>
                    </div>
                    {/* H6: a question about this section goes to the school's DAP officer. */}
                    <div className="flex flex-col items-start gap-2 sm:max-w-sm sm:items-end">
                      {/* H7: the AI helper; nothing changes until the person uses a suggestion. */}
                      {canEdit && (
                        <AiHelper
                          key={`ai-${activeSection}`}
                          submissionId={id}
                          section={activeSection}
                          sectionTitle={currentSection?.title ?? activeSection}
                          programmeName={submission.programme.name}
                          philosophy={philosophy}
                          comments={submission.comments.filter((comment) => comment.section === activeSection)}
                          canEdit={canEdit}
                          onApply={applyHelperText}
                        />
                      )}
                      {/* G8: a department with several programmes copies a section's words. */}
                      {canEdit && COPYABLE_SECTIONS[activeSection] && (
                        <CopySection
                          key={`copy-${activeSection}`}
                          submissionId={id}
                          section={activeSection}
                          beforeCopy={async () => (hasChanges ? handleSave() : true)}
                        />
                      )}
                      {/* H5: the section's short video, once DAP has recorded it. */}
                      <SectionVideoLink section={activeSection} />
                      <AskDap
                        key={activeSection}
                        submissionId={id}
                        section={activeSection}
                        sectionTitle={currentSection?.title ?? activeSection}
                        canAsk={currentUser?.role !== "COMMITTEE_MEMBER"}
                      />
                    </div>
                  </div>
                  <Separator />

                  {/* Deans & HODs Section */}
                  {activeSection === "deans_hods" && <DeansHodsSection imageVerificationFeedback={imageVerificationFeedback} setImageVerificationFeedback={setImageVerificationFeedback} deanImageUrl={deanImageUrl} canEdit={leaderCanEdit} deanFileRef={deanFileRef} uploadRoleImage={uploadRoleImage} uploadingDean={uploadingDean} removePhoto={removePhoto} setDeanImageUrl={setDeanImageUrl} leaders={leaders} submission={submission} leaderPlaces={leaderPlaces} applyLeaders={applyLeaders} hodImageUrl={hodImageUrl} hodFileRef={hodFileRef} uploadingHod={uploadingHod} setHodImageUrl={setHodImageUrl} />}

                  {/* Staff, Course Structure and Course Details save on their own.
                      Once opened they stay mounted (just hidden) so switching
                      sections doesn't throw away rows that haven't been saved. */}
                  {/* Staff Directory Section */}
                  {visitedSections.has("staff") && (
                    <div hidden={activeSection !== "staff"}>
                      <StaffTable
                        departmentId={submission.programme.department.id}
                        disabled={!canEdit}
                        readOnlyReason={
                          !isAssignedSubmission
                            ? "You can only edit staff in your own department."
                            : !["DRAFT", "CORRECTIONS_REQUIRED"].includes(
                                  submission.status,
                                )
                              ? "Staff entries can only be changed while the submission is a draft or has been returned for revision."
                              : "Your role does not have permission to edit staff entries."
                        }
                      />
                    </div>
                  )}

                  {/* Programme Overview Section */}
                  {activeSection === "overview" && <OverviewSection vision={vision} canEdit={canEdit} setVision={setVision} setHasChanges={setHasChanges} mission={mission} setMission={setMission} philosophy={philosophy} checkPhilosophyGrace={checkPhilosophyGrace} graceCheckingPhilosophy={graceCheckingPhilosophy} isPhilosophyValid={isPhilosophyValid} philosophyWordCount={philosophyWordCount} setPhilosophy={setPhilosophy} gracePhilosophyResult={gracePhilosophyResult} setGracePhilosophyResult={setGracePhilosophyResult} gracePhilosophyError={gracePhilosophyError} setGracePhilosophyError={setGracePhilosophyError} applyPhilosophyGraceSuggestion={applyPhilosophyGraceSuggestion} objectives={objectives} updateListItem={updateListItem} setObjectives={setObjectives} removeListItem={removeListItem} addListItem={addListItem} uniqueFeatures={uniqueFeatures} setUniqueFeatures={setUniqueFeatures} employability={employability} setEmployability={setEmployability} />}

                  {/* Admission Requirements Section */}
                  {activeSection === "admission" && <AdmissionSection utmeRequirements={utmeRequirements} canEdit={canEdit} setUtmeRequirements={setUtmeRequirements} setHasChanges={setHasChanges} directEntryRequirements={directEntryRequirements} setDirectEntryRequirements={setDirectEntryRequirements} transferRequirements={transferRequirements} setTransferRequirements={setTransferRequirements} minimumDuration={minimumDuration} setMinimumDuration={setMinimumDuration} />}

                  {/* Graduation Requirements Section */}
                  {activeSection === "graduation" && <GraduationSection graduationRequirements={graduationRequirements} canEdit={canEdit} setGraduationRequirements={setGraduationRequirements} setHasChanges={setHasChanges} minimumCGPA={minimumCGPA} setMinimumCGPA={setMinimumCGPA} submission={submission} lastSavedAt={lastSavedAt} totalUnits={totalUnits} setTotalUnits={setTotalUnits} />}

                  {/* Course Structure Section */}
                  {visitedSections.has("courses") && (
                    <div hidden={activeSection !== "courses"}>
                    {/* DAP, December 2, 2026: the Head's SIWES answer, changeable while the draft is open. */}
                    <SiwesAnswerLine
                      submissionId={submission.id}
                      programmeName={submission.programme.name}
                      duration={submission.programme.duration}
                      offersSiwes={submission.offersSiwes}
                      canAnswer={canEdit}
                      onAnswered={setOffersSiwes}
                    />
                    <CourseTable
                      key={`courses-${String(submission.offersSiwes)}`}
                      submissionId={submission.id}
                      departmentId={submission.programme.department.id}
                      programmeDuration={submission.programme.duration || 4}
                      disabled={!canEdit}
                      onValidationChange={(isValid, errors) => {
                        if (!isValid) {
                          setValidationErrors(errors);
                        } else {
                          setValidationErrors([]);
                        }
                      }}
                    />
                    </div>
                  )}

                  {/* Course Descriptions Section */}
                  {visitedSections.has("descriptions") && (
                    <div hidden={activeSection !== "descriptions"} className="space-y-4">
                      {/* G2: courses given to lecturers, and the Head's decisions. */}
                      <LecturerAssignments
                        submissionId={submission.id}
                        canDecide={currentUser?.role === "HOD" || currentUser?.role === "SUPER_ADMIN"}
                      />
                      <CourseDescriptionForm
                        submissionId={submission.id}
                        disabled={!canEdit}
                      />
                    </div>
                  )}

                  {/* Regulations & Changes Section */}
                  {activeSection === "regulations" && <RegulationsSection regulations={regulations} canEdit={canEdit} regulationsVersion={regulationsVersion} setRegulations={setRegulations} setHasChanges={setHasChanges} summaryOfChanges={summaryOfChanges} id={id} setSummaryOfChanges={setSummaryOfChanges} setSummaryVersion={setSummaryVersion} summaryVersion={summaryVersion} />}
                </div>
              </CardContent>
            </Card>
          </div>

          <ProgrammeRail
            open={railOpen}
            onToggle={toggleRail}
            className="min-w-0 [grid-area:rail] @min-[70rem]:sticky @min-[70rem]:top-32 @min-[70rem]:max-h-[calc(100dvh-9rem)] @min-[70rem]:self-start @min-[70rem]:overflow-y-auto @min-[70rem]:pr-1"
          >
            <RailGroup label="Where it stands">
              {/* C3: this programme's deadline, now at the top of the rail (Stage 4). */}
              <ProgrammeCountdown submissionId={submission.id} variant="rail" />
              {/* F2: what is still open before Submit, from the checks (F1). */}
              <ReadinessPanel
                submissionId={submission.id}
                refreshKey={String(lastSavedAt?.getTime() ?? 0)}
                canEdit={canEdit}
                onGoToSection={setActiveSection}
              />
              {/* Decision 6: DAP's early advice, quietly, on the section the department is working on. */}
              {!isAcademicPlanning && submission.currentPhase <= 2 && <EarlyAdviceNotes submissionId={submission.id} section={activeSection} />}
            </RailGroup>
            <RailGroup title="Notices">
              {/* D6: the School Board approval on record. */}
              {schoolBoardRecords.length > 0 && (
                <ul className="space-y-1 text-sm text-muted-foreground" aria-label="School Board approvals">
                  {schoolBoardRecords.map((record) => (
                    <li key={record.id}>
                      Approved by the School Board: meeting of{" "}
                      {new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date(record.meetingDate!))}
                      {record.reference ? `, minute ${record.reference}` : ""} ({record.performedBy.firstName} {record.performedBy.lastName}, {formatDate(record.transitionedAt)})
                      {record.minutesFileKey && (
                        <>
                          {" · "}
                          <a className="text-primary underline-offset-2 hover:underline" href={`/api/submissions/${submission.id}/school-board-minutes?transition=${record.id}`} target="_blank" rel="noreferrer">
                            Minutes (PDF)
                          </a>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {/* D4: overrides are flagged on the programme. */}
              {overrides.length > 0 && (
                <Alert className="border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                  <AlertTriangle className="size-4" />
                  <AlertDescription className="text-inherit">
                    <p className="font-medium">
                      {overrides.length === 1 ? "1 phase override" : `${overrides.length} phase overrides`} on this
                      programme
                    </p>
                    <ul className="mt-1 space-y-1 text-sm">
                      {overrides.map((t) => (
                        <li key={t.id}>
                          {t.performedBy.firstName} {t.performedBy.lastName} acted on Phase {t.fromPhase} on{" "}
                          {formatDate(t.transitionedAt)}: {t.phaseOverride?.reason}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}
            </RailGroup>
            <RailGroup title="Academic Planning">
              {/* N1: the vetting checklist, while in vetting or revision. */}
              {/* December 2, 2026: officers can fill the checklist in provisionally from drafting on. */}
              {isAcademicPlanning && (submission.workflow?.vetting || submission.currentPhase <= 2) && <VettingPanel submissionId={submission.id} />}
              {/* DAP officers' private observations, from drafting on; the department never sees them. */}
              {isAcademicPlanning && submission.currentPhase <= 5 && <ObservationsPanel submissionId={submission.id} defaultSection={activeSection} />}
            </RailGroup>
            <RailGroup title="Super Administrator">
              {/* Stage 3: the Super Administrator alone reopens a Consolidated programme for a late need. */}
              {currentUser?.role === "SUPER_ADMIN" &&
                !currentUser.viewAs &&
                submission.status === "APPROVED" &&
                (submission.workflow?.edition?.phase ?? 6) <= 6 && (
                  <LateReopen submissionId={submission.id} programme={submission.programme.name} onDone={() => void fetchSubmission()} />
                )}
              {/* D7: Academic Planning allows a Dean's return after DCP2. */}
              {/* Calendar exceptions are the Super Administrator's (site restructure, Stage 2). */}
              {currentUser?.role === "SUPER_ADMIN" && returnRules && (
                <LateReturnControl
                  submissionId={submission.id}
                  allowedAt={returnRules.lateReturnAllowed ? (submission.lateReturnAllowedAt ?? null) : null}
                  closedMessage={returnRules.closed}
                  onChanged={fetchSubmission}
                />
              )}
            </RailGroup>
          </ProgrammeRail>
        </div>
      </div>
      {/* Approve / send back dialog */}
      <Dialog
        open={reviewAction !== null}
        onOpenChange={(open) => {
          if (!open && !isTransitioning) setReviewAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {reviewAction === "APPROVE"
                ? approveActionLabel(submission.currentPhase)
                : reviewAction === "REJECT"
                  ? requestRevisionLabel(submission.currentPhase)
                  : returnLabel}
            </DialogTitle>
            <DialogDescription>
              {reviewAction === "APPROVE"
                ? submission.currentPhase >= TOTAL_PHASES - 1
                  ? "This gives the bulletin its final approval. The department will be emailed."
                  : `The bulletin moves on to ${phaseHeading(submission.currentPhase === 3 || submission.currentPhase === 4 ? 5 : submission.currentPhase + 1)}.`
                : reviewAction === "REJECT"
                  ? requestRules
                    ? `The programme goes to Departmental Revision. The Head of Department fixes the items by ${requestRules.due}, with a countdown, and the Dean is copied.`
                    : "The bulletin goes back to the department marked Revision requested. They'll be emailed your remarks."
                  : "The bulletin goes back one phase with your remarks, and the department is emailed."}
            </DialogDescription>
          </DialogHeader>
          {reviewAction === "APPROVE" && graceGate?.blocked && (
            <div
              role="alert"
              className="space-y-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
            >
              <p className="font-medium text-destructive">
                GRACE results that haven&apos;t passed for the text as it stands
              </p>
              <ul className="space-y-1">
                {graceGate.issues.map((issue) => (
                  <li key={issue} className="flex gap-2">
                    <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                    <span>{issue}</span>
                  </li>
                ))}
              </ul>
              {graceGate.canOverride ? (
                <div className="space-y-2 border-t border-destructive/20 pt-3">
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="grace-override"
                      checked={graceOverrideOn}
                      onCheckedChange={(checked) => setGraceOverrideOn(checked === true)}
                      className="mt-0.5"
                    />
                    <Label htmlFor="grace-override" className="leading-snug font-normal">
                      Approve anyway as a logged override
                    </Label>
                  </div>
                  {graceOverrideOn && (
                    <div className="space-y-1.5">
                      <Label htmlFor="grace-override-reason">Reason for the override *</Label>
                      <Textarea
                        id="grace-override-reason"
                        rows={3}
                        maxLength={GRACE_OVERRIDE_REASON_LENGTH.max}
                        value={graceOverrideReason}
                        onChange={(e) => setGraceOverrideReason(e.target.value)}
                        placeholder="Why this bulletin should move on before these results pass"
                      />
                      <p className="text-xs text-muted-foreground">
                        At least {GRACE_OVERRIDE_REASON_LENGTH.min} characters. It is kept
                        permanently in the workflow record, with the results listed above.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-muted-foreground">
                  It can&apos;t be approved until these pass. Request a revision,
                  or ask a Super Administrator to approve it with a logged
                  override.
                </p>
              )}
            </div>
          )}
          {reviewAction === "APPROVE" && schoolBoardApproval && (
            <SchoolBoardFields
              submissionId={submission.id}
              meetingDate={meetingDate}
              onMeetingDate={setMeetingDate}
              minutes={minutes}
              onMinutes={setMinutes}
              today={new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date())}
            />
          )}
          {returningWithItems && reviewAction === "REJECT" && requestRules && (
            <>
              <RevisionItemsEditor idPrefix="request" items={revisionItems} onChange={setRevisionItems} disabled={isTransitioning} />
              {submission.currentPhase === 5 ? (
                <div className="space-y-1">
                  <Label htmlFor="send-back-due" className="text-xs">
                    Due back (optional)
                  </Label>
                  <Input
                    id="send-back-due"
                    type="date"
                    value={sendBackDue}
                    min={tomorrowKey}
                    onChange={(event) => setSendBackDue(event.target.value)}
                    className="h-8 w-48"
                    disabled={isTransitioning}
                  />
                  <p className="text-xs text-muted-foreground">
                    Leave it empty for {requestRules.due}. The check report and your vetting checklist are kept with this decision.
                  </p>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Due {requestRules.due}, the end of Departmental Revision. The check report and your vetting checklist are kept with this decision.
                </p>
              )}
            </>
          )}
          {returningWithItems && reviewAction === "RETURN" && returnRules && (
            returnRules.closed ? (
              <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                {returnRules.closed}
              </p>
            ) : (
              <>
                <RevisionItemsEditor idPrefix="return" items={revisionItems} onChange={setRevisionItems} disabled={isTransitioning} />
                <p className="text-xs text-muted-foreground">
                  The Head of Department has {returnRules.turnaroundDays} working days, until {returnRules.due}, and sees a countdown.
                </p>
              </>
            )
          )}
          {reviewAction === "APPROVE" && requiredEvidence && (
            <div className="space-y-2">
              <Label htmlFor="review-reference">{requiredEvidence} *</Label>
              <Input
                id="review-reference"
                value={reviewReference}
                maxLength={200}
                onChange={(e) => setReviewReference(e.target.value)}
                placeholder="As recorded in the minutes"
              />
            </div>
          )}
          {phaseOverride && phaseOverrideField}
          {reviewAction === "APPROVE" && signOffGate && (
            <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              <Label htmlFor="sign-off-reason">
                Not signed off yet by the {signOffGate.missing.map((role) => (role === "HOD" ? "Head of Department" : "Dean")).join(" and the ")}
              </Label>
              <p className="text-xs">
                To approve for Senate without the final sign-off, give a reason (at least {signOffGate.minLength} characters). It is kept with the decision.
              </p>
              <Textarea
                id="sign-off-reason"
                rows={3}
                value={signOffReason}
                onChange={(event) => setSignOffReason(event.target.value)}
                className="bg-background text-foreground"
              />
              <p className="text-xs">
                {signOffReason.trim().length} of {signOffGate.minLength} characters
              </p>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="review-remarks">
              {reviewAction === "APPROVE" || returningWithItems ? "Remarks (optional)" : "What needs to change?"}
            </Label>
            <Textarea
              id="review-remarks"
              rows={5}
              value={reviewRemarks}
              onChange={(e) => setReviewRemarks(e.target.value)}
              placeholder={
                reviewAction === "APPROVE"
                  ? "Anything the department should know"
                  : "Be specific so the department can make the changes in one go"
              }
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setReviewAction(null)}
              disabled={isTransitioning}
            >
              Cancel
            </Button>
            <Button
              onClick={() =>
                reviewAction &&
                handleTransition(reviewAction, reviewRemarks.trim() || null)
              }
              disabled={
                isTransitioning ||
                (reviewAction !== "APPROVE" && !returningWithItems && !reviewRemarks.trim()) ||
                (returningWithItems && ((reviewAction === "RETURN" && Boolean(returnRules?.closed)) || !revisionItemsReady(revisionItems))) ||
                (reviewAction === "APPROVE" && schoolBoardApproval && !meetingDate) ||
                (reviewAction === "APPROVE" &&
                  Boolean(requiredEvidence) &&
                  !reviewReference.trim()) ||
                (reviewAction === "APPROVE" && approvalStoppedByGrace) ||
                (reviewAction === "APPROVE" && !signOffReasonOk) ||
                !phaseOverrideReasonOk
              }
              className={
                reviewAction === "APPROVE"
                  ? "bg-emerald-600 text-white hover:bg-emerald-700"
                  : undefined
              }
              variant={reviewAction === "REJECT" ? "destructive" : "default"}
            >
              {isTransitioning && <Loader2 className="animate-spin" />}
              {reviewAction === "APPROVE"
                ? graceGate?.blocked && approvingWithOverride
                  ? "Approve with override"
                  : approveActionLabel(submission.currentPhase)
                : reviewAction === "REJECT"
                  ? REQUEST_REVISION_LABEL
                  : "Return"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Things to fix before submitting */}
      <Dialog
        open={submitBlockers !== null}
        onOpenChange={(open) => {
          if (!open) setSubmitBlockers(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>A few things to finish first</DialogTitle>
            <DialogDescription>
              Fix these, then submit for review again.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-2 text-sm">
            {submitBlockers?.map((blocker) => (
              <li key={blocker} className="flex gap-2">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                <span>{blocker}</span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button onClick={() => setSubmitBlockers(null)}>Got it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* D4: Submit on a phase you don't own is an override. */}
      {/* G3: two people changed the same field; the second chooses. */}
      <Dialog open={conflict !== null} onOpenChange={() => undefined}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Someone else changed this too</DialogTitle>
            <DialogDescription>
              {conflict?.by ? `${conflict.by} saved` : "Someone else saved"} {conflict?.labels.join(", ") || "a field you changed"}
              {conflict?.at ? ` at ${formatTime(conflict.at)}` : ""} while you were editing. Your version is kept on this device until you choose.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => {
                try {
                  localStorage.removeItem(`submission-draft-${id}`);
                } catch {
                  /* nothing kept */
                }
                window.location.reload();
              }}
            >
              Load their version
            </Button>
            <Button
              onClick={async () => {
                if (await handleSave(true)) toast.success("Your version is saved");
              }}
              disabled={isSaving}
            >
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Keep my version
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={submitOverrideOpen} onOpenChange={(open) => !isTransitioning && setSubmitOverrideOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{submitActionLabel} as an override?</DialogTitle>
            <DialogDescription>
              You don&apos;t own Phase {submission.currentPhase}. Submitting here is an override: it is flagged on
              this programme and in the Activity Log with your reason.
            </DialogDescription>
          </DialogHeader>
          {phaseOverrideField}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSubmitOverrideOpen(false)} disabled={isTransitioning}>
              Cancel
            </Button>
            <Button
              disabled={isTransitioning || !phaseOverrideReasonOk}
              onClick={async () => {
                await handleTransition("SUBMIT");
                setSubmitOverrideOpen(false);
              }}
            >
              {isTransitioning && <Loader2 className="animate-spin" />}
              {submitActionLabel} with override
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={shareReasonPrompt !== null} onOpenChange={(open) => !isTransitioning && !open && setShareReasonPrompt(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Why is the programme under 70% national?</DialogTitle>
            <DialogDescription>{shareReasonPrompt}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="national-share-reason">Your reason</Label>
            <Textarea
              id="national-share-reason"
              rows={4}
              maxLength={500}
              value={shareReason}
              onChange={(event) => setShareReason(event.target.value)}
              placeholder="For example: the professional body requires these extra courses"
            />
            <p className="text-xs text-muted-foreground">{shareReason.trim().length} of at least 20 characters</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShareReasonPrompt(null)} disabled={isTransitioning}>
              Cancel
            </Button>
            <Button
              disabled={isTransitioning || shareReason.trim().length < 20}
              onClick={async () => {
                setShareReasonPrompt(null);
                await handleTransition("SUBMIT");
              }}
            >
              {isTransitioning && <Loader2 className="animate-spin" />}
              {submitActionLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {deleteDialog}
    </div>
    </CarriedTextProvider>
  );
}
