"use client";

/**
 * Task F5 (rule V9): asks the AI whether each course description fits its
 * title, for the descriptions not yet checked as they are now. Any that may
 * not fit appear in the readiness panel as "Please check"; a person decides.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TRY_AGAIN } from "@/lib/messages";

export function TitleFitCheck({ submissionId, onChecked }: { submissionId: string; onChecked: () => void }) {
  const [waiting, setWaiting] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const count = useCallback(async () => {
    const res = await fetch(`/api/submissions/${submissionId}/title-fit`).catch(() => null);
    if (res?.ok) setWaiting((await res.json()).waiting);
  }, [submissionId]);
  useEffect(() => {
    const timer = window.setTimeout(() => void count(), 0);
    return () => window.clearTimeout(timer);
  }, [count]);

  if (!waiting) return null;

  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/submissions/${submissionId}/title-fit`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't check the descriptions", { description: body.error ?? TRY_AGAIN });
        return;
      }
      toast.success(`Checked ${body.judged} description${body.judged === 1 ? "" : "s"} against ${body.judged === 1 ? "its title" : "their titles"}.`, {
        description: body.waiting ? `${body.waiting} still to check; run it again.` : undefined,
      });
      setWaiting(body.waiting);
      onChecked();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background p-2 text-sm">
      <span>
        {waiting} course description{waiting === 1 ? "" : "s"} not yet checked against {waiting === 1 ? "its title" : "their titles"} (rule V9).
      </span>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
        {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} Check with AI
      </Button>
    </div>
  );
}
