"use client";

/**
 * Site Settings: the simulation email guard (DAP, December 3, 2026). While it
 * is on, every email the site sends goes to one inbox instead of the real
 * Deans and Heads, until the last day given.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, MailWarning } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "@/lib/dates/format";
import { TRY_AGAIN } from "@/lib/messages";

type Guard = { inbox: string; until: string } | null;

export function EmailGuardCard() {
  const [state, setState] = useState<{ guard: Guard; testSite: boolean } | null>(null);
  const [inbox, setInbox] = useState("");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch("/api/email-guard", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { guard: Guard; testSite: boolean } | null) => body && setState(body))
      .catch(() => undefined);
  }, []);
  if (!state) return null;
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch("/api/email-guard", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't change it", { description: data.error ?? TRY_AGAIN });
        return;
      }
      setState((current) => ({ testSite: current?.testSite ?? false, guard: data.guard ?? null }));
      toast.success(data.guard ? "Every email now goes to that inbox." : "Email goes to its real recipients again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MailWarning className="size-4" aria-hidden="true" /> Simulation email guard
        </CardTitle>
        <CardDescription>
          {state.testSite
            ? "On the test site every email already goes to DAP's test inbox."
            : "While staff simulate Heads on this site, send every email to one inbox instead of the real Deans and Heads. Each email says who it would have reached. It turns itself off after the last day."}
        </CardDescription>
      </CardHeader>
      {!state.testSite && (
        <CardContent className="space-y-3">
          {state.guard ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              <span>
                On: every email goes to <span className="font-medium">{state.guard.inbox}</span> until {formatDateTime(state.guard.until)}.
              </span>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void send({ on: false })}>
                {busy && <Loader2 className="mr-2 size-4 animate-spin" />} Turn off
              </Button>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
              <div className="space-y-1.5">
                <Label htmlFor="guard-inbox">Send every email to</Label>
                <Input id="guard-inbox" type="email" value={inbox} onChange={(event) => setInbox(event.target.value)} placeholder="DAP's test inbox" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="guard-until">Until the end of</Label>
                <Input id="guard-until" type="date" value={until} onChange={(event) => setUntil(event.target.value)} />
              </div>
              <Button type="button" disabled={busy || !inbox.trim() || !until} onClick={() => void send({ inbox, until })}>
                {busy && <Loader2 className="mr-2 size-4 animate-spin" />} Turn on
              </Button>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
