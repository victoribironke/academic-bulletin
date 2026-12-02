"use client";

/**
 * The New policy tab of the Academic Policy page (site restructure, Stage 3,
 * December 2, 2026; lib/policy/suggestions.ts): the dates, every suggestion
 * this person may see with what they may do about it, a way to suggest, and
 * the new policy as the accepted suggestions make it.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarDays, Check, FilePlus2, GitMerge, Loader2, PencilLine, RotateCcw, ShieldAlert, X } from "lucide-react";
import { PolicyBlocks } from "@/components/policy/policy-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/shared/states";
import { useUser } from "@/contexts/user-context";
import { parseBlocks } from "@/lib/policy/markdown";
import { formatDate, formatDateWithDay } from "@/lib/dates/format";
import { cn } from "@/lib/utils";
import type { NewPolicy, SuggestionList, SuggestionView } from "@/lib/policy/suggestions";
import type { DraftView } from "@/lib/policy/draft";
import { PolicyDraftPanel } from "@/components/policy/policy-draft";

type Section = { id: string; level: 1 | 2 | 3; title: string; body: string };

const STAGE_LINES: Record<SuggestionList["stage"], (w: SuggestionList["window"]) => string> = {
  BEFORE: (w) =>
    `The Super Administrator is drafting it. Heads and Deans read the draft, comment and suggest changes from ${formatDateWithDay(w.opens)} to ${formatDateWithDay(w.closes)}. Academic Planning's own suggestions are here already.`,
  SUGGESTING: (w) =>
    `The draft is open for comments and suggestions until ${formatDateWithDay(w.closes)}. Heads comment and suggest; each Dean endorses or declines the school's suggestions.`,
  CONSOLIDATING: (w) => `Suggestions have closed. Academic Planning is deciding each one, until ${formatDateWithDay(w.consolidationCloses)}.`,
  APPROVING: (w) => `The new policy goes to the Super Administrator for approval by ${formatDateWithDay(w.approveBy)}, then to Senate.`,
};

const STATUS_STYLES: Record<string, string> = {
  SUGGESTED: "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-200",
  ENDORSED: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200",
  ACCEPTED: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200",
  MERGED: "border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-200",
};

async function send(url: string, method: string, body: unknown): Promise<boolean> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (res?.ok) return true;
  const data = await res?.json().catch(() => null);
  toast.error(data?.error ?? "Couldn't save that. Try again.");
  return false;
}

export function NewPolicyTab() {
  const [list, setList] = useState<SuggestionList | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState<"mine" | "all" | "waiting">("all");
  const [composer, setComposer] = useState<{ kind: "CHANGE" | "NEW_SECTION"; edit?: SuggestionView; sectionId?: string } | null>(null);
  const [step, setStep] = useState<{ action: string; row: SuggestionView } | null>(null);
  // DAP, December 2, 2026: the draft first, then the suggestions, then the policy they make.
  const [view, setView] = useState<"draft" | "suggestions" | "built">("draft");
  const [draftView, setDraftView] = useState<DraftView | null>(null);
  const [datesOpen, setDatesOpen] = useState(false);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/policy/suggestions", { cache: "no-store" }).then((res) => (res.ok ? res.json() : Promise.reject(res.status))),
      fetch("/api/policy").then((res) => (res.ok ? res.json() : Promise.reject(res.status))),
      fetch("/api/policy/draft", { cache: "no-store" }).then((res) => (res.ok ? res.json() : Promise.reject(res.status))),
    ])
      .then(([suggestions, policy, draft]: [SuggestionList, { sections: Section[] }, DraftView]) => {
        if (cancelled) return;
        setList(suggestions);
        setDraftView(draft);
        // Suggestions are made against the draft once it has begun.
        setSections(draft.draft?.sections ?? policy.sections);
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const order = useMemo(() => new Map(sections.map((section, index) => [section.id, index])), [sections]);
  const shown = useMemo(() => {
    const rows = (list?.suggestions ?? []).filter((row) =>
      filter === "mine" ? row.mine : filter === "waiting" ? row.can.endorse || row.can.accept : row.status !== "WITHDRAWN" || row.mine,
    );
    return [...rows].sort((a, b) => (order.get(a.sectionId ?? "") ?? 9999) - (order.get(b.sectionId ?? "") ?? 9999) || b.createdAt.localeCompare(a.createdAt));
  }, [list, filter, order]);
  const waiting = (list?.suggestions ?? []).filter((row) => row.can.endorse || row.can.accept).length;

  if (failed) return <ErrorState onRetry={refresh} />;
  if (!list) return <TableSkeleton columns={2} rows={5} />;
  const { counts, can, window, stage, approved } = list;

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm font-medium">The new Academic Policy goes to Senate with the new bulletin.</p>
            <p className="text-sm text-muted-foreground">{STAGE_LINES[stage](window)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {can.setDates && (
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setDatesOpen(true)}>
                <CalendarDays className="size-4" /> Dates
              </Button>
            )}
            <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="What to show">
              {(
                [
                  ["draft", "The draft"],
                  ["suggestions", "Suggestions"],
                  ["built", "With accepted suggestions"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={view === key}
                  onClick={() => setView(key)}
                  className={cn("rounded-md px-3 py-1 text-sm", view === key ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className="text-sm tabular-nums">
          <span className="font-semibold">{counts.total}</span> suggestion{counts.total === 1 ? "" : "s"} · {counts.withDeans} with Deans · {counts.endorsed} endorsed ·{" "}
          {counts.accepted} accepted · {counts.merged} merged · {counts.declined} declined
        </p>
        {can.approve && <ApproveBar approved={approved} onDone={refresh} />}
      </div>

      {view === "draft" && draftView ? (
        <PolicyDraftPanel
          view={draftView}
          canSuggest={can.suggest}
          onSuggest={(sectionId) => setComposer({ kind: "CHANGE", sectionId })}
          onChanged={refresh}
        />
      ) : view === "built" ? (
        <DraftPolicy />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="Which suggestions">
              {(
                [
                  ["all", "All"],
                  ["waiting", `Waiting for you${waiting ? ` (${waiting})` : ""}`],
                  ["mine", "Mine"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={filter === key}
                  onClick={() => setFilter(key)}
                  className={cn("rounded-md px-3 py-1 text-sm", filter === key ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {label}
                </button>
              ))}
            </div>
            {can.suggest && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" className="gap-1.5" onClick={() => setComposer({ kind: "CHANGE" })}>
                  <PencilLine className="size-4" /> Suggest a change
                </Button>
                <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => setComposer({ kind: "NEW_SECTION" })}>
                  <FilePlus2 className="size-4" /> Suggest a new section
                </Button>
              </div>
            )}
          </div>

          {shown.length === 0 ? (
            <EmptyState
              title={filter === "waiting" ? "Nothing is waiting for you" : "No suggestions yet"}
              description={
                can.suggest
                  ? "Suggest a change to any section of the draft, or a new section, with the wording and the reason."
                  : stage === "BEFORE"
                    ? `Heads of Department suggest from ${formatDateWithDay(window.opens)}.`
                    : "Suggestions you can see appear here."
              }
            />
          ) : (
            <ol className="space-y-3">
              {shown.map((row) => (
                <SuggestionCard
                  key={row.id}
                  row={row}
                  current={sections.find((section) => section.id === row.sectionId)?.body ?? null}
                  onStep={(action) => setStep({ action, row })}
                  onEdit={() => setComposer({ kind: row.kind, edit: row })}
                  onFlag={async () => {
                    if (await send(`/api/policy/suggestions/${row.id}`, "PATCH", { action: "FLAG", touchesChecks: !row.touchesChecks })) refresh();
                  }}
                />
              ))}
            </ol>
          )}
        </>
      )}

      {composer && (
        <Composer
          kind={composer.kind}
          edit={composer.edit}
          initialSectionId={composer.sectionId}
          sections={sections}
          onClose={() => setComposer(null)}
          onSaved={refresh}
        />
      )}
      {step && (
        <StepDialog
          step={step}
          targets={(list.suggestions ?? []).filter((row) => row.id !== step.row.id && (row.status === "ENDORSED" || row.status === "ACCEPTED"))}
          onClose={() => setStep(null)}
          onDone={refresh}
        />
      )}
      {datesOpen && <DatesDialog window={window} onClose={() => setDatesOpen(false)} onSaved={refresh} />}
    </div>
  );
}

function SuggestionCard({
  row,
  current,
  onStep,
  onEdit,
  onFlag,
}: {
  row: SuggestionView;
  current: string | null;
  onStep: (action: string) => void;
  onEdit: () => void;
  onFlag: () => void;
}) {
  const [showCurrent, setShowCurrent] = useState(false);
  const blocks = useMemo(() => parseBlocks(row.wording), [row.wording]);
  const currentBlocks = useMemo(() => (showCurrent && current ? parseBlocks(current) : []), [showCurrent, current]);
  return (
    <li className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="font-medium">
            {row.kind === "NEW_SECTION" ? "New section: " : ""}
            {row.sectionTitle}
          </p>
          <p className="text-xs text-muted-foreground">
            {row.from ? `${row.from} · ` : ""}
            {row.author} · {formatDate(row.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {row.touchesChecks && (
            <Badge variant="outline" className="gap-1 border-red-300 text-red-700 dark:border-red-500/40 dark:text-red-300">
              <ShieldAlert className="size-3" /> Changes a rule the checks use
            </Badge>
          )}
          <Badge variant="outline" className={cn(STATUS_STYLES[row.status])}>
            {row.statusLabel}
          </Badge>
        </div>
      </div>

      <div className="space-y-2 rounded-md bg-muted/50 p-3 text-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {row.status === "ACCEPTED" ? "Accepted wording" : row.dean?.edited ? "Wording, as the Dean edited it" : "Suggested wording"}
        </p>
        <div className="space-y-2">
          <PolicyBlocks blocks={blocks} />
        </div>
      </div>
      {row.kind === "CHANGE" && current && (
        <div>
          <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => setShowCurrent((open) => !open)}>
            {showCurrent ? "Hide the current text" : "Show the current text"}
          </Button>
          {showCurrent && (
            <div className="mt-2 space-y-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              <PolicyBlocks blocks={currentBlocks} />
            </div>
          )}
        </div>
      )}
      <p className="text-sm">
        <span className="font-medium">Why: </span>
        {row.reason}
      </p>
      {row.dean?.note && (
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Dean{row.dean.by ? ` (${row.dean.by})` : ""}: </span>
          {row.dean.note}
        </p>
      )}
      {row.dap && (
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Academic Planning{row.dap.by ? ` (${row.dap.by})` : ""}: </span>
          {row.mergedInto ? `Merged into the suggestion on "${row.mergedInto.sectionTitle}". ` : ""}
          {row.dap.note ?? ""}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {row.can.endorse && (
          <Button type="button" size="sm" className="gap-1.5" onClick={() => onStep("ENDORSE")}>
            <Check className="size-4" /> Endorse
          </Button>
        )}
        {row.can.deanDecline && (
          <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => onStep("DEAN_DECLINE")}>
            <X className="size-4" /> Decline
          </Button>
        )}
        {row.can.accept && (
          <Button type="button" size="sm" className="gap-1.5" onClick={() => onStep("ACCEPT")}>
            <Check className="size-4" /> Accept
          </Button>
        )}
        {row.can.merge && (
          <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => onStep("MERGE")}>
            <GitMerge className="size-4" /> Merge
          </Button>
        )}
        {row.can.decline && (
          <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => onStep("DECLINE")}>
            <X className="size-4" /> Decline
          </Button>
        )}
        {row.can.reconsider && (
          <Button type="button" size="sm" variant="ghost" className="gap-1.5" onClick={() => onStep("RECONSIDER")}>
            <RotateCcw className="size-4" /> Reconsider
          </Button>
        )}
        {row.can.flag && (
          <Button type="button" size="sm" variant="ghost" onClick={onFlag}>
            {row.touchesChecks ? "Clear the checks flag" : "Flag: changes a checked rule"}
          </Button>
        )}
        {row.can.edit && (
          <Button type="button" size="sm" variant="ghost" className="gap-1.5" onClick={onEdit}>
            <PencilLine className="size-4" /> Edit
          </Button>
        )}
        {row.can.withdraw && (
          <Button type="button" size="sm" variant="ghost" onClick={() => onStep("WITHDRAW")}>
            Withdraw
          </Button>
        )}
      </div>
    </li>
  );
}

function Composer({
  kind,
  edit,
  initialSectionId,
  sections,
  onClose,
  onSaved,
}: {
  kind: "CHANGE" | "NEW_SECTION";
  edit?: SuggestionView;
  /** The section chosen from the draft's "Suggest a change". */
  initialSectionId?: string;
  sections: Section[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [sectionId, setSectionId] = useState(edit?.sectionId ?? initialSectionId ?? "");
  const [title, setTitle] = useState(edit?.kind === "NEW_SECTION" ? edit.sectionTitle : "");
  const [text, setText] = useState(edit?.proposedText ?? "");
  const [reason, setReason] = useState(edit?.reason ?? "");
  const [busy, setBusy] = useState(false);
  const { currentUser } = useUser();
  const pick = (id: string) => {
    setSectionId(id);
    if (kind === "CHANGE" && !edit) setText(sections.find((section) => section.id === id)?.body ?? "");
  };
  const ready = (kind === "CHANGE" ? Boolean(sectionId) : title.trim().length >= 3) && text.trim().length >= 20 && reason.trim().length >= 20;
  const save = async () => {
    setBusy(true);
    const ok = edit
      ? await send(`/api/policy/suggestions/${edit.id}`, "PATCH", { action: "EDIT", text, reason })
      : await send("/api/policy/suggestions", "POST", { kind, sectionId: sectionId || null, title, text, reason });
    setBusy(false);
    if (!ok) return;
    toast.success(
      edit
        ? "Suggestion updated."
        : currentUser?.role === "HOD"
          ? "Suggestion sent. Your Dean sees it next."
          : "Suggestion sent. It is with Academic Planning for a decision.",
    );
    onClose();
    onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{edit ? "Edit your suggestion" : kind === "CHANGE" ? "Suggest a change" : "Suggest a new section"}</DialogTitle>
          <DialogDescription>
            {kind === "CHANGE"
              ? "Choose the section, write its whole new wording, and say why. The current text starts in the box for you to change."
              : "Give the new section a title, choose where it goes, write its wording and say why."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {!edit && (
            <div className="space-y-1">
              <Label htmlFor="policy-section">{kind === "CHANGE" ? "Section *" : "It follows the section"}</Label>
              <Select value={sectionId} onValueChange={pick}>
                <SelectTrigger id="policy-section">
                  <SelectValue placeholder={kind === "CHANGE" ? "Choose a section" : "At the end of the policy"} />
                </SelectTrigger>
                <SelectContent className="max-h-80">
                  {sections.map((section) => (
                    <SelectItem key={section.id} value={section.id}>
                      {section.level > 1 ? "— ".repeat(section.level - 1) : ""}
                      {section.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {kind === "NEW_SECTION" && !edit && (
            <div className="space-y-1">
              <Label htmlFor="policy-title">Title of the new section *</Label>
              <Input id="policy-title" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="policy-text">Wording *</Label>
            <Textarea id="policy-text" value={text} onChange={(event) => setText(event.target.value)} rows={12} className="font-mono text-xs" />
            <p className="text-xs text-muted-foreground">The section&apos;s whole text. **Bold** and lists starting with &quot;- &quot; are kept.</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="policy-reason">Why *</Label>
            <Textarea id="policy-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={2000} />
            <p className="text-xs text-muted-foreground">At least 20 characters. Your Dean and Academic Planning read it.</p>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={!ready || busy}>
            {busy && <Loader2 className="animate-spin" />} {edit ? "Save" : "Send the suggestion"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STEP_COPY: Record<string, { title: string; button: string; note: "none" | "optional" | "required"; wording?: boolean; describe: string }> = {
  ENDORSE: { title: "Endorse this suggestion", button: "Endorse", note: "optional", wording: true, describe: "It goes to Academic Planning. You may edit the wording first." },
  DEAN_DECLINE: { title: "Decline this suggestion", button: "Decline", note: "required", describe: "The Head sees your note." },
  ACCEPT: { title: "Accept this suggestion", button: "Accept", note: "optional", wording: true, describe: "Its wording goes into the new policy. You may edit it first." },
  MERGE: { title: "Merge this suggestion", button: "Merge", note: "required", describe: "Merge it into another suggestion that says the same; its author sees your note." },
  DECLINE: { title: "Decline this suggestion", button: "Decline", note: "required", describe: "Its author sees your reason." },
  RECONSIDER: { title: "Reconsider this suggestion", button: "Reconsider", note: "none", describe: "It goes back to waiting for Academic Planning's decision." },
  WITHDRAW: { title: "Withdraw your suggestion", button: "Withdraw", note: "none", describe: "It is no longer considered." },
};

function StepDialog({
  step,
  targets,
  onClose,
  onDone,
}: {
  step: { action: string; row: SuggestionView };
  targets: SuggestionView[];
  onClose: () => void;
  onDone: () => void;
}) {
  const copy = STEP_COPY[step.action];
  const [note, setNote] = useState("");
  const [text, setText] = useState(step.row.wording);
  const [intoId, setIntoId] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = (copy.note !== "required" || note.trim().length >= 10) && (step.action !== "MERGE" || Boolean(intoId));
  const go = async () => {
    setBusy(true);
    const ok = await send(`/api/policy/suggestions/${step.row.id}`, "PATCH", {
      action: step.action,
      ...(copy.note !== "none" && { note }),
      ...(copy.wording && { text }),
      ...(step.action === "MERGE" && { intoId }),
    });
    setBusy(false);
    if (!ok) return;
    onClose();
    onDone();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>
            {step.row.sectionTitle}. {copy.describe}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {step.action === "MERGE" && (
            <div className="space-y-1">
              <Label htmlFor="merge-into">Merge into *</Label>
              <Select value={intoId} onValueChange={setIntoId}>
                <SelectTrigger id="merge-into">
                  <SelectValue placeholder="Choose the suggestion" />
                </SelectTrigger>
                <SelectContent>
                  {targets.map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                      {row.sectionTitle} · {row.from || row.author} ({row.statusLabel})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {copy.wording && (
            <div className="space-y-1">
              <Label htmlFor="step-text">Wording</Label>
              <Textarea id="step-text" value={text} onChange={(event) => setText(event.target.value)} rows={10} className="font-mono text-xs" />
            </div>
          )}
          {copy.note !== "none" && (
            <div className="space-y-1">
              <Label htmlFor="step-note">{copy.note === "required" ? "Note *" : "Note (optional)"}</Label>
              <Textarea id="step-note" value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={2000} />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void go()} disabled={!ready || busy}>
            {busy && <Loader2 className="animate-spin" />} {copy.button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DatesDialog({ window, onClose, onSaved }: { window: SuggestionList["window"]; onClose: () => void; onSaved: () => void }) {
  const [dates, setDates] = useState(window);
  const [busy, setBusy] = useState(false);
  const rows: [keyof SuggestionList["window"], string][] = [
    ["opens", "Suggestions open"],
    ["closes", "Suggestions close"],
    ["consolidationCloses", "Academic Planning decides by"],
    ["approveBy", "Approval for Senate by"],
  ];
  const save = async () => {
    setBusy(true);
    const ok = await send("/api/policy/window", "PUT", dates);
    setBusy(false);
    if (!ok) return;
    toast.success("Dates saved.");
    onClose();
    onSaved();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>The new policy&apos;s dates</DialogTitle>
          <DialogDescription>Heads and Deans can suggest between the first two dates.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {rows.map(([key, label]) => (
            <label key={key} className="flex items-center justify-between gap-3 text-sm">
              {label}
              <Input type="date" className="h-8 w-44" value={dates[key]} onChange={(event) => setDates({ ...dates, [key]: event.target.value })} />
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ApproveBar({ approved, onDone }: { approved: SuggestionList["approved"]; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const act = async (body: object, done: string) => {
    setBusy(true);
    const ok = await send("/api/policy/new", "POST", body);
    setBusy(false);
    if (!ok) return;
    toast.success(done);
    onDone();
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-t pt-3 text-sm">
      {approved ? (
        <span className="text-muted-foreground">
          {approved.label}
          {approved.isCurrent ? ": now the current Academic Policy." : "."}
        </span>
      ) : (
        <span className="text-muted-foreground">Once every suggestion is decided, approve the new policy for Senate.</span>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => void act({ action: "APPROVE_FOR_SENATE" }, "Approved for Senate. It is a version on the Current policy tab, not yet current.")}
      >
        {approved ? "Approve again" : "Approve for Senate"}
      </Button>
      {approved && !approved.isCurrent && (
        <Button type="button" size="sm" disabled={busy} onClick={() => void act({ action: "MAKE_CURRENT", versionId: approved.id }, "The new Academic Policy is now current.")}>
          Senate approved it: make it current
        </Button>
      )}
    </div>
  );
}

function DraftPolicy() {
  const [draft, setDraft] = useState<NewPolicy | null>(null);
  const [failed, setFailed] = useState(false);
  const [onlyChanged, setOnlyChanged] = useState(true);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/policy/new", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((data: NewPolicy) => {
        if (!cancelled) setDraft(data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const rows = useMemo(() => (draft?.sections ?? []).filter((section) => !onlyChanged || section.changed || section.added), [draft, onlyChanged]);
  if (failed) return <ErrorState />;
  if (!draft) return <TableSkeleton columns={1} rows={4} />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="text-muted-foreground">
          {draft.accepted} accepted suggestion{draft.accepted === 1 ? "" : "s"} applied · {draft.undecided} still to decide
          {draft.conflicts.length > 0 && ` · ${draft.conflicts.length} section${draft.conflicts.length === 1 ? "" : "s"} with more than one accepted change, to merge`}
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOnlyChanged((value) => !value)}>
          {onlyChanged ? "Show the whole policy" : "Show only what changed"}
        </Button>
      </div>
      {rows.length === 0 ? (
        <EmptyState title="Nothing has changed yet" description="Accepted suggestions appear here, in the policy's order." />
      ) : (
        <article className="space-y-4 rounded-lg border bg-card p-4 text-sm sm:p-6">
          {rows.map((section) => (
            <section key={section.id} className="space-y-2">
              <h3 className={cn("font-semibold", section.level === 1 ? "border-b pb-1 text-base" : "text-sm")}>
                {section.title}{" "}
                {(section.changed || section.added) && (
                  <Badge variant="outline" className={cn("ml-1 align-middle", STATUS_STYLES.ACCEPTED)}>
                    {section.added ? "New" : "Changed"}
                  </Badge>
                )}
              </h3>
              <PolicyBlocks blocks={parseBlocks(section.body)} />
            </section>
          ))}
        </article>
      )}
    </div>
  );
}
