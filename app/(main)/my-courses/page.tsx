"use client";

/**
 * Task G2: a lecturer's page. Only the courses their Head of Department gave
 * them: write the learning outcomes (one per line, at least three) and the
 * course content, check it with GRACE, then mark it "Ready for my Head".
 * The Head accepts it or returns it with a note.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Lock, Send, Sparkles } from "lucide-react";
import { useUser } from "@/contexts/user-context";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TRY_AGAIN } from "@/lib/messages";
import { AiFirstDraft } from "@/components/courses/ai-first-draft";
import { type GraceResult, GraceResultDisplay } from "@/components/courses/grace-result";
import { FieldHelp } from "@/components/forms/field-help";
import { SaveStatus } from "@/components/shared/save-status";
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

type Status = "ASSIGNED" | "READY" | "ACCEPTED" | "RETURNED";
type Item = {
  id: string;
  status: Status;
  note: string | null;
  programme: string;
  canEdit: boolean;
  heldReason: string | null;
  course: {
    id: string;
    code: string;
    title: string;
    units: number;
    level: number;
    learningOutcomes: string[];
    courseContent: string;
    graceStatus: string | null;
    gracePass: boolean;
    graceResult: GraceResult | null;
  };
};

const STATUS_WORDS: Record<Status, string> = {
  ASSIGNED: "With you",
  READY: "With your Head",
  ACCEPTED: "Accepted by your Head",
  RETURNED: "Returned to you",
};

/** What opens in the boxes: the saved text, or newer text kept on this device. */
function openingText(item: Item, userId: string): { text: DescriptionText; older: DeviceCopy | null; restored: boolean } {
  const saved: DescriptionText = { learningOutcomes: item.course.learningOutcomes, courseContent: item.course.courseContent };
  const key = deviceCopyKey(userId, item.course.id);
  const copy = item.canEdit ? readDeviceCopy(key) : null;
  if (!copy) return { text: saved, older: null, restored: false };
  const decision = deviceCopyDecision(copy, descriptionPrint(saved));
  if (decision === "restore") return { text: copy.text, older: null, restored: true };
  if (decision === "ask") return { text: saved, older: copy, restored: false };
  removeDeviceCopy(key);
  return { text: saved, older: null, restored: false };
}

function CourseCard({ item, userId, onChanged }: { item: Item; userId: string; onChanged: () => void }) {
  const courseId = item.course.id;
  const [opening] = useState(() => openingText(item, userId));
  const [older, setOlder] = useState(opening.older);
  const [outcomes, setOutcomes] = useState(opening.text.learningOutcomes.join("\n"));
  const [content, setContent] = useState(opening.text.courseContent);
  const [busy, setBusy] = useState<string | null>(null);
  const [graceError, setGraceError] = useState<string | null>(null);
  // A result belongs to the text it was given for.
  const [grace, setGrace] = useState<{ result: GraceResult; print: string } | null>(() =>
    item.course.graceResult
      ? {
          result: item.course.graceResult,
          print: descriptionPrint({ learningOutcomes: item.course.learningOutcomes, courseContent: item.course.courseContent }),
        }
      : null,
  );
  const text = useMemo<DescriptionText>(() => ({ learningOutcomes: outcomes.split("\n"), courseContent: content }), [outcomes, content]);
  const lines = text.learningOutcomes.map((line) => line.trim()).filter(Boolean);
  const print = descriptionPrint(text);

  const texts = useMemo(() => ({ [courseId]: text }), [courseId, text]);
  const [initialSaved] = useState(() => ({
    [courseId]: descriptionPrint({ learningOutcomes: item.course.learningOutcomes, courseContent: item.course.courseContent }),
  }));
  const saves = useDescriptionSaves({ userId, enabled: item.canEdit, texts, initialSaved });
  const dirty = saves.dirty.has(courseId);
  const problem = saves.problemFor(courseId);

  const saveFirst = async () => {
    setBusy("save");
    const result = await saves.save(courseId);
    setBusy(null);
    return result.ok;
  };

  const check = async () => {
    setGraceError(null);
    if (!(await saveFirst())) return;
    setBusy("grace");
    try {
      const res = await fetch("/api/grace-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "course", courseId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setGraceError(body.error ?? TRY_AGAIN);
        return;
      }
      setGrace({ result: body as GraceResult, print });
    } catch {
      setGraceError(`The site couldn't be reached. ${TRY_AGAIN}`);
    } finally {
      setBusy(null);
    }
  };

  const ready = async () => {
    if (!(await saveFirst())) return;
    setBusy("ready");
    try {
      const res = await fetch(`/api/lecturer/courses/${item.id}/ready`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't send it to your Head", { description: body.error ?? TRY_AGAIN });
        return;
      }
      toast.success(`${item.course.code} is with your Head of Department`);
      onChanged();
    } catch {
      toast.error("Couldn't send it to your Head", { description: `The site couldn't be reached. ${TRY_AGAIN}` });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">
          {item.course.code}: {item.course.title}
        </CardTitle>
        <CardDescription>
          {item.programme} · {item.course.level} level · {item.course.units} unit{item.course.units === 1 ? "" : "s"} · <span className="font-medium">{item.heldReason ? "Read only for now" : STATUS_WORDS[item.status]}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {item.heldReason && (
          <p className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
            <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {item.heldReason}
          </p>
        )}
        {item.status === "RETURNED" && item.note && (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
            Your Head&apos;s note: {item.note}
          </p>
        )}
        {opening.restored && (
          <p className="rounded-md border bg-muted/50 p-2 text-sm text-muted-foreground">
            Your unsaved text from last time was kept on this device and is back in the boxes below.
          </p>
        )}
        {older && item.canEdit && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
            <p>
              You typed text here on {formatDateTime(new Date(older.at))} that never saved, and the course has changed since. Below is
              the course as it is now.
            </p>
            <details>
              <summary className="cursor-pointer font-medium">See your text</summary>
              <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap text-muted-foreground">
                {[older.text.learningOutcomes.join("\n"), older.text.courseContent].filter((part) => part.trim()).join("\n\n")}
              </p>
            </details>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setOutcomes(older.text.learningOutcomes.join("\n"));
                  setContent(older.text.courseContent);
                  setOlder(null);
                }}
              >
                Use my text
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (!dirty) removeDeviceCopy(deviceCopyKey(userId, courseId));
                  setOlder(null);
                }}
              >
                Keep the course as it is
              </Button>
            </div>
          </div>
        )}
        {/* B11: an AI first draft while the course has no text yet. */}
        {item.canEdit && (!content.trim() || lines.length < 3) && (
          <AiFirstDraft
            courseId={item.course.id}
            onUse={(draftOutcomes, draftContent) => {
              setOutcomes(draftOutcomes.join("\n"));
              setContent(draftContent);
            }}
          />
        )}
        <div className="space-y-1">
          <Label htmlFor={`${item.id}-outcomes`}>At the end of this course, students should be able to: (one per line, at least three)</Label>
          <Textarea id={`${item.id}-outcomes`} value={outcomes} rows={5} disabled={!item.canEdit} onChange={(event) => setOutcomes(event.target.value)} />
          <FieldHelp field="learningOutcomes" value={lines} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${item.id}-content`}>Course content</Label>
          <FieldHelp field="courseContent" value={content} />
          <p className="text-xs text-muted-foreground">
            GRACE checks this text: at least 150 words, with each of its five pillars in the writing: Global Relevance, Research Focus,
            Adventist Rooted, Competent Community and Entrepreneurship.
          </p>
          <Textarea id={`${item.id}-content`} value={content} rows={8} disabled={!item.canEdit} onChange={(event) => setContent(event.target.value)} />
        </div>
        {grace && grace.print === print && (
          <GraceResultDisplay result={grace.result} onApplySuggestion={item.canEdit ? setContent : undefined} />
        )}
        {graceError && (
          <p role="alert" className="text-sm text-destructive">
            GRACE couldn&apos;t check it. {graceError}
          </p>
        )}
        {item.canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => void saveFirst()} disabled={!dirty || busy !== null}>
              {busy === "save" && <Loader2 className="animate-spin" />} Save
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void check()} disabled={!content.trim() || busy !== null}>
              {busy === "grace" ? <Loader2 className="animate-spin" /> : <Sparkles />} Check with GRACE
            </Button>
            <Button type="button" size="sm" onClick={() => void ready()} disabled={!content.trim() || lines.length < 3 || busy !== null}>
              {busy === "ready" ? <Loader2 className="animate-spin" /> : <Send />} Ready for my Head
            </Button>
            <SaveStatus
              state={saves.stateFor(courseId)}
              savedAt={saves.savedAtFor(courseId)}
              note={problem && !problem.retry ? "Not saved" : undefined}
            />
            {problem && (
              <p role="alert" className="w-full text-xs text-red-700 dark:text-red-400">
                {problem.message} Your text is kept on this device.
              </p>
            )}
          </div>
        ) : item.heldReason ? null : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            {item.status === "ACCEPTED"
              ? "Your Head accepted it. Nothing more to do."
              : item.status === "READY"
                ? "It is with your Head of Department now."
                : "Your department has submitted this programme, so the course can't be edited now."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default function MyCoursesPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useUser();
  const allowed = currentUser?.role === "LECTURER";
  const [items, setItems] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!userLoading && currentUser && !allowed) router.push("/dashboard");
  }, [userLoading, currentUser, allowed, router]);

  const load = useCallback(async () => {
    const res = await fetch("/api/lecturer/courses").catch(() => null);
    if (!res?.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setItems((await res.json()).courses);
  }, []);
  useEffect(() => {
    if (!allowed) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [allowed, load]);

  if (!allowed) return null;
  if (failed) return <ErrorState title="Couldn't load your courses." onRetry={() => void load()} />;
  if (!items) return <TableSkeleton columns={3} rows={4} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="My Courses"
        description="The courses your Head of Department gave you. Write each one's outcomes and content, check it with GRACE, then send it to your Head. Your work saves as you type."
      />
      {items.length === 0 ? (
        <EmptyState title="No courses yet" description="Your Head of Department hasn't given you a course yet." />
      ) : (
        items.map((item) => <CourseCard key={`${item.id}-${item.status}`} item={item} userId={currentUser.id} onChanged={() => void load()} />)
      )}
    </div>
  );
}
