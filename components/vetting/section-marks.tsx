"use client";

/**
 * Vetting while the department drafts (December 2, 2026): the officer marks
 * the section being read "Looks right" or "Needs work". A mark follows the
 * text: if the department changes the section later, it shows "Changed since
 * vetted". Academic Planning's only; the department isn't told.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TRY_AGAIN } from "@/lib/messages";
import { cn } from "@/lib/utils";

type Mark = { section: string; sectionLabel: string; status: "LOOKS_RIGHT" | "NEEDS_WORK"; note: string | null; changedSince: boolean; author: string | null; updatedAt: string };
type Data = { marks: Mark[]; sections: { key: string; title: string }[] };

export function SectionMarks({ submissionId, section }: { submissionId: string; section: string | null }) {
  const [data, setData] = useState<Data | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const res = await fetch(`/api/submissions/${submissionId}/vetting-marks`).catch(() => null);
    if (res?.ok) setData((await res.json()) as Data);
  }, [submissionId]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  if (!data) return null;
  const current = section ? data.marks.find((mark) => mark.section === section) ?? null : null;
  const title = section ? data.sections.find((item) => item.key === section)?.title : null;
  const changed = data.marks.filter((mark) => mark.changedSince).length;

  const send = async (method: "PUT", body: object, done: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/submissions/${submissionId}/vetting-marks`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't save that", { description: result.error ?? TRY_AGAIN });
        return;
      }
      setData(result as Data);
      setNote("");
      toast.success(done);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 border-t pt-3">
      <p className="text-xs text-muted-foreground">
        Early vetting: {data.marks.length} of {data.sections.length} sections marked
        {changed > 0 && <span className="font-medium text-amber-700 dark:text-amber-400">, {changed} changed since</span>}.
      </p>
      {section && title && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{title}:</span>
          {current ? (
            <span
              className={cn(
                "rounded-full border px-2 py-0.5 text-xs font-medium",
                current.changedSince
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                  : current.status === "LOOKS_RIGHT"
                    ? "border-green-600/30 bg-green-600/10 text-green-800 dark:text-green-300"
                    : "border-red-600/30 bg-red-600/10 text-red-800 dark:text-red-300",
              )}
              title={current.note ?? undefined}
            >
              {current.changedSince ? "Changed since vetted" : current.status === "LOOKS_RIGHT" ? "Looks right" : "Needs work"}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">Not marked yet</span>
          )}
          <Input
            aria-label={`Note on ${title}`}
            className="h-8 w-56"
            placeholder={current?.note ?? "Note (needed for Needs work)"}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void send("PUT", { section, status: "LOOKS_RIGHT", note }, "Marked: looks right.")}>
            Looks right
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy || note.trim().length < 5} onClick={() => void send("PUT", { section, status: "NEEDS_WORK", note }, "Marked: needs work.")}>
            Needs work
          </Button>
          {current && (
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void send("PUT", { section, status: "CLEAR" }, "Mark cleared.")}>
              Clear
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
