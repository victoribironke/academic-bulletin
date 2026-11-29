"use client";

/**
 * Task D7: the Dean's revision items for the Head of Department, each with
 * its section, field and a small countdown to the turnaround's end. The Head
 * marks each one done (it is resolved like a comment); open items keep
 * Submit closed (V13).
 */
import { CheckCircle2, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";
import { turnaroundLabel } from "@/lib/submissions/turnaround-label";

export type RevisionItem = { id: string; section: string | null; field?: string | null; content: string; dueAt?: string | null; status: string };

export function RevisionItemsList({
  items,
  canMarkDone,
  onMarkDone,
  onOpenSection,
}: {
  items: RevisionItem[];
  canMarkDone: boolean;
  onMarkDone: (id: string) => void;
  onOpenSection: (section: string) => void;
}) {
  const open = items.filter((item) => item.status === "OPEN");
  if (open.length === 0) return null;
  const due = open.map((item) => item.dueAt).filter((value): value is string => Boolean(value)).sort()[0];
  const countdown = due ? turnaroundLabel(due) : null;
  return (
    <section aria-labelledby="revision-items-heading" className="space-y-2 rounded-md border border-amber-300 bg-amber-50/60 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="revision-items-heading" className="text-sm font-semibold">
          {open.length} revision item{open.length === 1 ? "" : "s"} from the Dean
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
        {open.map((item) => (
          <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 rounded border bg-card p-2 text-sm">
            <div className="min-w-0 flex-1">
              <button
                type="button"
                className="text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => item.section && onOpenSection(item.section)}
              >
                {SECTION_TITLES[item.section ?? ""] ?? "Whole programme"}
                {item.field ? ` · ${item.field}` : ""}
              </button>
              <p className="mt-0.5 whitespace-pre-wrap">{item.content}</p>
            </div>
            {canMarkDone && (
              <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => onMarkDone(item.id)}>
                <CheckCircle2 className="size-4" /> Mark done
              </Button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
