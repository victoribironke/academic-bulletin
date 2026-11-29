"use client";

/**
 * Task N3: on resubmission the reviewer sees only what changed since the
 * return, item by item: each revision item with the changes made for it,
 * then anything else that changed. Word changes are marked.
 */
import { useCallback, useEffect, useState } from "react";
import { GitCompareArrows } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/dates/format";

type Part = { text: string; change: "same" | "added" | "removed" };
type Change = { key: string; section: string; label: string; kind: "added" | "removed" | "changed"; before: string; after: string; parts?: Part[] };
type Item = { id: string; sectionTitle: string; field: string | null; note: string; state: "OPEN" | "FIXED" | "VERIFIED"; reviewNote: string | null };
type Changes = {
  since: { at: string; fromPhase: number | null; by: string | null };
  total: number;
  items: { item: Item; changes: Change[] }[];
  other: Change[];
  sectionTitles: Record<string, string>;
};

const STATE_WORDS = { OPEN: "Open", FIXED: "Fixed", VERIFIED: "Verified" } as const;

function ChangeView({ change, titles }: { change: Change; titles: Record<string, string> }) {
  return (
    <li className="space-y-1 rounded border bg-background p-2 text-sm">
      <p className="text-xs font-medium text-muted-foreground">
        {titles[change.section] ?? change.section} · {change.label}
        {change.kind !== "changed" && ` (${change.kind})`}
      </p>
      {change.parts ? (
        <p className="whitespace-pre-wrap">
          {change.parts.map((part, index) =>
            part.change === "same" ? (
              <span key={index}>{part.text}</span>
            ) : part.change === "added" ? (
              <ins key={index} className="bg-emerald-100 no-underline dark:bg-emerald-500/20">
                {part.text}
              </ins>
            ) : (
              <del key={index} className="bg-red-100 dark:bg-red-500/20">
                {part.text}
              </del>
            ),
          )}
        </p>
      ) : (
        <p>
          {change.before && <del className="bg-red-100 dark:bg-red-500/20">{change.before}</del>}
          {change.before && change.after && " → "}
          {change.after && <ins className="bg-emerald-100 no-underline dark:bg-emerald-500/20">{change.after}</ins>}
        </p>
      )}
    </li>
  );
}

export function ChangesSinceReturn({ submissionId, refreshKey, heading }: { submissionId: string; refreshKey: string; heading: string }) {
  const [data, setData] = useState<Changes | null>(null);
  const load = useCallback(async () => {
    const res = await fetch(`/api/submissions/${submissionId}/changes`).catch(() => null);
    if (res?.ok) setData((await res.json()).changes);
  }, [submissionId]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, refreshKey]);

  if (!data) return null;
  return (
    <section aria-labelledby={`${submissionId}-changes`} className="space-y-3 rounded-md border p-3">
      <div>
        <h2 id={`${submissionId}-changes`} className="flex items-center gap-2 text-sm font-semibold">
          <GitCompareArrows className="size-4" aria-hidden="true" /> {heading}
        </h2>
        <p className="text-xs text-muted-foreground">
          Since it was sent back on {formatDate(data.since.at)}
          {data.since.by ? ` by ${data.since.by}` : ""}: {data.total === 0 ? "nothing has changed yet." : `${data.total} change${data.total === 1 ? "" : "s"}.`}
        </p>
      </div>
      {data.items.length > 0 && (
        <ol className="space-y-3">
          {data.items.map(({ item, changes }) => (
            <li key={item.id} className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={item.state === "VERIFIED" ? "default" : "secondary"}>{STATE_WORDS[item.state]}</Badge>
                <span className="font-medium">
                  {item.sectionTitle}
                  {item.field ? ` · ${item.field}` : ""}
                </span>
              </div>
              <p className="text-sm text-muted-foreground">Asked for: {item.note}</p>
              {item.reviewNote && <p className="text-sm text-amber-800 dark:text-amber-300">Reopened: {item.reviewNote}</p>}
              {changes.length === 0 ? (
                <p className="text-sm italic text-muted-foreground">No change in this section yet.</p>
              ) : (
                <ul className="space-y-1">
                  {changes.map((change) => (
                    <ChangeView key={change.key} change={change} titles={data.sectionTitles} />
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
      {data.other.length > 0 && (
        <details className="text-sm" open={data.items.length === 0}>
          <summary className="cursor-pointer font-medium">Other changes ({data.other.length})</summary>
          <ul className="mt-2 space-y-1">
            {data.other.map((change) => (
              <ChangeView key={change.key} change={change} titles={data.sectionTitles} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
