"use client";

/** Site Settings: the Super Administrator turns the installable app on or off (December 2, 2026). */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TRY_AGAIN } from "@/lib/messages";

export function PwaSwitchCard() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch("/api/pwa", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { enabled: boolean } | null) => body && setEnabled(body.enabled))
      .catch(() => undefined);
  }, []);
  if (enabled === null) return null;
  const change = async (next: boolean) => {
    setBusy(true);
    try {
      const res = await fetch("/api/pwa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't change it", { description: body.error ?? TRY_AGAIN });
        return;
      }
      setEnabled(body.enabled);
      toast.success(body.enabled ? "The installable app is on." : "The installable app is off. Each device removes it on its next visit.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Installable app</CardTitle>
        <CardDescription>
          Lets people add the site to a phone&apos;s home screen or a computer. It keeps only the site&apos;s own files on the device, never
          programme data. Turning it off removes it from every device on its next visit.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center gap-3">
        <Switch id="pwa-enabled" checked={enabled} disabled={busy} onCheckedChange={(value) => void change(value)} />
        <Label htmlFor="pwa-enabled">{enabled ? "On" : "Off"}</Label>
      </CardContent>
    </Card>
  );
}
