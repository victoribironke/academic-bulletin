"use client";

/**
 * Release R5: the final sign-off on a programme in Consolidation and Sign-off.
 * The Head of Department and the Dean each confirm the final text; a change
 * to the text afterwards means signing again. Everyone who can read the
 * programme sees where it stands; Academic Planning approves for Senate once
 * both have signed (or with a reason).
 */
import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime } from "@/lib/dates/format";
import { TRY_AGAIN } from "@/lib/messages";

type Entry = {
  role: "HOD" | "DEAN";
  label: string;
  signed: { name: string; signedAt: string; current: boolean; note: string | null } | null;
};
type View = {
  window: { opensOn: string; dueOn: string; open: boolean; opens: string; due: string } | null;
  entries: Entry[];
  missing: ("HOD" | "DEAN")[];
  canSign: "HOD" | "DEAN" | null;
  notYet: string | null;
};

export function FinalSignOff({ submissionId, onSigned }: { submissionId: string; onSigned?: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const [read, setRead] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/submissions/${submissionId}/sign-off`).catch(() => null);
    if (res?.ok) setView((await res.json()) as View);
  }, [submissionId]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  if (!view) return null;
  const mine = view.canSign ? view.entries.find((entry) => entry.role === view.canSign) : null;
  const needsMine = Boolean(view.canSign && view.missing.includes(view.canSign));

  const sign = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/submissions/${submissionId}/sign-off`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, note }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't record your sign-off", { description: body.error ?? TRY_AGAIN });
        return;
      }
      setView(body as View);
      setRead(false);
      setNote("");
      toast.success("Signed off. Thank you.");
      onSigned?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby={`${submissionId}-sign-off`} className="space-y-3 rounded-md border p-3">
      <div>
        <h2 id={`${submissionId}-sign-off`} className="flex items-center gap-2 text-sm font-semibold">
          <BadgeCheck className="size-4" aria-hidden="true" /> Final sign-off
        </h2>
        <p className="text-xs text-muted-foreground">
          {view.window
            ? `The Head of Department and the Dean each confirm the final text, from ${view.window.opens} to ${view.window.due}. If the text changes afterwards, they sign again.`
            : "The Head of Department and the Dean each confirm the final text."}
        </p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {view.entries.map((entry) => (
          <li key={entry.role} className="rounded border p-2 text-sm">
            <p className="font-medium">{entry.label}</p>
            {entry.signed ? (
              <p className={entry.signed.current ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}>
                {entry.signed.current
                  ? `Signed off by ${entry.signed.name}, ${formatDateTime(entry.signed.signedAt)}.`
                  : `${entry.signed.name} signed an earlier text (${formatDateTime(entry.signed.signedAt)}); the text has changed since, so it needs signing again.`}
              </p>
            ) : (
              <p className="text-muted-foreground">Not signed off yet.</p>
            )}
            {entry.signed?.note && <p className="mt-1 text-xs text-muted-foreground">Note: {entry.signed.note}</p>}
          </li>
        ))}
      </ul>
      {view.notYet && <p className="text-sm text-muted-foreground">{view.notYet}</p>}
      {view.canSign && needsMine && (
        <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
          <div className="flex items-start gap-2">
            <Checkbox id={`${submissionId}-sign-off-read`} checked={read} onCheckedChange={(value) => setRead(value === true)} />
            <Label htmlFor={`${submissionId}-sign-off-read`} className="text-sm font-normal leading-snug">
              I have read the final text of this programme and confirm it for Senate{mine?.signed ? " (as it is now)" : ""}.
            </Label>
          </div>
          <Label htmlFor={`${submissionId}-sign-off-note`} className="text-xs">
            Note for Academic Planning (optional)
          </Label>
          <Textarea id={`${submissionId}-sign-off-note`} rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          <Button type="button" size="sm" disabled={busy || !read} onClick={() => void sign()}>
            {busy && <Loader2 className="animate-spin" />} Sign off as {mine?.label ?? "signer"}
          </Button>
          <p className="text-xs text-muted-foreground">If something in the text is wrong, use Ask DAP on that section instead of signing.</p>
        </div>
      )}
    </section>
  );
}
