"use client";

/**
 * Task D7: after DCP2 a Dean can return a programme only while Academic
 * Planning allows it. DAP allows one return (for 7 days) with a reason, or
 * withdraws the permission.
 */
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TRY_AGAIN } from "@/lib/messages";
import { formatDate } from "@/lib/dates/format";

export function LateReturnControl({
  submissionId,
  allowedAt,
  closedMessage,
  onChanged,
}: {
  submissionId: string;
  allowedAt: string | null;
  closedMessage: string | null;
  onChanged: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (!allowedAt && !closedMessage) return null;

  const send = async (body: object) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/submissions/${submissionId}/late-return`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't change the permission", { description: data.error ?? TRY_AGAIN });
        return;
      }
      toast.success(data.allowed ? `The Dean can return it within ${data.days} days.` : "Permission withdrawn.");
      setAsking(false);
      setReason("");
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border p-3 text-sm">
      <p className="font-medium">Late return (Academic Planning)</p>
      {allowedAt ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground">You allowed the Dean to return this programme on {formatDate(allowedAt)}; it lasts 7 days or one return.</p>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void send({ allow: false })}>
            Withdraw
          </Button>
        </div>
      ) : asking ? (
        <div className="space-y-2">
          <Label htmlFor="late-return-reason">Why may the Dean return it after DCP2? *</Label>
          <Textarea id="late-return-reason" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={busy || reason.trim().length < 20} onClick={() => void send({ allow: true, reason })}>
              {busy && <Loader2 className="animate-spin" />} Allow a late return
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">At least 20 characters. It is logged and flagged.</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground">{closedMessage}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => setAsking(true)}>
            Allow a late return
          </Button>
        </div>
      )}
    </div>
  );
}
