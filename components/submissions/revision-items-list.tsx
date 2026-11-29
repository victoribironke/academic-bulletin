"use client";

/**
 * Tasks D7 and N2: the revision items a programme was sent back with (by
 * the Dean, or by Academic Planning), each with its section, field and a
 * small countdown. An item is open, fixed (the department marked it) or
 * verified (the reviewer confirmed the fix); the reviewer can reopen it
 * with a note. Open items keep Submit closed (V13).
 */
import { useState } from "react";
import { CheckCircle2, RotateCcw, ShieldCheck, Timer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import { turnaroundLabel } from "@/lib/submissions/turnaround-label";

export type RevisionItem = {
  id: string;
  section: string | null;
  field?: string | null;
  content: string;
  dueAt?: string | null;
  status: string;
  phase?: number;
  verifiedAt?: string | null;
  reviewNote?: string | null;
};
export type RevisionAction = "fixed" | "verify" | "reopen";

const stateOf = (item: RevisionItem) => (item.verifiedAt ? "VERIFIED" : item.status === "RESOLVED" ? "FIXED" : "OPEN");
const STATE_WORDS = { OPEN: "Open", FIXED: "Fixed", VERIFIED: "Verified" } as const;

export function RevisionItemsList({
  items,
  canMarkDone,
  canVerify = false,
  onAction,
  onOpenSection,
}: {
  items: RevisionItem[];
  /** The department, while it is making the changes. */
  canMarkDone: boolean;
  /** The reviewer, once the programme is resubmitted. */
  canVerify?: boolean;
  onAction: (id: string, action: RevisionAction, note?: string) => void;
  onOpenSection: (section: string) => void;
}) {
  const [reopening, setReopening] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const open = items.filter((item) => stateOf(item) === "OPEN");
  if (items.length === 0 || (!canVerify && open.length === 0 && !canMarkDone)) return null;
  const due = open.map((item) => item.dueAt).filter((value): value is string => Boolean(value)).sort()[0];
  const countdown = due ? turnaroundLabel(due) : null;
  const fromDap = items.some((item) => (item.phase ?? 0) >= 3);
  const counts = { OPEN: 0, FIXED: 0, VERIFIED: 0 };
  for (const item of items) counts[stateOf(item)] += 1;

  return (
    <section aria-labelledby="revision-items-heading" className="space-y-2 rounded-md border border-amber-300 bg-amber-50/60 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="revision-items-heading" className="text-sm font-semibold">
          Revision items from {fromDap ? "Academic Planning" : "the Dean"}: {counts.OPEN} open, {counts.FIXED} fixed, {counts.VERIFIED} verified
        </h2>
        {countdown && (
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${countdown.overdue ? "border-red-300 text-red-800 dark:text-red-300" : countdown.soon ? "border-amber-400" : ""}`}
          >
            <Timer className="size-3.5" aria-hidden="true" /> {countdown.text}
          </span>
        )}
      </div>
      <ol className="space-y-2">
        {items.map((item) => {
          const state = stateOf(item);
          return (
            <li key={item.id} className="space-y-2 rounded border bg-card p-2 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={state === "VERIFIED" ? "default" : state === "FIXED" ? "secondary" : "outline"}>{STATE_WORDS[state]}</Badge>
                    <button
                      type="button"
                      className="text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => item.section && onOpenSection(item.section)}
                    >
                      {SECTION_TITLES[item.section ?? ""] ?? "Whole programme"}
                      {item.field ? ` · ${item.field}` : ""}
                    </button>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap">{item.content}</p>
                  {item.reviewNote && state === "OPEN" && <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">Reopened: {item.reviewNote}</p>}
                </div>
                <div className="flex flex-wrap gap-1">
                  {canMarkDone && state === "OPEN" && (
                    <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => onAction(item.id, "fixed")}>
                      <CheckCircle2 className="size-4" /> Mark fixed
                    </Button>
                  )}
                  {canVerify && state === "FIXED" && (
                    <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => onAction(item.id, "verify")}>
                      <ShieldCheck className="size-4" /> Verify
                    </Button>
                  )}
                  {canVerify && state !== "OPEN" && (
                    <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setReopening(reopening === item.id ? null : item.id)}>
                      <RotateCcw className="size-4" /> Reopen
                    </Button>
                  )}
                </div>
              </div>
              {reopening === item.id && (
                <div className="flex flex-wrap gap-2">
                  <Input
                    className="h-8 min-w-64 flex-1"
                    value={note}
                    maxLength={1000}
                    placeholder="What is still wrong"
                    aria-label="What is still wrong"
                    onChange={(event) => setNote(event.target.value)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="h-8"
                    disabled={note.trim().length < 5}
                    onClick={() => {
                      onAction(item.id, "reopen", note);
                      setReopening(null);
                      setNote("");
                    }}
                  >
                    Reopen
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
