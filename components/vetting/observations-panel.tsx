"use client";

/**
 * DAP officers' notes and observations on a programme, for Academic Planning
 * only. Noting one tells nobody and changes nothing in the draft, so officers
 * can follow a programme while the department drafts it and bring what they
 * saw to vetting.
 */
import { useCallback, useEffect, useState } from "react";
import { Eye, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime } from "@/lib/dates/format";
import { TRY_AGAIN } from "@/lib/messages";
import { SectionMarks } from "@/components/vetting/section-marks";

type Observation = {
  id: string;
  section: string | null;
  sectionLabel: string;
  phaseName: string;
  note: string;
  status: "OPEN" | "SETTLED";
  author: string | null;
  mine: boolean;
  createdAt: string;
  settledAt: string | null;
  settledBy: string | null;
  shared: boolean;
};
type Data = { observations: Observation[]; sections: { key: string; title: string }[] };
const WHOLE = "whole";

export function ObservationsPanel({ submissionId, defaultSection }: { submissionId: string; defaultSection?: string | null }) {
  const [data, setData] = useState<Data | null>(null);
  // The section being read, until the officer picks another.
  const [chosen, setChosen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  // Decision 6 (December 2, 2026): the officer chooses, note by note, to share it as early advice.
  const [share, setShare] = useState(false);
  const [showSettled, setShowSettled] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/submissions/${submissionId}/observations`).catch(() => null);
    if (res?.ok) setData((await res.json()) as Data);
  }, [submissionId]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  if (!data) return null;
  const section = chosen ?? (defaultSection && data.sections.some((item) => item.key === defaultSection) ? defaultSection : WHOLE);
  const open = data.observations.filter((row) => row.status === "OPEN");
  const settled = data.observations.filter((row) => row.status === "SETTLED");

  const send = async (url: string, method: "POST" | "PATCH", body: object, key: string, done: string) => {
    setBusy(key);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't save that", { description: result.error ?? TRY_AGAIN });
        return false;
      }
      setData({ ...data, observations: result.observations });
      toast.success(done);
      return true;
    } finally {
      setBusy(null);
    }
  };

  const add = async () => {
    const ok = await send(
      `/api/submissions/${submissionId}/observations`,
      "POST",
      { section: section === WHOLE ? null : section, note, shared: share },
      "add",
      share ? "Noted, and shown to the department as early advice. No email is sent." : "Observation noted. The department isn't told.",
    );
    if (ok) {
      setNote("");
      setShare(false);
    }
  };

  const row = (item: Observation) => (
    <li key={item.id} className="rounded border p-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {item.sectionLabel} · {item.author ?? "Academic Planning"}, {formatDateTime(item.createdAt)} · during {item.phaseName}
          {item.shared && <span className="ml-1 font-medium text-primary">· shared as early advice</span>}
        </p>
        {item.status === "OPEN" && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy !== null}
            onClick={() =>
              void send(
                `/api/submissions/${submissionId}/observations/${item.id}`,
                "PATCH",
                { action: item.shared ? "unshare" : "share" },
                `${item.id}:share`,
                item.shared ? "No longer shown to the department." : "Shown to the department as early advice. No email is sent.",
              )
            }
          >
            {item.shared ? "Stop sharing" : "Share as advice"}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy !== null}
          onClick={() =>
            void send(
              `/api/submissions/${submissionId}/observations/${item.id}`,
              "PATCH",
              { action: item.status === "OPEN" ? "settle" : "reopen" },
              item.id,
              item.status === "OPEN" ? "Settled." : "Reopened.",
            )
          }
        >
          {busy === item.id && <Loader2 className="animate-spin" />}
          {item.status === "OPEN" ? "Settle" : "Reopen"}
        </Button>
      </div>
      <p className="mt-1 whitespace-pre-wrap">{item.note}</p>
      {item.status === "SETTLED" && item.settledAt && (
        <p className="mt-1 text-xs text-muted-foreground">
          Settled{item.settledBy ? ` by ${item.settledBy}` : ""}, {formatDateTime(item.settledAt)}.
        </p>
      )}
    </li>
  );

  return (
    // @container: in the programme page's narrow rail the fields stack; with room they sit side by side.
    <section aria-labelledby={`${submissionId}-observations`} className="@container space-y-3 rounded-md border border-dashed p-3">
      <div>
        <h2 id={`${submissionId}-observations`} className="flex items-center gap-2 text-sm font-semibold">
          <Eye className="size-4" aria-hidden="true" /> DAP observations ({open.length} open)
        </h2>
        <p className="text-xs text-muted-foreground">
          Only Academic Planning sees these, unless you share one as early advice. Noting one changes nothing in the draft; bring them to vetting.
        </p>
      </div>
      <div className="grid gap-2 @[34rem]:grid-cols-[14rem_1fr]">
        <div className="space-y-1">
          <Label htmlFor={`${submissionId}-observation-section`} className="text-xs">
            About
          </Label>
          <Select value={section} onValueChange={setChosen}>
            <SelectTrigger id={`${submissionId}-observation-section`} className="h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={WHOLE}>The whole programme</SelectItem>
              {data.sections.map((item) => (
                <SelectItem key={item.key} value={item.key}>
                  {item.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${submissionId}-observation-note`} className="text-xs">
            Note or observation
          </Label>
          <Textarea
            id={`${submissionId}-observation-note`}
            rows={2}
            maxLength={2000}
            value={note}
            placeholder="What you noticed, and what to look at in vetting"
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" disabled={busy !== null || note.trim().length < 5} onClick={() => void add()}>
          {busy === "add" && <Loader2 className="animate-spin" />} Note it
        </Button>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={share} onChange={(event) => setShare(event.target.checked)} className="size-3.5 accent-primary" />
          Share with the department as early advice (no email, nothing blocked)
        </label>
      </div>
      <SectionMarks submissionId={submissionId} section={defaultSection ?? null} />
      {open.length > 0 && <ul className="space-y-2">{open.map(row)}</ul>}
      {settled.length > 0 && (
        <div>
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setShowSettled(!showSettled)}>
            {showSettled ? "Hide" : "Show"} {settled.length} settled
          </Button>
          {showSettled && <ul className="mt-2 space-y-2">{settled.map(row)}</ul>}
        </div>
      )}
    </section>
  );
}
