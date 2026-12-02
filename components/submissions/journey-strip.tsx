"use client";

/**
 * The journey strip at the top of every programme page (site restructure,
 * Stage 3, December 2, 2026; lib/submissions/journey.ts): the five stages,
 * where the draft is, who holds it, since when, when it's due back and how
 * many times it has gone back; then the whole bulletin's stages; and the full
 * history, folded away until asked for.
 */
import { useEffect, useState } from "react";
import { Check, ChevronRight, CornerUpLeft, Minus } from "lucide-react";
import type { Journey } from "@/lib/submissions/journey";
import { formatDate, formatDateWithDay, formatTime } from "@/lib/dates/format";
import { cn } from "@/lib/utils";

export function JourneyStrip({ submissionId, refreshKey }: { submissionId: string; refreshKey?: string }) {
  const [journey, setJourney] = useState<Journey | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/submissions/${submissionId}/journey`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Journey | null) => {
        if (!cancelled && data) setJourney(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [submissionId, refreshKey]);

  if (!journey) return <div className="h-[132px] animate-pulse rounded-lg border bg-card" aria-hidden="true" />;
  const { now, bulletin, stages, sentBackCount, history } = journey;

  return (
    <section aria-label="Where this programme is" className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm font-medium">
          {now.sentBack && <CornerUpLeft className="mr-1 inline size-4 align-text-bottom text-amber-600 dark:text-amber-400" aria-hidden="true" />}
          {now.holder}
          {now.since && <span className="font-normal text-muted-foreground"> · since {formatDate(now.since)}</span>}
        </p>
        <p className="text-sm text-muted-foreground">
          {now.dueDate && (
            <span className={cn(now.sentBack && "font-medium text-amber-700 dark:text-amber-300")}>
              {now.sentBack ? "Due back" : "Due"} {formatDateWithDay(now.dueDate)}
            </span>
          )}
          {now.dueDate && " · "}
          {sentBackCount === 0 ? "Never sent back" : `Sent back ${sentBackCount === 1 ? "once" : `${sentBackCount} times`}`}
        </p>
      </div>

      <ol className="grid gap-2 sm:grid-cols-5">
        {stages.map((stage) => (
          <li
            key={stage.number}
            aria-current={stage.state === "current" ? "step" : undefined}
            className={cn(
              "flex items-start gap-2 rounded-md border p-2.5 sm:flex-col sm:gap-1.5",
              stage.state === "current" && "border-primary bg-primary/5",
              stage.state !== "current" && "border-transparent bg-muted/50",
            )}
          >
            <span
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                stage.state === "done" && "bg-primary text-primary-foreground",
                stage.state === "current" && "border-2 border-primary text-primary",
                stage.state === "next" && "border text-muted-foreground",
                stage.state === "skipped" && "bg-muted text-muted-foreground",
              )}
              aria-hidden="true"
            >
              {stage.state === "done" ? <Check className="size-3.5" /> : stage.state === "skipped" ? <Minus className="size-3.5" /> : stage.number}
            </span>
            <span className="min-w-0">
              <span className={cn("block text-sm leading-tight", stage.state === "current" ? "font-semibold" : "font-medium")}>{stage.name}</span>
              <span className="block text-xs text-muted-foreground">
                {stage.state === "skipped" ? "Not needed" : stage.owner}
                <span className="sr-only">
                  {stage.state === "done" ? ", done" : stage.state === "current" ? ", here now" : stage.state === "skipped" ? "" : ", to come"}
                </span>
              </span>
            </span>
          </li>
        ))}
      </ol>

      <p className="text-xs text-muted-foreground">
        {bulletin ? (
          <>
            The whole bulletin is at <span className="font-medium text-foreground">{bulletin.finished ? "its close: archived" : bulletin.name}</span>
            , once for every programme.
          </>
        ) : (
          "Then, once for the whole bulletin: Senate approval, the Babcock Press's copy-editing and proofs, and digital publication."
        )}
      </p>

      {history.length > 0 && (
        <details className="group border-t pt-2">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />
            History ({history.length} move{history.length === 1 ? "" : "s"})
          </summary>
          <ol className="mt-2 space-y-2">
            {history.map((move) => (
              <li key={move.id} className="grid gap-0.5 border-l-2 pl-3 text-sm">
                <span>
                  <span className="font-medium">{move.label}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · {formatDate(move.at)}, {formatTime(move.at)}
                    {move.by ? ` · ${move.by}` : ""}
                  </span>
                </span>
                {move.remarks && <span className="line-clamp-3 whitespace-pre-line text-muted-foreground">{move.remarks}</span>}
                {move.dueDate && <span className="text-xs text-muted-foreground">Due back {formatDateWithDay(move.dueDate)}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
