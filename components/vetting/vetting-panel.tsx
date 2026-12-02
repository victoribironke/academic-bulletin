"use client";

/**
 * Task N1: the vetting checklist on a programme in vetting or revision:
 * Academic Policy, GRACE, national curriculum, local arrangements and
 * benchmarking, each OK, a concern or not applicable, with a note. Academic
 * Planning fills it in; it must be complete to approve, and it is kept with
 * each decision in the check report.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { TRY_AGAIN } from "@/lib/messages";

type Status = "OK" | "CONCERN" | "NA";
type Entry = { status: Status | null; note: string };
type Data = {
  checklist: Record<string, Entry>;
  notes: string;
  items: { key: string; label: string; hint: string }[];
  progress: { done: number; total: number; complete: boolean };
  officer: { id: string; name: string } | null;
  canEdit: boolean;
};
const NONE = "none";
const WORDS: Record<Status, string> = { OK: "OK", CONCERN: "Concern", NA: "Not applicable" };

export function VettingPanel({ submissionId, onSaved }: { submissionId: string; onSaved?: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState<{ checklist: Record<string, Entry>; notes: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/vetting/${submissionId}/checklist`).catch(() => null);
    if (!res?.ok) return;
    const body = (await res.json()) as Data;
    setData(body);
    setDraft({ checklist: body.checklist, notes: body.notes });
  }, [submissionId]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  if (!data || !draft) return null;
  const set = (key: string, patch: Partial<Entry>) => setDraft({ ...draft, checklist: { ...draft.checklist, [key]: { ...draft.checklist[key], ...patch } } });
  const dirty = JSON.stringify(draft) !== JSON.stringify({ checklist: data.checklist, notes: data.notes });
  const done = data.items.filter((item) => draft.checklist[item.key]?.status).length;

  const save = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/vetting/${submissionId}/checklist`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't save the checklist", { description: body.error ?? TRY_AGAIN });
        return;
      }
      toast.success(`Checklist saved (${body.progress.done} of ${body.progress.total} done).`);
      await load();
      onSaved?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    // @container: in the programme page's narrow rail the rows stack; with room they sit in three columns.
    <section aria-labelledby={`${submissionId}-vetting`} className="@container space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={`${submissionId}-vetting`} className="flex items-center gap-2 text-sm font-semibold">
            <ClipboardCheck className="size-4" aria-hidden="true" /> Vetting checklist ({done} of {data.items.length})
          </h2>
          <p className="text-xs text-muted-foreground">
            {data.officer ? `Vetting officer: ${data.officer.name}.` : "No vetting officer yet."} Complete it to approve; it is kept with each decision.{" "}
            <Link className="text-primary underline-offset-2 hover:underline" href="/vetting">
              Vetting queue
            </Link>
          </p>
        </div>
        {data.canEdit && (
          <Button type="button" size="sm" disabled={busy || !dirty} onClick={() => void save()}>
            {busy && <Loader2 className="animate-spin" />} Save checklist
          </Button>
        )}
      </div>
      <ul className="space-y-2">
        {data.items.map((item) => {
          const entry = draft.checklist[item.key] ?? { status: null, note: "" };
          return (
            <li key={item.key} className="grid gap-2 rounded border p-2 @[38rem]:grid-cols-[12rem_10rem_1fr]">
              <div>
                <p className="text-sm font-medium">{item.label}</p>
                <p className="text-xs text-muted-foreground">{item.hint}</p>
              </div>
              {data.canEdit ? (
                <Select value={entry.status ?? NONE} onValueChange={(value) => set(item.key, { status: value === NONE ? null : (value as Status) })}>
                  <SelectTrigger className="h-8" aria-label={`${item.label}: result`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Not checked yet</SelectItem>
                    {(Object.keys(WORDS) as Status[]).map((status) => (
                      <SelectItem key={status} value={status}>
                        {WORDS[status]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="text-sm">{entry.status ? WORDS[entry.status] : "Not checked yet"}</p>
              )}
              {data.canEdit ? (
                <div className="space-y-1">
                  <Label htmlFor={`${submissionId}-${item.key}-note`} className="sr-only">
                    {item.label}: note
                  </Label>
                  <Input
                    id={`${submissionId}-${item.key}-note`}
                    className="h-8"
                    maxLength={1000}
                    value={entry.note}
                    placeholder={entry.status === "CONCERN" ? "What is the concern? (needed)" : "Note (optional)"}
                    onChange={(event) => set(item.key, { note: event.target.value })}
                  />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{entry.note}</p>
              )}
            </li>
          );
        })}
      </ul>
      {(data.canEdit || draft.notes) && (
        <div className="space-y-1">
          <Label htmlFor={`${submissionId}-vetting-notes`} className="text-xs">
            Vetting notes
          </Label>
          {data.canEdit ? (
            <Textarea id={`${submissionId}-vetting-notes`} rows={3} maxLength={4000} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
          ) : (
            <p className="whitespace-pre-wrap text-sm">{draft.notes}</p>
          )}
        </div>
      )}
    </section>
  );
}
