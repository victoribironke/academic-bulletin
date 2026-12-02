"use client";

/**
 * Stage 3 (December 2, 2026): the Super Administrator reopens a Consolidated
 * programme for a late need, until Senate's decision is recorded: revision
 * items, a written reason and the date it's due back. The department may
 * change only the flagged sections; DAP verifies, and it is consolidated again.
 */
import { useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RevisionItemsEditor, blankRevisionItem, revisionItemsReady, type RevisionItemDraft } from "@/components/submissions/revision-items-editor";

const REASON_MIN = 20;
const REASON_MAX = 500;

/** The first date a due date may be: tomorrow, in Lagos. */
export function tomorrowInLagos(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + 24 * 60 * 60_000));
}

export function LateReopen({ submissionId, programme, onDone }: { submissionId: string; programme: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [items, setItems] = useState<RevisionItemDraft[]>([blankRevisionItem()]);
  const ready = reason.trim().length >= REASON_MIN && Boolean(dueDate) && revisionItemsReady(items);
  const [tomorrow] = useState(() => tomorrowInLagos());

  const reopen = async () => {
    setBusy(true);
    const res = await fetch(`/api/submissions/${submissionId}/reopen`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason.trim(), dueDate, revisionItems: items }),
    }).catch(() => null);
    setBusy(false);
    const data = await res?.json().catch(() => null);
    if (!res?.ok) {
      toast.error(data?.error ?? "Couldn't reopen the programme. Try again.");
      return;
    }
    toast.success(`${programme} is back with the department, due ${dueDate}. The Head and the Dean are told in tomorrow's summary.`);
    setOpen(false);
    onDone();
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 text-sm">
        <p className="text-muted-foreground">Consolidated. A late need can reopen it until Senate&apos;s decision is recorded.</p>
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen(true)}>
          <RotateCcw className="size-4" /> Reopen for a late need
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Reopen {programme}</DialogTitle>
            <DialogDescription>
              It goes to Departmental Revision with these items. The department may change only the flagged sections; DAP verifies the
              changes and it is consolidated again. If the Senate pack is locked, it is unlocked, to be locked again. Only you can do this.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="reopen-reason">Why it must be reopened *</Label>
              <Textarea id="reopen-reason" value={reason} maxLength={REASON_MAX} onChange={(event) => setReason(event.target.value)} rows={3} disabled={busy} />
              <p className="text-xs text-muted-foreground">At least {REASON_MIN} characters. Kept on the programme and in the Activity Log.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="reopen-due">Due back *</Label>
              <Input id="reopen-due" type="date" min={tomorrow} value={dueDate} onChange={(event) => setDueDate(event.target.value)} className="w-48" disabled={busy} />
            </div>
            <RevisionItemsEditor idPrefix="reopen" items={items} onChange={setItems} disabled={busy} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void reopen()} disabled={!ready || busy}>
              {busy && <Loader2 className="animate-spin" />} Reopen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
