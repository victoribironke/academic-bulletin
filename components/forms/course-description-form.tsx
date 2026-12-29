"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { GraceExemption } from "@/components/courses/grace-exemption";
import { InnovationFields } from "@/components/courses/innovation-fields";
import { useNationalList } from "@/hooks/use-national-list";
import { useUser } from "@/contexts/user-context";
import { AiFirstDraft } from "@/components/courses/ai-first-draft";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Loader2,
  Save,
  FileText,
  Plus,
  Trash2,
  ShieldCheck,
  Pencil,
  Lock,
  Share2,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { GRACE_SUBMISSION_REQUIRED } from "@/lib/grace-config";
import { useConfirmDelete } from "@/components/shared/typed-delete-dialog";
import { FieldHelp } from "@/components/forms/field-help";
import { type GraceResult, GraceResultDisplay } from "@/components/courses/grace-result";
import { SaveStatus } from "@/components/shared/save-status";
import { ErrorState } from "@/components/shared/states";
import { useDescriptionSaves } from "@/hooks/use-description-saves";
import {
  type DescriptionText,
  type DeviceCopy,
  descriptionPrint,
  deviceCopyDecision,
  deviceCopyKey,
  readDeviceCopy,
  removeDeviceCopy,
} from "@/lib/courses/description-save";
import { formatDateTime } from "@/lib/dates/format";

interface Course {
  id: string;
  code: string;
  title: string;
  units: number;
  level: number;
  semester: number;
  isGeneralEducation?: boolean;
  /** W16: OWNER saves for every programme, LOCKED is another department's, LOCAL is this draft's. */
  descriptionAccess?: "OWNER" | "LOCAL" | "LOCKED";
  sharedOwner?: string | null;
  sharedWithProgrammes?: number;
  /** F4: DAP's exemption from the GRACE gate. */
  graceExemption?: { reason: string } | null;
  /** The Babcock 30% (December 2, 2026): innovation, and a link to a national course. */
  innovationTypes?: string[] | null;
  innovationStatement?: string | null;
  nationalCode?: string | null;
  nationalLinkConfirmedAt?: string | null;
}

/** W16: who writes a course's description, in a sentence. */
function sharingNote(course: Course): { locked: boolean; text: string } | null {
  if (course.descriptionAccess === "LOCKED") {
    const owner = course.sharedOwner ?? (course.isGeneralEducation ? "the General Education desk" : "another department");
    return {
      locked: true,
      text: `Taught by ${owner}, which writes its learning outcomes and content for every programme that uses it. Their changes appear here automatically; ask them, or DAP, if something should change.`,
    };
  }
  if (course.descriptionAccess === "OWNER" && (course.sharedWithProgrammes ?? 0) > 1) {
    return {
      locked: false,
      text: `Your department teaches this course and ${course.sharedWithProgrammes} programmes use it: what you save here becomes its description in all of them.`,
    };
  }
  return null;
}

interface CourseDescription {
  id?: string;
  learningOutcomes: string[];
  courseContent: string;
  labWork: string;
  entrepreneurialAspect: string;
  gracePass: boolean;
  graceResult: GraceResult | null;
  graceStatus:
    | "PENDING"
    | "CHECKING"
    | "COMPLIANT"
    | "NEEDS_REVISION"
    | "ERROR";
  graceCheckedAt?: string | null;
}

interface GraceProgress {
  total: number;
  missing: number;
  pending: number;
  checking: number;
  compliant: number;
  needsRevision: number;
  error: number;
}

const CHECKS_COULD_NOT_RUN =
  "The GRACE checks couldn't run just now. Your descriptions are saved; run the waiting checks again in a few minutes.";

interface CourseWithDescription extends Course {
  description?: CourseDescription;
}

const textOf = (desc: CourseDescription): DescriptionText => ({
  learningOutcomes: desc.learningOutcomes,
  courseContent: desc.courseContent,
  labWork: desc.labWork,
  entrepreneurialAspect: desc.entrepreneurialAspect,
});

/** New text has no GRACE result until it is checked. */
const UNCHECKED = { gracePass: false, graceResult: null, graceStatus: "PENDING" as const, graceCheckedAt: null };

interface CourseDescriptionFormProps {
  submissionId: string;
  disabled?: boolean;
}

export function CourseDescriptionForm({
  submissionId,
  disabled = false,
}: CourseDescriptionFormProps) {
  const { currentUser, isLoading: userLoading } = useUser();
  const userId = currentUser?.id ?? null;
  // The programme's national (CCMAS) list, for the Babcock innovation fields.
  const nationalInfo = useNationalList(submissionId);
  const [courses, setCourses] = useState<CourseWithDescription[]>([]);
  const [descriptions, setDescriptions] = useState<
    Record<string, CourseDescription>
  >({});
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  // Q7: removing a written learning outcome asks for DELETE first.
  const { confirmDelete, dialog: deleteDialog } = useConfirmDelete();

  // GRACE compliance check state
  const [graceChecking, setGraceChecking] = useState<string | null>(null);
  const [graceResults, setGraceResults] = useState<Record<string, GraceResult>>(
    {},
  );
  const [graceErrors, setGraceErrors] = useState<Record<string, string>>({});
  const [graceProgress, setGraceProgress] = useState<GraceProgress | null>(null);
  const [isProcessingGraceQueue, setIsProcessingGraceQueue] = useState(false);
  // Bumped each time an editor asks for the waiting checks to run.
  const [graceQueueVersion, setGraceQueueVersion] = useState(0);
  // Bumped to follow checks that are running on the server.
  const [graceProgressPollVersion, setGraceProgressPollVersion] = useState(0);
  const [graceQueueNotice, setGraceQueueNotice] = useState<string | null>(null);

  // Dialog state
  const [activeDialogCourseId, setActiveDialogCourseId] = useState<
    string | null
  >(null);

  // Text typed here before that never saved, where the course has changed since.
  const [olderCopies, setOlderCopies] = useState<Record<string, DeviceCopy>>({});

  // Reading progress never runs a check, so it is safe on opening the page and
  // for anyone who can see the bulletin.
  const refreshGraceProgress = useCallback(async (): Promise<GraceProgress | null> => {
    try {
      const res = await fetch(`/api/grace-check/progress?submissionId=${submissionId}`);
      if (!res.ok) return null;
      const data = (await res.json()) as { progress: GraceProgress };
      setGraceProgress(data.progress);
      return data.progress;
    } catch {
      return null;
    }
  }, [submissionId]);

  const texts = useMemo(
    () => Object.fromEntries(Object.entries(descriptions).map(([id, desc]) => [id, textOf(desc)])),
    [descriptions],
  );
  const saves = useDescriptionSaves({
    userId,
    enabled: !disabled,
    texts,
    onSaved: (courseId, saved, current) => {
      // G4: the section list refreshes its ticks.
      window.dispatchEvent(new CustomEvent("bulletin:section-saved", { detail: { submissionId } }));
      void refreshGraceProgress();
      // The saved text's GRACE state says nothing about newer typing.
      if (!saved || !current) return;
      const { gracePass, graceResult, graceStatus, graceCheckedAt } = saved as unknown as CourseDescription;
      setDescriptions((prev) => ({
        ...prev,
        [courseId]: { ...prev[courseId], gracePass, graceResult, graceStatus, graceCheckedAt },
      }));
      if (graceResult) setGraceResults((prev) => ({ ...prev, [courseId]: graceResult }));
    },
  });
  const textsRef = useRef(texts);
  useEffect(() => {
    textsRef.current = texts;
  }, [texts]);
  const { mark, keepLocal, lastSavedPrint, markSaved, save } = saves;

  // Read when a load finishes, so a change to either doesn't load again.
  const canRestore = useRef(!disabled);
  useEffect(() => {
    canRestore.current = !disabled;
  }, [disabled]);

  const fetchCourses = useCallback(async (opening = true) => {
    const since = mark();
    try {
      if (opening) {
        setIsLoading(true);
        setLoadFailed(false);
      }
      const res = await fetch(`/api/courses?submissionId=${submissionId}`);
      if (!res.ok) throw new Error("Failed to fetch courses");

      const data: CourseWithDescription[] = await res.json();
      setCourses(data);

      const fromServer: Record<string, CourseDescription> = {};
      const prints: Record<string, string> = {};
      const older: Record<string, DeviceCopy> = {};
      const restored: string[] = [];
      // Unsaved or just-saved text here is newer than this answer.
      const newerHere = new Set<string>();
      const sameText = new Set<string>();
      for (const course of data) {
        const saved = course.description;
        const desc: CourseDescription = {
          id: saved?.id,
          learningOutcomes: Array.isArray(saved?.learningOutcomes) ? saved.learningOutcomes : [],
          courseContent: saved?.courseContent || "",
          labWork: saved?.labWork || "",
          entrepreneurialAspect: saved?.entrepreneurialAspect || "",
          gracePass: saved?.gracePass || false,
          graceResult: saved?.graceResult || null,
          graceStatus: saved?.graceStatus || "PENDING",
          graceCheckedAt: saved?.graceCheckedAt || null,
        };
        const print = descriptionPrint(textOf(desc));
        fromServer[course.id] = desc;
        if (keepLocal(course.id, since)) {
          newerHere.add(course.id);
          continue;
        }
        if (lastSavedPrint(course.id) === print) sameText.add(course.id);
        prints[course.id] = print;

        if (!opening || !canRestore.current || !userId || course.descriptionAccess === "LOCKED") continue;
        const key = deviceCopyKey(userId, course.id);
        const copy = readDeviceCopy(key);
        if (!copy) continue;
        const decision = deviceCopyDecision(copy, print);
        if (decision === "drop") removeDeviceCopy(key);
        else if (decision === "ask") older[course.id] = copy;
        else {
          fromServer[course.id] = {
            ...desc,
            ...copy.text,
            labWork: copy.text.labWork ?? desc.labWork,
            entrepreneurialAspect: copy.text.entrepreneurialAspect ?? desc.entrepreneurialAspect,
            ...UNCHECKED,
          };
          sameText.delete(course.id);
          restored.push(course.code);
        }
      }

      markSaved(prints);
      setDescriptions((prev) =>
        Object.fromEntries(
          Object.entries(fromServer).map(([id, desc]) => {
            const here = prev[id];
            if (here && newerHere.has(id)) return [id, here];
            // Nothing changed on the server: keep a blank outcome line just added.
            return [id, here && sameText.has(id) ? { ...desc, ...textOf(here) } : desc];
          }),
        ),
      );
      setGraceResults((prev) => {
        const next: Record<string, GraceResult> = {};
        for (const [id, desc] of Object.entries(fromServer)) {
          const result = newerHere.has(id) ? prev[id] : desc.graceResult;
          if (result) next[id] = result;
        }
        return next;
      });
      if (opening) setOlderCopies(older);
      if (restored.length > 0) {
        toast.info(`Restored your unsaved text for ${restored.join(", ")}`, {
          description: "It was kept on this device and is being saved now.",
        });
      }
    } catch (error) {
      console.error("Failed to fetch courses:", error);
      if (opening) setLoadFailed(true);
    } finally {
      if (opening) setIsLoading(false);
    }
  }, [submissionId, userId, mark, keepLocal, lastSavedPrint, markSaved]);

  useEffect(() => {
    if (!submissionId || userLoading) return;
    const timeoutId = window.setTimeout(() => void fetchCourses(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [submissionId, userLoading, fetchCourses]);

  useEffect(() => {
    // A bulk change to the course list (upload, import, delete) is a save, so
    // it runs the checks it queued.
    const handleCoursesChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ submissionId?: string }>).detail;
      if (detail?.submissionId !== submissionId) return;
      void fetchCourses(false);
      if (!disabled) setGraceQueueVersion((version) => version + 1);
    };
    window.addEventListener("bulletin:courses-changed", handleCoursesChanged);
    return () =>
      window.removeEventListener(
        "bulletin:courses-changed",
        handleCoursesChanged,
      );
  }, [fetchCourses, submissionId, disabled]);

  // Follow checks running on the server (started by Submit, another tab or the
  // daily job) for up to about five minutes, refreshing results as they land.
  useEffect(() => {
    if (!submissionId) return;
    let cancelled = false;
    const checkedCount = (progress: GraceProgress | null) =>
      progress ? progress.compliant + progress.needsRevision + progress.error : 0;
    void (async () => {
      let progress = await refreshGraceProgress();
      let lastChecked = checkedCount(progress);
      for (let poll = 0; !cancelled && progress?.checking && poll < 60; poll += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 5000));
        if (cancelled) break;
        progress = await refreshGraceProgress();
        if (checkedCount(progress) !== lastChecked) {
          lastChecked = checkedCount(progress);
          await fetchCourses(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [submissionId, refreshGraceProgress, fetchCourses, graceProgressPollVersion]);

  // Queued checks run only when an editor asks: saving a description, a bulk
  // change to the course list, or "Run waiting checks". Opening the page never
  // runs one. Each call runs a small batch; repeat while any were run.
  useEffect(() => {
    if (!submissionId || disabled || graceQueueVersion === 0) return;
    let cancelled = false;
    const timeoutId = window.setTimeout(async () => {
      setIsProcessingGraceQueue(true);
      setGraceQueueNotice(null);
      try {
        while (!cancelled) {
          const response = await fetch("/api/grace-check/process", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ submissionId }),
          });
          if (response.status === 429) {
            const data = (await response.json().catch(() => null)) as
              | { retryAfterSeconds?: number }
              | null;
            setGraceQueueNotice(
              `Checks paused: too many were run in a short time. Run the waiting checks again in ${data?.retryAfterSeconds ?? 60} seconds.`,
            );
            break;
          }
          if (!response.ok) {
            setGraceQueueNotice(CHECKS_COULD_NOT_RUN);
            break;
          }
          const data = (await response.json()) as {
            processed: number;
            progress: GraceProgress | null;
          };
          if (cancelled) break;
          setGraceProgress(data.progress);
          if (data.processed === 0) break;
          await fetchCourses(false);
        }
      } catch (error) {
        console.error("Running the waiting GRACE checks failed:", error);
        if (!cancelled) setGraceQueueNotice(CHECKS_COULD_NOT_RUN);
      } finally {
        if (!cancelled) {
          setIsProcessingGraceQueue(false);
          // Checks another tab or job had already claimed finish there.
          setGraceProgressPollVersion((version) => version + 1);
        }
      }
    }, 750);
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [submissionId, disabled, fetchCourses, graceQueueVersion]);

  const updateDescription = (
    courseId: string,
    field: keyof CourseDescription,
    value: unknown,
  ) => {
    const invalidatesGrace =
      field === "courseContent" || field === "learningOutcomes";
    setDescriptions((prev) => ({
      ...prev,
      [courseId]: { ...prev[courseId], [field]: value, ...(invalidatesGrace && UNCHECKED) },
    }));
    if (invalidatesGrace) {
      setGraceResults((prev) => {
        const next = { ...prev };
        delete next[courseId];
        return next;
      });
      setGraceErrors((prev) => {
        const next = { ...prev };
        delete next[courseId];
        return next;
      });
    }
  };

  const addLearningOutcome = (courseId: string) => {
    const current = descriptions[courseId]?.learningOutcomes || [];
    updateDescription(courseId, "learningOutcomes", [...current, ""]);
  };

  const removeLearningOutcome = async (courseId: string, index: number) => {
    const current = descriptions[courseId]?.learningOutcomes || [];
    const text = current[index]?.trim() ?? "";
    // An empty line is unsaved typing and goes at once.
    if (text) {
      const confirmed = await confirmDelete({
        title: "Delete this learning outcome?",
        description: `"${text.length > 160 ? `${text.slice(0, 160)}...` : text}" is removed from this course's description when it saves.`,
        actionLabel: "Delete learning outcome",
      });
      if (!confirmed) return;
    }
    const latest = descriptions[courseId]?.learningOutcomes || current;
    updateDescription(courseId, "learningOutcomes", latest.filter((_, i) => i !== index));
  };

  const updateLearningOutcome = (
    courseId: string,
    index: number,
    value: string,
  ) => {
    const current = descriptions[courseId]?.learningOutcomes || [];
    const newOutcomes = [...current];
    newOutcomes[index] = value;
    updateDescription(courseId, "learningOutcomes", newOutcomes);
  };

  const saveAndClose = async (courseId: string) => {
    const result = await save(courseId, { force: true });
    if (!result.ok) return;
    setGraceQueueVersion((version) => version + 1);
    setActiveDialogCourseId((open) => (open === courseId ? null : open));
  };

  // Closing never drops typing: what is left is sent at once.
  const closeDialog = (courseId: string) => {
    if (saves.dirty.has(courseId) && !disabled) void save(courseId);
    setActiveDialogCourseId(null);
  };

  const dropOlderCopy = (courseId: string) => {
    if (userId && !saves.dirty.has(courseId)) removeDeviceCopy(deviceCopyKey(userId, courseId));
    setOlderCopies((prev) => {
      const next = { ...prev };
      delete next[courseId];
      return next;
    });
  };

  const putOlderCopyBack = (courseId: string) => {
    const copy = olderCopies[courseId];
    if (!copy) return;
    updateDescription(courseId, "learningOutcomes", copy.text.learningOutcomes);
    updateDescription(courseId, "courseContent", copy.text.courseContent);
    if (copy.text.labWork !== undefined) updateDescription(courseId, "labWork", copy.text.labWork);
    if (copy.text.entrepreneurialAspect !== undefined) {
      updateDescription(courseId, "entrepreneurialAspect", copy.text.entrepreneurialAspect);
    }
    setOlderCopies((prev) => {
      const next = { ...prev };
      delete next[courseId];
      return next;
    });
  };

  const checkGraceCompliance = async (courseId: string) => {
    const desc = descriptions[courseId];
    if (!desc?.courseContent?.trim()) return;
    const checked = descriptionPrint(textOf(desc));

    setGraceChecking(courseId);
    setGraceErrors((prev) => {
      const next = { ...prev };
      delete next[courseId];
      return next;
    });
    setGraceResults((prev) => {
      const next = { ...prev };
      delete next[courseId];
      return next;
    });

    try {
      const saved = await save(courseId, { force: true });
      if (!saved.ok) throw new Error(`The text isn't saved yet. ${saved.message}`);
      const res = await fetch("/api/grace-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "course",
          courseId,
        }),
      });

      if (res.ok) {
        const result: GraceResult = await res.json();
        // Typing during the check makes the result about older text.
        if (textsRef.current[courseId] && descriptionPrint(textsRef.current[courseId]) !== checked) {
          toast.info("You changed the text while GRACE was checking it. Check it again.");
          return;
        }
        setGraceResults((prev) => ({ ...prev, [courseId]: result }));
        setDescriptions((prev) => ({
          ...prev,
          [courseId]: {
            ...prev[courseId],
            gracePass: result.passed,
            graceResult: result,
            graceStatus: result.passed ? "COMPLIANT" : "NEEDS_REVISION",
          },
        }));
      } else {
        const error = (await res.json().catch(() => null)) as
          | { error?: string }
          | null;
        setGraceErrors((prev) => ({
          ...prev,
          [courseId]:
            error?.error || "The GRACE service could not complete the check.",
        }));
      }
    } catch (error) {
      setGraceErrors((prev) => ({
        ...prev,
        [courseId]:
          error instanceof Error && !(error instanceof TypeError)
            ? error.message
            : "The GRACE service couldn't be reached. Try again in a minute.",
      }));
    } finally {
      setGraceChecking(null);
      void refreshGraceProgress();
    }
  };

  const applyGraceSuggestion = (courseId: string, content: string) => {
    updateDescription(courseId, "courseContent", content);
    toast.success("Corrected course description applied", {
      description: "Review it, make any edits you need, then run GRACE again.",
    });
  };

  // Group courses by level
  const coursesByLevel = courses.reduce(
    (acc, course) => {
      if (!acc[course.level]) acc[course.level] = [];
      acc[course.level].push(course);
      return acc;
    },
    {} as Record<number, CourseWithDescription[]>,
  );

  // Courses the server refused, named beside the save status.
  const refusedCodes = courses
    .filter((course) => saves.problemFor(course.id)?.retry === false)
    .map((course) => course.code)
    .join(", ");

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center h-48">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  if (loadFailed) {
    return <ErrorState title="Couldn't load the courses." onRetry={() => void fetchCourses()} />;
  }

  if (courses.length === 0) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center h-48 text-muted-foreground">
          <FileText className="h-6 w-6 mr-2" />
          No courses found. Add courses in the Course Structure section first.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5" />
          <CardTitle>Course Details</CardTitle>
          {!disabled && (
            <span className="ml-auto">
              <SaveStatus state={saves.overall()} savedAt={saves.lastSavedAt} note={refusedCodes ? `Not saved: ${refusedCodes}` : undefined} />
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          {GRACE_SUBMISSION_REQUIRED ? (
            <>
              All course descriptions should be <strong>GRACE compliant</strong>{" "}
              as proposed by the Vice Chancellor.
            </>
          ) : (
            <>
              GRACE guidance is temporarily optional. Descriptions can be saved
              and the bulletin can be submitted without a completed GRACE check.
            </>
          )}
        </p>
      </CardHeader>
      <CardContent>
        {graceProgress && graceProgress.total > 0 && (
          <div className="mb-4 rounded-lg border bg-muted/30 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {(isProcessingGraceQueue || graceProgress.checking > 0) && (
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
              )}
              <span className="font-medium">
                {(isProcessingGraceQueue || graceProgress.checking > 0) && "Checking — "}
                {graceProgress.compliant + graceProgress.needsRevision} of{" "}
                {graceProgress.total - graceProgress.missing} courses checked —{" "}
                {graceProgress.compliant} compliant
                {graceProgress.needsRevision > 0 && (
                  <span className="text-amber-700">
                    , {graceProgress.needsRevision} require review
                  </span>
                )}
              </span>
              {graceProgress.pending > 0 && (
                <span className="text-blue-700">
                  {graceProgress.pending} waiting for a check
                </span>
              )}
              {graceProgress.error > 0 && (
                <span className="text-destructive">
                  {graceProgress.error} need to be retried
                </span>
              )}
              {graceProgress.missing > 0 && (
                <span className="text-muted-foreground">
                  {graceProgress.missing} have no description yet
                </span>
              )}
              {!disabled &&
                !isProcessingGraceQueue &&
                graceProgress.pending + graceProgress.error > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ml-auto h-7"
                    onClick={() => setGraceQueueVersion((version) => version + 1)}
                  >
                    Run waiting checks
                  </Button>
                )}
            </div>
            {graceQueueNotice && (
              <p className="mt-2 text-amber-700">{graceQueueNotice}</p>
            )}
          </div>
        )}
        {Object.entries(coursesByLevel)
          .sort(([a], [b]) => parseInt(a) - parseInt(b))
          .map(([level, levelCourses]) => (
            <div key={level} className="mb-6">
              <h3 className="font-semibold text-lg mb-3">{level} Level</h3>
              <div className="grid gap-2">
                {levelCourses
                  .sort((a, b) => a.code.localeCompare(b.code))
                  .map((course) => {
                    const desc = descriptions[course.id] || {
                      learningOutcomes: [],
                      courseContent: "",
                      labWork: "",
                      entrepreneurialAspect: "",
                      gracePass: false,
                      graceResult: null,
                      graceStatus: "PENDING" as const,
                    };

                    const hasGraceResult = graceResults[course.id];
                    const isPassed = hasGraceResult?.passed;
                    // W16: a course another department teaches is read-only here.
                    const sharing = sharingNote(course);
                    const readOnly = disabled || sharing?.locked === true;
                    const problem = saves.problemFor(course.id);
                    const olderCopy = readOnly ? undefined : olderCopies[course.id];

                    return (
                      <div
                        key={course.id}
                        className="flex items-center justify-between border rounded-lg p-3 bg-card shadow-sm"
                      >
                        <div className="flex items-center gap-3">
                          <Badge
                            variant="outline"
                            className="w-20 justify-center"
                          >
                            {course.code}
                          </Badge>
                          <div>
                            <div className="font-medium">
                              {course.title}{" "}
                              <span className="text-muted-foreground font-normal text-sm">
                                ({course.units} units)
                              </span>
                            </div>
                            <div className="flex items-center gap-2 mt-1">
                              {desc.courseContent ? (
                                <Badge variant="secondary" className="text-xs">
                                  Content added
                                </Badge>
                              ) : (
                                <Badge
                                  variant="secondary"
                                  className="bg-muted text-muted-foreground text-xs"
                                >
                                  No content
                                </Badge>
                              )}

                              {desc.graceStatus === "CHECKING" ||
                              desc.graceStatus === "PENDING" ||
                              graceChecking === course.id ? (
                                desc.courseContent ? (
                                  <Badge
                                    variant="outline"
                                    className="text-xs text-blue-700 border-blue-200 bg-blue-50"
                                  >
                                    {desc.graceStatus === "CHECKING" ||
                                    graceChecking === course.id ||
                                    isProcessingGraceQueue ? (
                                      <>
                                        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                                        Checking
                                      </>
                                    ) : (
                                      "Waiting for GRACE check"
                                    )}
                                  </Badge>
                                ) : null
                              ) : hasGraceResult ? (
                                <Badge
                                  variant={isPassed ? "default" : "destructive"}
                                  className={
                                    isPassed
                                      ? "bg-green-600 hover:bg-green-700 text-xs"
                                      : "text-xs"
                                  }
                                >
                                  {isPassed
                                    ? "GRACE compliant"
                                    : hasGraceResult.suggestedContent?.trim()
                                      ? "Correction available"
                                      : "Correction required"}
                                </Badge>
                              ) : desc.graceStatus === "ERROR" ? (
                                <Badge
                                  variant="destructive"
                                  className="text-xs"
                                >
                                  Check failed — retry required
                                </Badge>
                              ) : null}
                            </div>
                            {(problem || olderCopy) && (
                              <p className="mt-1 text-xs font-medium text-red-700 dark:text-red-400">
                                {problem ? "Not saved yet: your text is kept on this device" : "You have unsaved text for this course on this device"}
                              </p>
                            )}
                            {sharing && (
                              <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                                {sharing.locked ? (
                                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                ) : (
                                  <Share2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                )}
                                {sharing.locked
                                  ? `Taught by ${course.sharedOwner ?? (course.isGeneralEducation ? "the General Education desk" : "another department")}`
                                  : `Shared: ${course.sharedWithProgrammes} programmes use this description`}
                              </p>
                            )}
                          </div>
                        </div>

                        <Dialog
                          open={activeDialogCourseId === course.id}
                          onOpenChange={(open) =>
                            open ? setActiveDialogCourseId(course.id) : closeDialog(course.id)
                          }
                        >
                          <DialogTrigger asChild>
                            <Button variant="outline" size="sm">
                              {readOnly ? (
                                <FileText className="h-4 w-4 mr-2" />
                              ) : (
                                <Pencil className="h-4 w-4 mr-2" />
                              )}
                              {readOnly ? "View Details" : "Edit Details"}
                            </Button>
                          </DialogTrigger>
                          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
                            <DialogHeader>
                              <DialogTitle className="flex items-center gap-2 text-xl">
                                <Badge variant="outline">{course.code}</Badge>
                                {course.title}
                              </DialogTitle>
                            </DialogHeader>

                            {sharing && (
                              <p className="flex items-start gap-2 rounded-md border bg-muted/50 p-3 text-sm text-muted-foreground">
                                {sharing.locked ? (
                                  <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                                ) : (
                                  <Share2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                                )}
                                {sharing.text}
                              </p>
                            )}

                            {olderCopy && (
                              <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
                                <p>
                                  You typed text here on {formatDateTime(new Date(olderCopy.at))} that never saved, and the course has
                                  changed since. Below is the course as it is now.
                                </p>
                                <details>
                                  <summary className="cursor-pointer font-medium">See your text</summary>
                                  <div className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap text-muted-foreground">
                                    {[
                                      ...olderCopy.text.learningOutcomes.filter((item) => item.trim()).map((item, index) => `${index + 1}. ${item}`),
                                      olderCopy.text.courseContent,
                                      olderCopy.text.labWork,
                                      olderCopy.text.entrepreneurialAspect,
                                    ]
                                      .filter((part) => part?.trim())
                                      .join("\n\n")}
                                  </div>
                                </details>
                                <div className="flex flex-wrap gap-2">
                                  <Button type="button" size="sm" variant="outline" onClick={() => putOlderCopyBack(course.id)}>
                                    Use my text
                                  </Button>
                                  <Button type="button" size="sm" variant="ghost" onClick={() => dropOlderCopy(course.id)}>
                                    Keep the course as it is
                                  </Button>
                                </div>
                              </div>
                            )}

                            <div className="space-y-6 pt-2">
                              {/* Decision 10 (December 2, 2026): a Babcock course's innovation. */}
                              <InnovationFields
                                course={course}
                                national={nationalInfo?.national ?? null}
                                presentCodes={courses.map((item) => item.code)}
                                readOnly={readOnly}
                              />
                              {/* F4: DAP's exemption from the GRACE gate, with its reason. */}
                              <GraceExemption
                                courseId={course.id}
                                reason={course.graceExemption?.reason ?? null}
                                canGrant={currentUser?.role === "SUPER_ADMIN"}
                                onChanged={(reason) =>
                                  setCourses((prev) =>
                                    prev.map((item) => (item.id === course.id ? { ...item, graceExemption: reason ? { reason } : null } : item)),
                                  )
                                }
                              />
                              {/* B11: an AI first draft for a course still without its text. */}
                              {!readOnly &&
                                (!desc.courseContent?.trim() || desc.learningOutcomes.filter((item) => item.trim()).length < 3) && (
                                  <AiFirstDraft
                                    courseId={course.id}
                                    onUse={(outcomes, content) => {
                                      updateDescription(course.id, "learningOutcomes", outcomes);
                                      updateDescription(course.id, "courseContent", content);
                                    }}
                                  />
                                )}
                              {/* Learning Outcomes */}
                              <div className="space-y-2" role="group" aria-labelledby={`${course.id}-outcomes`}>
                                <p id={`${course.id}-outcomes`} className="text-sm font-semibold">
                                  Learning Outcomes
                                </p>
                                <FieldHelp field="learningOutcomes" value={desc.learningOutcomes} />
                                <p className="text-xs text-muted-foreground">
                                  At the end of this course, students should be
                                  able to:
                                </p>
                                {desc.learningOutcomes.map((outcome, index) => (
                                  <div
                                    key={index}
                                    className="flex items-start gap-2"
                                  >
                                    <span className="text-sm text-muted-foreground mt-2 w-6 shrink-0">
                                      {index + 1}.
                                    </span>
                                    <Input
                                      value={outcome}
                                      onChange={(e) =>
                                        updateLearningOutcome(
                                          course.id,
                                          index,
                                          e.target.value,
                                        )
                                      }
                                      placeholder="Enter learning outcome..."
                                      aria-label={`Learning outcome ${index + 1}`}
                                      disabled={readOnly}
                                      className="flex-1"
                                    />
                                    {!readOnly && (
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={() =>
                                          void removeLearningOutcome(
                                            course.id,
                                            index,
                                          )
                                        }
                                        className="text-muted-foreground hover:text-destructive shrink-0"
                                        aria-label={`Delete learning outcome ${index + 1}`}
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </Button>
                                    )}
                                  </div>
                                ))}
                                {!readOnly && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() =>
                                      addLearningOutcome(course.id)
                                    }
                                    className="mt-2"
                                  >
                                    <Plus className="h-4 w-4 mr-1" />
                                    Add Outcome
                                  </Button>
                                )}
                              </div>

                              <Separator />

                              {/* Course Description */}
                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <div>
                                    <label htmlFor={`${course.id}-content`} className="text-sm font-semibold">
                                      Course Description
                                    </label>
                                    <FieldHelp field="courseContent" value={desc.courseContent} />
                                    <p className="text-xs text-muted-foreground">
                                      GRACE checks this description: at least 150 words,
                                      with each of the five GRACE pillars in the writing.
                                    </p>
                                  </div>
                                  {!readOnly && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() =>
                                        checkGraceCompliance(course.id)
                                      }
                                      disabled={
                                        graceChecking === course.id ||
                                        !desc.courseContent?.trim()
                                      }
                                    >
                                      {graceChecking === course.id ? (
                                        <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                                      ) : (
                                        <ShieldCheck className="h-4 w-4 mr-1" />
                                      )}
                                      Check GRACE
                                    </Button>
                                  )}
                                </div>
                                <Textarea
                                  id={`${course.id}-content`}
                                  value={desc.courseContent}
                                  onChange={(e) => updateDescription(course.id, "courseContent", e.target.value)}
                                  placeholder="Describe the course content, topics covered, and key learning areas. Keep the description GRACE compliant: clear, structured, and focused on student outcomes."
                                  disabled={readOnly}
                                  rows={5}
                                />

                                {/* GRACE Compliance Feedback */}
                                {graceResults[course.id] && (
                                  <div className="mt-2">
                                    <GraceResultDisplay
                                      result={graceResults[course.id]}
                                      onApplySuggestion={
                                        readOnly
                                          ? undefined
                                          : (content) =>
                                              applyGraceSuggestion(
                                                course.id,
                                                content,
                                              )
                                      }
                                    />
                                  </div>
                                )}
                                {graceErrors[course.id] && (
                                  <p className="mt-2 text-sm text-destructive" role="alert">
                                    GRACE couldn&apos;t check it. {graceErrors[course.id]}
                                  </p>
                                )}
                              </div>

                              {/* Lab Work (optional) */}
                              <div className="space-y-2 pb-2">
                                <label htmlFor={`${course.id}-lab`} className="text-sm font-semibold">
                                  Lab Work{" "}
                                  <span className="text-muted-foreground font-normal">
                                    (if applicable)
                                  </span>
                                </label>
                                <Textarea
                                  id={`${course.id}-lab`}
                                  value={desc.labWork}
                                  onChange={(e) =>
                                    updateDescription(
                                      course.id,
                                      "labWork",
                                      e.target.value,
                                    )
                                  }
                                  placeholder="Describe practical/lab work requirements..."
                                  disabled={readOnly}
                                  rows={2}
                                />
                              </div>

                              {/* Entrepreneurial/Practical Aspect */}
                              <div className="space-y-2 pb-2">
                                <label htmlFor={`${course.id}-entrepreneurial`} className="text-sm font-semibold">
                                  Entrepreneurial/Practical Aspect{" "}
                                  <span className="text-muted-foreground font-normal">
                                    (if applicable)
                                  </span>
                                </label>
                                <p className="text-xs text-muted-foreground">
                                  Describe how students can apply this course
                                  commercially, in industry, or in real-world
                                  scenarios.
                                </p>
                                <Textarea
                                  id={`${course.id}-entrepreneurial`}
                                  value={desc.entrepreneurialAspect}
                                  onChange={(e) =>
                                    updateDescription(
                                      course.id,
                                      "entrepreneurialAspect",
                                      e.target.value,
                                    )
                                  }
                                  placeholder="Describe entrepreneurial applications, practical industry use cases, or commercial opportunities related to this course..."
                                  disabled={readOnly}
                                  rows={3}
                                />
                              </div>
                            </div>

                            <DialogFooter className="sticky bottom-0 mt-4 border-t bg-background pt-4 sm:items-center">
                              {!readOnly && (
                                <div className="mr-auto space-y-1">
                                  <SaveStatus
                                    state={saves.stateFor(course.id)}
                                    savedAt={saves.savedAtFor(course.id)}
                                    note={problem && !problem.retry ? "Not saved" : undefined}
                                  />
                                  {problem && (
                                    <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                                      {problem.message} Your text is kept on this device.
                                    </p>
                                  )}
                                </div>
                              )}
                              {/* It saves as you type, so there is nothing to cancel. */}
                              <Button variant="outline" onClick={() => closeDialog(course.id)}>
                                Close
                              </Button>
                              {!readOnly && (
                                <Button
                                  onClick={() => void saveAndClose(course.id)}
                                  disabled={saves.saving.has(course.id)}
                                >
                                  {saves.saving.has(course.id) ? (
                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                  ) : (
                                    <Save className="h-4 w-4 mr-2" />
                                  )}
                                  Save & Close
                                </Button>
                              )}
                            </DialogFooter>
                          </DialogContent>
                        </Dialog>
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}
      </CardContent>
      {deleteDialog}
    </Card>
  );
}

export default CourseDescriptionForm;
