"use client";

/**
 * Release R5: the Bulletin Edition. Senate Approval and the Babcock Press
 * phases, once for the whole bulletin (work order N4). Academic Planning
 * locks the Senate pack and records the vote (N6); DAP records the pack's receipt (the Registry desk, retired December 2, 2026,
 * used to confirm it, D10); Babcock Press uploads proofs, applies the amendments and
 * approved corrections, and records the publication (D8, N7, N8); DAP signs
 * off the final proof, approves corrections and errata, and locks the cycle
 * (N9). Each desk sees only its own steps; the server is the authority.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Check, Download, FileText, Loader2, Plus, Upload, X } from "lucide-react";
import { useUser } from "@/contexts/user-context";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-toolbar";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import type { EditionView } from "@/lib/edition/edition";
import { CHANGE_STATUS_LABELS, VERSION_LABELS } from "@/lib/edition/labels";
import { formatDate, formatDateTime } from "@/lib/dates/format";
import { TRY_AGAIN } from "@/lib/messages";
import { cn } from "@/lib/utils";

type View = Extract<EditionView, { edition: unknown }>;
type Change = View["amendments"][number];
type Comparison = {
  master: { label: string };
  against: { label: string; pendingApplied: number };
  differences: { programme: string; programmeName: string; where: string; before: string; after: string; authorisedBy: string[] }[];
  unauthorised: number;
  applied: string[];
} | null;

const ROLES = ["ADMIN", "SUPER_ADMIN", "PRESS"];
const DESK_NAMES = { DAP: "Academic Planning", PRESS: "Babcock Press", REGISTRY: "the Registry" } as const;
const blankChange = { programme: "", location: "", description: "", before: "", after: "" };

const daysWords = (days: number | null) =>
  days === null ? "" : days < 0 ? `${-days} day${days === -1 ? "" : "s"} overdue` : days === 0 ? "due today" : `${days} day${days === 1 ? "" : "s"} left`;

export default function EditionPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useUser();
  const allowed = Boolean(currentUser && ROLES.includes(currentUser.role));
  const [view, setView] = useState<View | { cycle: null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  useEffect(() => {
    if (!userLoading && currentUser && !allowed) router.push("/dashboard");
  }, [userLoading, currentUser, allowed, router]);

  const load = useCallback(async () => {
    const res = await fetch("/api/edition").catch(() => null);
    if (!res?.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setView(await res.json());
  }, []);
  useEffect(() => {
    if (!allowed) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [allowed, load]);

  /** Takes one step; true when it went through. */
  const step = async (action: string, body: Record<string, unknown> = {}, label = action): Promise<boolean> => {
    setBusy(label);
    try {
      const res = await fetch("/api/edition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...body, ...(overrideReason.trim() && { overrideReason: overrideReason.trim() }) }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("That didn't go through", { description: result.error ?? TRY_AGAIN });
        return false;
      }
      toast.success(result.message ?? "Saved.");
      await load();
      return true;
    } finally {
      setBusy(null);
    }
  };

  const upload = async (kind: string, file: File, extra: { round?: number; note?: string } = {}): Promise<string | null> => {
    setBusy(`upload-${kind}`);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("kind", kind);
      if (extra.round) form.set("round", String(extra.round));
      if (extra.note) form.set("note", extra.note);
      if (overrideReason.trim()) form.set("overrideReason", overrideReason.trim());
      const res = await fetch("/api/edition/files", { method: "POST", body: form });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't upload the file", { description: result.error ?? TRY_AGAIN });
        return null;
      }
      toast.success(`${result.name} uploaded.`);
      await load();
      return result.id as string;
    } finally {
      setBusy(null);
    }
  };

  if (!allowed) return null;
  if (failed) return <ErrorState title="Couldn't load the Bulletin Edition." onRetry={() => void load()} />;
  if (!view) return <TableSkeleton columns={5} rows={6} />;
  if (!view.cycle || !("edition" in view)) {
    return (
      <div className="space-y-4">
        <PageHeader title="Bulletin Edition" description="Senate Approval and the Babcock Press phases, once for the whole bulletin." />
        <EmptyState title="No review cycle is running" description="The whole bulletin's phases start when a cycle's programmes are Consolidated." />
      </div>
    );
  }

  const v = view as View;
  const phase = v.edition.phase;
  const pressDue = v.phases.find((item) => item.phase === phase);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bulletin Edition"
        description={`Senate Approval and the Babcock Press phases, once for the whole ${v.cycle.years ?? ""} bulletin. You act here as ${DESK_NAMES[v.desk as keyof typeof DESK_NAMES]}.`}
      />

      <PhaseSteps view={v} />

      {v.override && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Acting as Super Administrator</CardTitle>
            <CardDescription>
              Steps that belong to another desk go through only as an override. Write the reason once here (at least 20 characters); it is flagged in the record and the Activity Log.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} rows={2} aria-label="Override reason" />
          </CardContent>
        </Card>
      )}

      {v.edition.locked && (
        <Card className="border-emerald-300 dark:border-emerald-700">
          <CardContent className="flex items-center gap-2 py-4 text-sm">
            <Check className="size-4 text-emerald-600" />
            The cycle was locked on {v.edition.lockedAt ? formatDate(v.edition.lockedAt) : ""}
            {v.edition.lockedBy ? ` by ${v.edition.lockedBy}` : ""}. Its final text is kept as the starting point for the next cycle.
          </CardContent>
        </Card>
      )}

      {v.desk === "DAP" && <ProgrammesCard view={v} />}

      <CopiesCard view={v} />

      <SenateCard view={v} busy={busy} step={step} upload={upload} />

      {v.desk !== "REGISTRY" && (v.senate || v.files.some((file) => file.kind === "PROOF") || v.canUpload.PROOF) && (
        <ProofsCard view={v} busy={busy} step={step} upload={upload} />
      )}

      {v.senate && v.desk !== "REGISTRY" && <ChangesCard view={v} busy={busy} step={step} />}

      {v.senate && v.desk !== "REGISTRY" && <CompareCard />}

      {v.senate && v.desk !== "REGISTRY" && (
        <PhaseCloseCard view={v} busy={busy} step={step} dueLabel={pressDue?.dueAt ? `${formatDate(pressDue.dueAt)} (${daysWords(pressDue.daysLeft)})` : null} />
      )}

      {(phase >= 9 || v.publications.length > 0) && <PublicationCard view={v} busy={busy} step={step} upload={upload} />}

      {phase === 10 && v.desk !== "REGISTRY" && <ArchiveCard view={v} busy={busy} step={step} />}

      {v.events.length > 0 && <HistoryCard view={v} />}
    </div>
  );
}

function PhaseSteps({ view }: { view: View }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <ol className="grid gap-3 sm:grid-cols-5" aria-label="The whole bulletin's phases">
          {view.phases.map((item) => (
            <li
              key={item.phase}
              aria-current={item.state === "CURRENT" ? "step" : undefined}
              className={cn(
                "rounded-md border p-3 text-sm",
                item.state === "CURRENT" && "border-primary ring-2 ring-primary/15",
                item.state === "DONE" && "bg-muted/40",
              )}
            >
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
                    item.state === "DONE" && "border-primary bg-primary text-primary-foreground",
                    item.state === "CURRENT" && "border-primary text-primary",
                  )}
                >
                  {item.state === "DONE" ? <Check className="size-3.5" /> : item.phase}
                </span>
                <span className="font-medium leading-tight">{item.name}</span>
              </div>
              {/* N4: the owner under every step. */}
              <p className="mt-1 text-xs text-muted-foreground">{item.owner}</p>
              {item.dueAt && (
                <p className="mt-1 text-xs">
                  {item.opensAt ? `${formatDate(item.opensAt)} to ` : "Due "}
                  {formatDate(item.dueAt)}
                  {item.state === "CURRENT" && item.daysLeft !== null && (
                    <span className={cn("block", item.daysLeft < 0 ? "font-medium text-destructive" : "text-muted-foreground")}>{daysWords(item.daysLeft)}</span>
                  )}
                </p>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function ProgrammesCard({ view }: { view: View }) {
  const [open, setOpen] = useState(false);
  const { consolidated, total, notYet } = view.programmes;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Consolidated programmes</CardTitle>
        <CardDescription>
          {consolidated} of {total} programmes are Consolidated (approved for Senate at Phase 5). Only Consolidated programmes go into the Senate pack and the copies.
        </CardDescription>
      </CardHeader>
      {notYet.length > 0 && (
        <CardContent>
          <Button variant="outline" size="sm" onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Show"} the {notYet.length} not Consolidated yet
          </Button>
          {open && (
            <TableCard className="mt-3">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Programme</TableHead>
                    <TableHead>School</TableHead>
                    <TableHead>Where it is</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {notYet.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-medium">{row.programme}</TableCell>
                      <TableCell className="text-sm">{row.school}</TableCell>
                      <TableCell className="text-sm">Phase {row.phase}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </CardContent>
      )}
    </Card>
  );
}

function CopiesCard({ view }: { view: View }) {
  const options = useMemo(() => {
    const items: { value: string; label: string }[] = [];
    if (view.canExport.draft && view.programmes.consolidated > 0) items.push({ value: "draft", label: `${VERSION_LABELS.DRAFT} (made now)` });
    for (const version of [...view.versions].reverse()) items.push({ value: version.id, label: version.label });
    if (view.senate && view.desk !== "REGISTRY") items.push({ value: "current", label: `${VERSION_LABELS.CURRENT} (with the changes applied so far)` });
    return items;
  }, [view]);
  const [which, setWhich] = useState(options[0]?.value ?? "");
  const [school, setSchool] = useState("ALL");
  if (options.length === 0) return null;
  const chosen = options.some((option) => option.value === which) ? which : options[0].value;
  const href = (format: string) => `/api/edition/export?which=${encodeURIComponent(chosen)}&format=${format}${school !== "ALL" ? `&school=${encodeURIComponent(school)}` : ""}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Copies of the bulletin</CardTitle>
        <CardDescription>
          The whole bulletin or one school&apos;s volume, in the DAP layout: cover, contents, school and department sections, credit summaries and a course index.
          {view.canExport.package ? " The Press package has the structured text, styles, images and the list of fonts, so nothing is retyped." : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 md:flex-row md:items-end">
        <div className="space-y-1">
          <Label htmlFor="copy-which">Text</Label>
          <Select value={chosen} onValueChange={setWhich}>
            <SelectTrigger id="copy-which" className="w-80">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="copy-school">Volume</Label>
          <Select value={school} onValueChange={setSchool}>
            <SelectTrigger id="copy-school" className="w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Whole bulletin</SelectItem>
              {view.programmes.schools.map((item) => (
                <SelectItem key={item.code} value={item.code}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href={href("pdf")}>
              <Download className="size-4" /> PDF
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href={href("docx")}>
              <Download className="size-4" /> Word
            </a>
          </Button>
          {view.canExport.package && (
            <Button asChild variant="outline">
              <a href={href("package")}>
                <Download className="size-4" /> Press package
              </a>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

type StepFn = (action: string, body?: Record<string, unknown>, label?: string) => Promise<boolean>;
type UploadFn = (kind: string, file: File, extra?: { round?: number; note?: string }) => Promise<string | null>;

function ChangeRowsEditor({ rows, setRows, what }: { rows: (typeof blankChange)[]; setRows: (rows: (typeof blankChange)[]) => void; what: string }) {
  const set = (index: number, key: keyof typeof blankChange, value: string) => setRows(rows.map((row, at) => (at === index ? { ...row, [key]: value } : row)));
  return (
    <div className="space-y-3">
      {rows.map((row, index) => (
        <div key={index} className="space-y-2 rounded-md border p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">
              {what} {index + 1}
            </span>
            <Button variant="ghost" size="sm" onClick={() => setRows(rows.filter((_, at) => at !== index))} aria-label={`Remove ${what.toLowerCase()} ${index + 1}`}>
              <X className="size-4" />
            </Button>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            <Input placeholder="Programme code (e.g. BUSCS-CSC-BSC)" value={row.programme} onChange={(event) => set(index, "programme", event.target.value)} aria-label="Programme code" />
            <Input placeholder="Where (e.g. Admission, UTME requirements)" value={row.location} onChange={(event) => set(index, "location", event.target.value)} aria-label="Where" />
          </div>
          <Textarea placeholder="What changes" value={row.description} onChange={(event) => set(index, "description", event.target.value)} rows={2} aria-label="What changes" />
          <div className="grid gap-2 md:grid-cols-2">
            <Textarea
              placeholder="Exact text to replace (optional; leave empty for a change that isn't to the words)"
              value={row.before}
              onChange={(event) => set(index, "before", event.target.value)}
              rows={2}
              aria-label="Text to replace"
            />
            <Textarea placeholder="Replacement text" value={row.after} onChange={(event) => set(index, "after", event.target.value)} rows={2} aria-label="Replacement text" />
          </div>
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => setRows([...rows, { ...blankChange }])}>
        <Plus className="size-4" /> Add {what.toLowerCase()}
      </Button>
    </div>
  );
}

function SenateCard({ view, busy, step, upload }: { view: View; busy: string | null; step: StepFn; upload: UploadFn }) {
  const [note, setNote] = useState("");
  const [meetingDate, setMeetingDate] = useState("");
  const [resolution, setResolution] = useState("");
  const [minutesId, setMinutesId] = useState<string | null>(null);
  const [amendments, setAmendments] = useState<(typeof blankChange)[]>([]);
  const [referIds, setReferIds] = useState<string[]>([]);
  const [referReason, setReferReason] = useState("");
  // Stage 3: when the referred programmes are due back.
  const [referDue, setReferDue] = useState("");
  const pack = view.senatePack;
  const minutesFiles = view.files.filter((file) => file.kind === "SENATE_MINUTES");
  const chosenMinutes = minutesId ?? minutesFiles[0]?.id ?? null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Senate Approval</CardTitle>
        <CardDescription>
          The Senate pack goes to Senate by May 21, 2027 and is copied to Babcock Press. To close Senate Approval, Academic Planning records the meeting date, resolution number, minutes and any amendments, by number. Recording the vote re-plans Babcock Press&apos;s dates up to June 30, 2027.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <div className="space-y-2">
          <h3 className="font-medium">Senate pack</h3>
          {pack ? (
            <p>
              Locked {pack.lockedAt ? formatDateTime(pack.lockedAt) : ""}
              {pack.lockedBy ? ` by ${pack.lockedBy}` : ""}.{" "}
              {pack.receivedAt ? (
                <span className="text-emerald-700 dark:text-emerald-300">
                  Receipt recorded {formatDateTime(pack.receivedAt)}
                  {pack.receivedBy ? ` (${pack.receivedBy})` : ""}.
                </span>
              ) : (
                <span className="text-muted-foreground">Its receipt isn&apos;t recorded yet.</span>
              )}
            </p>
          ) : (
            <p className="text-muted-foreground">Not locked yet.</p>
          )}
          {view.can.LOCK_SENATE_PACK && (
            <div className="flex flex-col gap-2 md:flex-row md:items-end">
              <div className="flex-1 space-y-1">
                <Label htmlFor="pack-note">Note (optional)</Label>
                <Input id="pack-note" value={note} onChange={(event) => setNote(event.target.value)} />
              </div>
              <Button disabled={busy !== null || view.programmes.consolidated === 0} onClick={() => void step("LOCK_SENATE_PACK", { note }, "lock")}>
                {busy === "lock" && <Loader2 className="size-4 animate-spin" />}
                {pack ? "Lock the pack again" : "Lock the Senate pack"}
              </Button>
            </div>
          )}
          {view.can.CONFIRM_RECEIPT && pack && !pack.receivedAt && (
            <Button disabled={busy !== null} onClick={() => void step("CONFIRM_RECEIPT", {}, "receipt")}>
              {busy === "receipt" && <Loader2 className="size-4 animate-spin" />}
              Record that the pack was received
            </Button>
          )}
        </div>

        {view.senate ? (
          <div className="space-y-2">
            <h3 className="font-medium">Senate&apos;s decision</h3>
            <p>
              Approved at the meeting of {view.senate.meetingDate ? formatDate(view.senate.meetingDate) : ""}, resolution {view.senate.resolution}. Recorded{" "}
              {formatDateTime(view.senate.recordedAt)}
              {view.senate.recordedBy ? ` by ${view.senate.recordedBy}` : ""}.
              {view.senate.minutesFileId && (
                <>
                  {" "}
                  <a className="text-primary underline" href={`/api/edition/files/${view.senate.minutesFileId}`} target="_blank" rel="noreferrer">
                    Read the minutes
                  </a>
                  .
                </>
              )}
            </p>
            {view.senate.shortBy ? (
              <p className="flex items-center gap-2 font-medium text-destructive">
                <AlertTriangle className="size-4" /> Fewer than 6 working days remained after the vote; Academic Planning and Babcock Press were alerted.
              </p>
            ) : null}
            {view.amendments.length > 0 && <p>{view.amendments.length} Senate amendment{view.amendments.length === 1 ? "" : "s"}: see Changes below.</p>}
          </div>
        ) : !pack ? (
          view.can.RECORD_SENATE_DECISION && <p className="text-muted-foreground">Senate&apos;s decision is recorded here once the pack is locked.</p>
        ) : (
          view.can.RECORD_SENATE_DECISION && (
            <div className="space-y-3 rounded-md border p-4">
              <h3 className="font-medium">Record Senate&apos;s decision</h3>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="senate-date">Date of the Senate meeting</Label>
                  <Input id="senate-date" type="date" value={meetingDate} onChange={(event) => setMeetingDate(event.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="senate-resolution">Resolution number</Label>
                  <Input id="senate-resolution" value={resolution} onChange={(event) => setResolution(event.target.value)} placeholder="e.g. SEN/2027/06/14" />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="senate-minutes">Minutes (PDF)</Label>
                {minutesFiles.length > 0 && (
                  <Select value={chosenMinutes ?? undefined} onValueChange={setMinutesId}>
                    <SelectTrigger className="w-96" aria-label="Minutes to attach">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {minutesFiles.map((file) => (
                        <SelectItem key={file.id} value={file.id}>
                          {file.name} ({formatDate(file.uploadedAt)})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {view.canUpload.SENATE_MINUTES && (
                  <Input
                    id="senate-minutes"
                    type="file"
                    accept="application/pdf"
                    disabled={busy !== null}
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      const id = await upload("SENATE_MINUTES", file);
                      if (id) setMinutesId(id);
                      event.target.value = "";
                    }}
                  />
                )}
              </div>
              <div className="space-y-1">
                <Label>Senate amendments</Label>
                <p className="text-xs text-muted-foreground">
                  Number them as Senate did. For a change to the words, give the exact text to replace and its replacement; Babcock Press applies it and the comparison shows it.
                </p>
                <ChangeRowsEditor rows={amendments} setRows={setAmendments} what="Amendment" />
              </div>
              <Button
                disabled={busy !== null || !meetingDate || !resolution.trim() || !chosenMinutes}
                onClick={async () => {
                  const done = await step(
                    "RECORD_SENATE_DECISION",
                    { meetingDate, resolution, minutesFileId: chosenMinutes, amendments: amendments.map((row) => ({ ...row, before: row.before || null })) },
                    "senate",
                  );
                  if (done) setAmendments([]);
                }}
              >
                {busy === "senate" && <Loader2 className="size-4 animate-spin" />}
                Record the decision
              </Button>
            </div>
          )
        )}

        {view.can.REFER_BACK && view.programmes.consolidatedList.length > 0 && (
          <details className="rounded-md border p-4">
            <summary className="cursor-pointer font-medium">Senate referred programmes back</summary>
            <p className="mt-2 text-xs text-muted-foreground">They go back to Consolidation (Phase 5). Lock the Senate pack again once they are Consolidated.</p>
            <div className="mt-3 max-h-64 space-y-1 overflow-y-auto">
              {view.programmes.consolidatedList.map((row) => (
                <label key={row.id} className="flex items-center gap-2">
                  <Checkbox
                    checked={referIds.includes(row.id)}
                    onCheckedChange={(checked) => setReferIds(checked ? [...referIds, row.id] : referIds.filter((id) => id !== row.id))}
                  />
                  <span>
                    {row.programme} <span className="text-xs text-muted-foreground">({row.school})</span>
                  </span>
                </label>
              ))}
            </div>
            <Textarea className="mt-3" placeholder="What Senate asked for" value={referReason} onChange={(event) => setReferReason(event.target.value)} rows={2} aria-label="What Senate asked for" />
            <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              Due back (optional)
              <Input type="date" className="h-8 w-48" value={referDue} onChange={(event) => setReferDue(event.target.value)} aria-label="Due back" />
            </label>
            <Button
              className="mt-2"
              variant="outline"
              disabled={busy !== null || referIds.length === 0}
              onClick={async () => {
                if (await step("REFER_BACK", { submissionIds: referIds, reason: referReason, ...(referDue && { dueDate: referDue }) }, "refer")) {
                  setReferIds([]);
                  setReferReason("");
                  setReferDue("");
                }
              }}
            >
              Return {referIds.length || ""} to Consolidation
            </Button>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

function CommentBox({ fileId, busy, step }: { fileId: string | null; busy: string | null; step: StepFn }) {
  const [text, setText] = useState("");
  return (
    <div className="flex gap-2">
      <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="Add a comment" aria-label="Comment" />
      <Button
        variant="outline"
        disabled={busy !== null || text.trim().length < 2}
        onClick={async () => {
          if (await step("COMMENT", { fileId, body: text }, `comment-${fileId}`)) setText("");
        }}
      >
        Comment
      </Button>
    </div>
  );
}

function ProofsCard({ view, busy, step, upload }: { view: View; busy: string | null; step: StepFn; upload: UploadFn }) {
  const [round, setRound] = useState("1");
  const proofs = view.files.filter((file) => file.kind === "PROOF" || file.kind === "FINAL_PROOF");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Proofs</CardTitle>
        <CardDescription>
          Babcock Press typesets the Senate pack while Senate considers it: round 1 by June 4, 2027 and round 2 by June 11, 2027. Comments go on each proof here. Academic Planning signs off the final proof.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {(view.canUpload.PROOF || view.canUpload.FINAL_PROOF) && (
          <div className="flex flex-col gap-3 md:flex-row md:items-end">
            {view.canUpload.PROOF && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="proof-round">Round</Label>
                  <Select value={round} onValueChange={setRound}>
                    <SelectTrigger id="proof-round" className="w-32">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 4].map((item) => (
                        <SelectItem key={item} value={String(item)}>
                          Round {item}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="proof-file">Upload a proof (PDF, up to 60 MB)</Label>
                  <Input
                    id="proof-file"
                    type="file"
                    accept="application/pdf"
                    disabled={busy !== null}
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (file) await upload("PROOF", file, { round: Number(round) });
                      event.target.value = "";
                    }}
                  />
                </div>
              </>
            )}
            {view.canUpload.FINAL_PROOF && (
              <div className="space-y-1">
                <Label htmlFor="final-proof-file">Upload the final proof</Label>
                <Input
                  id="final-proof-file"
                  type="file"
                  accept="application/pdf"
                  disabled={busy !== null}
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (file) await upload("FINAL_PROOF", file);
                    event.target.value = "";
                  }}
                />
              </div>
            )}
            {busy?.startsWith("upload-") && <Loader2 className="size-4 animate-spin" />}
          </div>
        )}
        {proofs.length === 0 ? (
          <p className="text-muted-foreground">No proofs yet.</p>
        ) : (
          <div className="space-y-3">
            {proofs.map((file) => (
              <div key={file.id} className="space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <a className="flex items-center gap-2 font-medium text-primary underline" href={`/api/edition/files/${file.id}`} target="_blank" rel="noreferrer">
                    <FileText className="size-4" />
                    {file.kind === "FINAL_PROOF" ? "Final proof" : `Round ${file.round}`}: {file.name}
                  </a>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(file.uploadedAt)}
                    {file.uploadedBy ? `, ${file.uploadedBy}` : ""}
                  </span>
                </div>
                {file.comments.map((item) => (
                  <div key={item.id} className={cn("flex items-start justify-between gap-2 rounded bg-muted/40 px-3 py-2", item.resolved && "opacity-60")}>
                    <p>
                      <span className="font-medium">{item.author}:</span> {item.body}
                      <span className="ml-1 text-xs text-muted-foreground">{formatDateTime(item.at)}</span>
                    </p>
                    {!item.resolved && view.can.RESOLVE_COMMENT && (
                      <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void step("RESOLVE_COMMENT", { commentId: item.id }, `resolve-${item.id}`)}>
                        Resolved
                      </Button>
                    )}
                  </div>
                ))}
                {view.can.COMMENT && <CommentBox fileId={file.id} busy={busy} step={step} />}
              </div>
            ))}
          </div>
        )}
        {view.finalProof ? (
          <p className="text-emerald-700 dark:text-emerald-300">
            Final proof signed off {formatDateTime(view.finalProof.signedOffAt)}
            {view.finalProof.signedOffBy ? ` by ${view.finalProof.signedOffBy}` : ""}.
          </p>
        ) : (
          view.can.SIGN_OFF_FINAL_PROOF && (
            <Button disabled={busy !== null || !view.files.some((file) => file.kind === "FINAL_PROOF")} onClick={() => void step("SIGN_OFF_FINAL_PROOF", {}, "signoff")}>
              {busy === "signoff" && <Loader2 className="size-4 animate-spin" />}
              Sign off the final proof
            </Button>
          )
        )}
      </CardContent>
    </Card>
  );
}

function ChangeTable({ rows, view, busy, step }: { rows: Change[]; view: View; busy: string | null; step: StepFn }) {
  const [declining, setDeclining] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">None.</p>;
  return (
    <TableCard>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-28">Number</TableHead>
            <TableHead>What changes</TableHead>
            <TableHead className="w-40">Status</TableHead>
            <TableHead className="w-48 text-right">Step</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((change) => (
            <TableRow key={change.id}>
              <TableCell className="align-top font-medium">{change.name}</TableCell>
              <TableCell className="align-top text-sm">
                <p>{change.description}</p>
                {(change.programme || change.location) && (
                  <p className="text-xs text-muted-foreground">{[change.programme, change.location].filter(Boolean).join(" · ")}</p>
                )}
                {change.before !== null && (
                  <p className="mt-1 text-xs">
                    <span className="line-through decoration-destructive">{change.before}</span>
                    {" → "}
                    <span className="font-medium">{change.after || "(removed)"}</span>
                  </p>
                )}
                {change.response && <p className="mt-1 text-xs text-muted-foreground">DAP: {change.response}</p>}
              </TableCell>
              <TableCell className="align-top text-sm">
                <Badge variant={change.status === "APPLIED" ? "secondary" : change.status === "DECLINED" ? "outline" : "default"}>{CHANGE_STATUS_LABELS[change.status] ?? change.status}</Badge>
                {change.appliedAt && <span className="mt-1 block text-xs text-muted-foreground">{formatDate(change.appliedAt)}</span>}
              </TableCell>
              <TableCell className="space-y-2 text-right align-top">
                {change.status === "APPROVED" && view.can.APPLY_CHANGE && (
                  <Button size="sm" disabled={busy !== null} onClick={() => void step("APPLY_CHANGE", { changeId: change.id }, `apply-${change.id}`)}>
                    Mark applied
                  </Button>
                )}
                {change.status === "PROPOSED" && view.can.DECIDE_CHANGE && (
                  <div className="flex flex-col items-end gap-2">
                    <Button size="sm" disabled={busy !== null} onClick={() => void step("DECIDE_CHANGE", { changeId: change.id, decision: "APPROVE" }, `decide-${change.id}`)}>
                      Approve
                    </Button>
                    {declining === change.id ? (
                      <div className="w-56 space-y-1">
                        <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why not" aria-label="Why it is declined" />
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy !== null}
                          onClick={async () => {
                            if (await step("DECIDE_CHANGE", { changeId: change.id, decision: "DECLINE", response: reason }, `decide-${change.id}`)) {
                              setDeclining(null);
                              setReason("");
                            }
                          }}
                        >
                          Decline
                        </Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => setDeclining(change.id)}>
                        Decline…
                      </Button>
                    )}
                  </div>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}

function ProposeChange({ action, what, busy, step }: { action: string; what: string; busy: string | null; step: StepFn }) {
  const [rows, setRows] = useState<(typeof blankChange)[]>([]);
  return (
    <div className="space-y-2">
      <ChangeRowsEditor rows={rows} setRows={setRows} what={what} />
      {rows.length > 0 && (
        <Button
          disabled={busy !== null}
          onClick={async () => {
            for (const row of rows) {
              const ok = await step(action, { ...row, before: row.before || null }, "propose");
              if (!ok) return;
            }
            setRows([]);
          }}
        >
          {busy === "propose" && <Loader2 className="size-4 animate-spin" />}
          Send {rows.length === 1 ? `the ${what.toLowerCase()}` : `${rows.length} ${what.toLowerCase()}s`}
        </Button>
      )}
    </div>
  );
}

function ChangesCard({ view, busy, step }: { view: View; busy: string | null; step: StepFn }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Changes after the vote</CardTitle>
        <CardDescription>
          Babcock Press changes the layout, never the words. Every change to the words is a Senate amendment or a correction Academic Planning approved; applying it changes the text in the app.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Senate amendments</h3>
          <ChangeTable rows={view.amendments} view={view} busy={busy} step={step} />
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Corrections</h3>
          <ChangeTable rows={view.corrections} view={view} busy={busy} step={step} />
          {view.can.PROPOSE_CORRECTION && <ProposeChange action="PROPOSE_CORRECTION" what="Correction" busy={busy} step={step} />}
        </section>
        {(view.edition.phase === 10 || view.errata.length > 0) && (
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Errata (until August 27, 2027)</h3>
            <ChangeTable rows={view.errata} view={view} busy={busy} step={step} />
            {view.can.PROPOSE_ERRATUM && <ProposeChange action="PROPOSE_ERRATUM" what="Erratum" busy={busy} step={step} />}
          </section>
        )}
      </CardContent>
    </Card>
  );
}

function CompareCard() {
  const [result, setResult] = useState<Comparison | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const compare = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/edition/compare").catch(() => null);
      const body = await res?.json().catch(() => null);
      if (!res?.ok) {
        toast.error("Couldn't compare the texts", { description: body?.error ?? TRY_AGAIN });
        return;
      }
      setResult(body);
    } finally {
      setLoading(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Approved master against the text now</CardTitle>
        <CardDescription>Every difference from the text Senate approved, with the amendment or correction behind it. A difference with none stops the final sign-off.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Button variant="outline" disabled={loading} onClick={() => void compare()}>
          {loading && <Loader2 className="size-4 animate-spin" />}
          Compare
        </Button>
        {result && (
          <>
            <p>
              {result.differences.length === 0
                ? "No differences: the text is the approved master."
                : `${result.differences.length} difference${result.differences.length === 1 ? "" : "s"}; ${result.unauthorised === 0 ? "every one is authorised." : `${result.unauthorised} with no authority.`}`}
            </p>
            {result.differences.length > 0 && (
              <TableCard>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Programme</TableHead>
                      <TableHead>Where</TableHead>
                      <TableHead>Was</TableHead>
                      <TableHead>Now</TableHead>
                      <TableHead>Authority</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {result.differences.map((difference, index) => (
                      <TableRow key={index}>
                        <TableCell className="align-top text-sm">{difference.programmeName}</TableCell>
                        <TableCell className="align-top text-sm">{difference.where}</TableCell>
                        <TableCell className="max-w-xs whitespace-pre-wrap align-top text-xs">{difference.before}</TableCell>
                        <TableCell className="max-w-xs whitespace-pre-wrap align-top text-xs">{difference.after}</TableCell>
                        <TableCell className={cn("align-top text-sm", difference.authorisedBy.length === 0 && "font-medium text-destructive")}>
                          {difference.authorisedBy.length ? difference.authorisedBy.join(", ") : "None"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function PhaseCloseCard({ view, busy, step, dueLabel }: { view: View; busy: string | null; step: StepFn; dueLabel: string | null }) {
  const [reason, setReason] = useState("");
  const phase = view.edition.phase;
  if (!view.advance && !view.can.SEND_BACK) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{view.edition.phaseName}</CardTitle>
        <CardDescription>
          {dueLabel ? `Due ${dueLabel}. ` : ""}
          {view.advance ? `To close it: ${view.advance.needs}` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 md:flex-row md:items-end">
        {view.advance && view.can.ADVANCE && (
          <Button disabled={busy !== null} onClick={() => void step("ADVANCE", {}, "advance")}>
            {busy === "advance" && <Loader2 className="size-4 animate-spin" />}
            {view.advance.label}
          </Button>
        )}
        {view.can.SEND_BACK && phase > 7 && (
          <div className="flex flex-1 flex-col gap-2 md:flex-row md:items-end">
            <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why it goes back" aria-label="Why it goes back" />
            <Button
              variant="outline"
              disabled={busy !== null || reason.trim().length < 10}
              onClick={async () => {
                if (await step("SEND_BACK", { reason }, "back")) setReason("");
              }}
            >
              Send back a phase
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PublicationCard({ view, busy, step, upload }: { view: View; busy: string | null; step: StepFn; upload: UploadFn }) {
  const [version, setVersion] = useState("");
  const [publishedOn, setPublishedOn] = useState("");
  const [links, setLinks] = useState<Record<string, string>>({});
  const [recipients, setRecipients] = useState("");
  const [copies, setCopies] = useState("");
  const [printedOn, setPrintedOn] = useState("");
  const [printNote, setPrintNote] = useState("");
  const published = view.files.filter((file) => file.kind === "PUBLISHED");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Digital publication</CardTitle>
        <CardDescription>
          Digital copies by June 30, 2027: the full bulletin as a PDF, a PDF for each school, the web edition, an email to all academic staff, and links on the staff and student portals. The app keeps the version, links, date and recipients.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {view.publications.map((item) => (
          <div key={item.id} className="space-y-1 rounded-md border p-3">
            <p className="font-medium">
              {item.version}, sent out {item.publishedOn ? formatDate(item.publishedOn) : ""}
              {item.recordedBy ? ` (recorded by ${item.recordedBy})` : ""}
            </p>
            <ul className="list-inside list-disc">
              {view.publicationLinks
                .filter((link) => item.links[link.key])
                .map((link) => (
                  <li key={link.key}>
                    {link.label}:{" "}
                    <a className="text-primary underline" href={item.links[link.key]} target="_blank" rel="noreferrer">
                      {item.links[link.key]}
                    </a>
                  </li>
                ))}
            </ul>
            <p className="text-muted-foreground">Recipients: {item.recipients}</p>
          </div>
        ))}
        {view.can.RECORD_PUBLICATION && (
          <div className="space-y-3 rounded-md border p-4">
            <h3 className="font-medium">Record the publication</h3>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="pub-version">Version published</Label>
                <Input id="pub-version" value={version} onChange={(event) => setVersion(event.target.value)} placeholder={`${view.cycle.years ?? ""} Academic Bulletin, first edition`} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pub-date">Date the copies went out</Label>
                <Input id="pub-date" type="date" value={publishedOn} onChange={(event) => setPublishedOn(event.target.value)} />
              </div>
              {view.publicationLinks.map((link) => (
                <div key={link.key} className="space-y-1">
                  <Label htmlFor={`pub-${link.key}`}>{link.label}</Label>
                  <Input id={`pub-${link.key}`} value={links[link.key] ?? ""} onChange={(event) => setLinks({ ...links, [link.key]: event.target.value })} placeholder="https://" />
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <Label htmlFor="pub-recipients">Who received them</Label>
              <Textarea id="pub-recipients" value={recipients} onChange={(event) => setRecipients(event.target.value)} rows={2} placeholder="All academic staff by email; staff and student portals" />
            </div>
            <Button disabled={busy !== null || !version.trim() || !publishedOn || recipients.trim().length < 5} onClick={() => void step("RECORD_PUBLICATION", { version, publishedOn, links, recipients }, "publish")}>
              {busy === "publish" && <Loader2 className="size-4 animate-spin" />}
              Record the publication
            </Button>
          </div>
        )}
        {(published.length > 0 || view.canUpload.PUBLISHED) && (
          <div className="space-y-2">
            <h3 className="font-medium">Published files</h3>
            {published.map((file) => (
              <a key={file.id} className="flex items-center gap-2 text-primary underline" href={`/api/edition/files/${file.id}`} target="_blank" rel="noreferrer">
                <FileText className="size-4" /> {file.name}
              </a>
            ))}
            {view.canUpload.PUBLISHED && (
              <Label className="flex w-fit cursor-pointer items-center gap-2 rounded-md border px-3 py-2">
                <Upload className="size-4" /> Upload a published PDF
                <input
                  type="file"
                  accept="application/pdf"
                  className="sr-only"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (file) await upload("PUBLISHED", file);
                    event.target.value = "";
                  }}
                />
              </Label>
            )}
          </div>
        )}
        {(view.printRuns.length > 0 || view.can.RECORD_PRINT_RUN) && (
          <div className="space-y-2">
            <h3 className="font-medium">Print runs</h3>
            {view.printRuns.map((run) => (
              <p key={run.id}>
                {run.copies} copies, {run.printedOn ? formatDate(run.printedOn) : ""}
                {run.note ? `: ${run.note}` : ""}
              </p>
            ))}
            {view.can.RECORD_PRINT_RUN && (
              <div className="flex flex-col gap-2 md:flex-row md:items-end">
                <Input type="number" min={1} value={copies} onChange={(event) => setCopies(event.target.value)} placeholder="Copies" aria-label="Copies printed" className="md:w-32" />
                <Input type="date" value={printedOn} onChange={(event) => setPrintedOn(event.target.value)} aria-label="Date printed" className="md:w-44" />
                <Input value={printNote} onChange={(event) => setPrintNote(event.target.value)} placeholder="Note (optional)" aria-label="Note" />
                <Button
                  variant="outline"
                  disabled={busy !== null || !copies || !printedOn}
                  onClick={async () => {
                    if (await step("RECORD_PRINT_RUN", { copies: Number(copies), printedOn, note: printNote }, "print")) {
                      setCopies("");
                      setPrintNote("");
                    }
                  }}
                >
                  Record the print run
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ArchiveCard({ view, busy, step }: { view: View; busy: string | null; step: StepFn }) {
  const [word, setWord] = useState("");
  if (!view.can.LOCK_CYCLE) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Lock the cycle</CardTitle>
        <CardDescription>
          Before the 2027/2028 session. Settle every erratum first. Locking keeps the final text as the starting point for the next cycle, and nothing in this edition can change afterwards.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 md:flex-row md:items-end">
        <div className="space-y-1">
          <Label htmlFor="lock-word">Type LOCK to confirm</Label>
          <Input id="lock-word" value={word} onChange={(event) => setWord(event.target.value)} className="md:w-40" />
        </div>
        <Button variant="destructive" disabled={busy !== null || word !== "LOCK"} onClick={() => void step("LOCK_CYCLE", { confirm: word }, "lockcycle")}>
          {busy === "lockcycle" && <Loader2 className="size-4 animate-spin" />}
          Lock the cycle
        </Button>
      </CardContent>
    </Card>
  );
}

function HistoryCard({ view }: { view: View }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">History</CardTitle>
        <CardDescription>Every step on the whole bulletin. Overrides are flagged.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2 text-sm">
          {view.events.map((item) => (
            <li key={item.id} className="flex flex-col gap-0.5 border-b pb-2 last:border-0">
              <span>
                {item.flagged && (
                  <Badge variant="destructive" className="mr-2">
                    Override
                  </Badge>
                )}
                {item.note}
              </span>
              <span className="text-xs text-muted-foreground">
                Phase {item.phase} · {formatDateTime(item.at)}
                {item.actor ? ` · ${item.actor}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

