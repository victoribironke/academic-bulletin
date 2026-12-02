"use client";

/**
 * Task L1: the Dean's school workspace. Every programme in the school with
 * its stage, readiness and days left, reviewable as soon as it arrives; the
 * school-wide checks; and returning several programmes at once, each with
 * its revision items (D7). Academic Planning picks any school.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Timer, Undo2 } from "lucide-react";
import { useUser } from "@/contexts/user-context";
import { PageHeader } from "@/components/shared/page-header";
import { WorkspaceTabs } from "@/components/navigation/section-tabs";
import { TableCard } from "@/components/shared/table-toolbar";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  RevisionItemsEditor,
  blankRevisionItem,
  revisionItemsReady,
  type RevisionItemDraft,
} from "@/components/submissions/revision-items-editor";
import { SCHOOL_FINDING_LABELS, type SchoolFinding, type SchoolFindingKind } from "@/lib/oversight/school-labels";
import { policyLinkFor } from "@/lib/checks/policy-links";
import type { SchoolProgrammeRow } from "@/lib/oversight/school";
import { turnaroundLabel } from "@/lib/submissions/turnaround-label";
import { TRY_AGAIN } from "@/lib/messages";
import type { SubmissionStatus } from "@prisma/client";

type Workspace = {
  school: { id: string; name: string; code: string; dean: string | null };
  cycle: { id: string; name: string } | null;
  deanDeadline: { headline: string; dueLine: string; nextLine: string | null; state: string } | null;
  programmes: SchoolProgrammeRow[];
  findings: SchoolFinding[];
  schools: { id: string; name: string; code: string }[];
  canReturn: boolean;
};

type ReturnResult = { submissionId: string; ok: boolean; programme?: string; items?: number; error?: string };

function Readiness({ row }: { row: SchoolProgrammeRow }) {
  if (row.mustFix === 0 && row.toCheck === 0) return <span className="text-emerald-700 dark:text-emerald-300">Ready</span>;
  return (
    <span>
      {row.mustFix > 0 && <span className="font-medium text-destructive">{row.mustFix} to fix</span>}
      {row.mustFix > 0 && row.toCheck > 0 && " · "}
      {row.toCheck > 0 && <span className="text-amber-700 dark:text-amber-300">{row.toCheck} to check</span>}
    </span>
  );
}

export default function SchoolPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useUser();
  const isAdmin = currentUser?.role === "ADMIN" || currentUser?.role === "SUPER_ADMIN";
  const allowed = currentUser?.role === "DEAN" || isAdmin;
  // undefined until the address has been read (?schoolId= from the control tower).
  const [schoolId, setSchoolId] = useState<string | null | undefined>(undefined);
  const [data, setData] = useState<Workspace | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [returning, setReturning] = useState(false);
  const [sameForAll, setSameForAll] = useState(true);
  const [sharedItems, setSharedItems] = useState<RevisionItemDraft[]>([blankRevisionItem()]);
  const [perProgramme, setPerProgramme] = useState<Record<string, RevisionItemDraft[]>>({});
  const [remarks, setRemarks] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ReturnResult[] | null>(null);

  useEffect(() => {
    if (!userLoading && currentUser && !allowed) router.push("/dashboard");
  }, [userLoading, currentUser, allowed, router]);
  useEffect(() => {
    const timer = window.setTimeout(() => setSchoolId(new URLSearchParams(window.location.search).get("schoolId")), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const load = useCallback(async () => {
    const query = schoolId ? `?schoolId=${encodeURIComponent(schoolId)}` : "";
    const res = await fetch(`/api/school${query}`).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) {
      setFailed(body.error ?? "Couldn't load the school.");
      return;
    }
    setFailed(null);
    setData(body);
    setSelected((current) => current.filter((id) => body.programmes.some((row: SchoolProgrammeRow) => row.submissionId === id && row.reviewable)));
  }, [schoolId]);
  useEffect(() => {
    if (!allowed || schoolId === undefined) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [allowed, schoolId, load]);

  const grouped = useMemo(() => {
    const groups = new Map<SchoolFindingKind, SchoolFinding[]>();
    for (const finding of data?.findings ?? []) groups.set(finding.kind, [...(groups.get(finding.kind) ?? []), finding]);
    return [...groups];
  }, [data]);

  if (!allowed) return null;
  if (failed) return <ErrorState title={failed} onRetry={() => void load()} />;
  if (!data) return <TableSkeleton columns={6} rows={6} />;

  const reviewable = data.programmes.filter((row) => row.reviewable);
  const chosen = data.programmes.filter((row) => selected.includes(row.submissionId));
  const itemsFor = (id: string) => (sameForAll ? sharedItems : (perProgramme[id] ?? [blankRevisionItem()]));
  const ready =
    chosen.length > 0 &&
    chosen.every((row) => revisionItemsReady(itemsFor(row.submissionId))) &&
    (!isAdmin || overrideReason.trim().length >= 20);

  const sendReturns = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/school/return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          returns: chosen.map((row) => ({ submissionId: row.submissionId, items: itemsFor(row.submissionId), remarks })),
          ...(isAdmin && { override: { reason: overrideReason } }),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!Array.isArray(body.results)) {
        toast.error("Couldn't return the programmes", { description: body.error ?? TRY_AGAIN });
        return;
      }
      setResults(body.results);
      if (body.returned) toast.success(`${body.returned} programme${body.returned === 1 ? "" : "s"} returned to the department${body.returned === 1 ? "" : "s"}.`);
      setSelected([]);
      void load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <WorkspaceTabs area="school" />
      <PageHeader
        title={isAdmin ? "Schools" : "My School"}
        description={`${data.school.name}${data.school.dean ? ` · Dean: ${data.school.dean}` : ""}. Every programme with its stage, readiness and days left; review each one as soon as it arrives.`}
      />

      <div className="flex flex-wrap items-end justify-between gap-3">
        {isAdmin && data.schools.length > 0 && (
          <div className="space-y-1">
            <Label htmlFor="school-picker" className="text-xs">
              School
            </Label>
            <Select value={data.school.id} onValueChange={(value) => setSchoolId(value)}>
              <SelectTrigger id="school-picker" className="w-80">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {data.schools.map((school) => (
                  <SelectItem key={school.id} value={school.id}>
                    {school.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {data.deanDeadline && (
          <p className="flex items-center gap-2 text-sm">
            <Timer className="size-4" aria-hidden="true" />
            <span className="font-medium">School Board Harmonisation: {data.deanDeadline.headline}</span>
            <span className="text-muted-foreground">{data.deanDeadline.dueLine}</span>
          </p>
        )}
      </div>

      {data.programmes.length === 0 ? (
        <EmptyState title="No programmes yet" description="This school has no programmes in the current cycle." />
      ) : (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-base">Programmes ({data.programmes.length})</CardTitle>
              <CardDescription>
                {reviewable.length} waiting for your review. Tick programmes to return several at once, each with its revision items.
              </CardDescription>
            </div>
            {data.canReturn && (
              <Button type="button" variant="outline" size="sm" disabled={selected.length === 0} onClick={() => { setResults(null); setReturning(true); }}>
                <Undo2 className="size-4" /> Return {selected.length || ""} selected
              </Button>
            )}
          </CardHeader>
          <CardContent>
            <TableCard>
              <Table>
                <TableHeader>
                  <TableRow>
                    {data.canReturn && <TableHead className="w-8"><span className="sr-only">Select</span></TableHead>}
                    <TableHead>Programme</TableHead>
                    <TableHead>Stage</TableHead>
                    <TableHead>Readiness</TableHead>
                    <TableHead>Days left</TableHead>
                    <TableHead>Revision items</TableHead>
                    <TableHead className="text-right">Open</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.programmes.map((row) => (
                    <TableRow key={row.submissionId}>
                      {data.canReturn && (
                        <TableCell>
                          {row.reviewable && (
                            <Checkbox
                              aria-label={`Select ${row.programme}`}
                              checked={selected.includes(row.submissionId)}
                              onCheckedChange={(state) =>
                                setSelected((current) => (state === true ? [...current, row.submissionId] : current.filter((id) => id !== row.submissionId)))
                              }
                            />
                          )}
                        </TableCell>
                      )}
                      <TableCell>
                        <span className="font-medium">{row.programme}</span>
                        <span className="block text-xs text-muted-foreground">{row.department}</span>
                      </TableCell>
                      <TableCell>
                        <span className="block text-sm">{row.stage}</span>
                        <StatusBadge status={row.status as SubmissionStatus} className="mt-1" />
                        {row.reviewable && !row.openedByDean && <span className="ml-1 text-xs font-medium text-primary">New</span>}
                      </TableCell>
                      <TableCell className="text-sm">
                        <Readiness row={row} />
                      </TableCell>
                      <TableCell className="text-sm">
                        {row.deadline ? (
                          <span className={row.deadline.state === "overdue" ? "font-medium text-destructive" : ""}>{row.deadline.headline}</span>
                        ) : (
                          <span className="text-muted-foreground">{row.phase >= 3 ? "With Academic Planning" : "No date"}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        {row.revisionItems.open > 0 ? (
                          <span>
                            {row.revisionItems.open} open
                            {row.revisionItems.dueAt && <span className="block text-xs text-muted-foreground">{turnaroundLabel(row.revisionItems.dueAt).text}</span>}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">None</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild size="sm" variant={row.reviewable ? "default" : "outline"}>
                          <Link href={`/submissions/${row.submissionId}`}>{row.reviewable ? "Review" : "Open"}</Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">School-wide checks</CardTitle>
          <CardDescription>Across every programme in the school. Suggestions for you to look at; nothing changes by itself.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {grouped.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing found: shared courses agree, no code is used twice, no two descriptions are nearly the same and every semester load is within the policy.</p>
          ) : (
            grouped.map(([kind, items]) => (
              <section key={kind} aria-labelledby={`finding-${kind}`} className="space-y-1">
                <h3 id={`finding-${kind}`} className="text-sm font-semibold">
                  {SCHOOL_FINDING_LABELS[kind]} ({items.length})
                  {kind === "SEMESTER_LOAD" && (
                    <a href={policyLinkFor("V3")?.href ?? "/policy"} target="_blank" rel="noopener noreferrer" className="ml-2 text-xs font-normal text-primary underline-offset-2 hover:underline">
                      Policy: Academic Load
                    </a>
                  )}
                </h3>
                <ul className="space-y-1 text-sm">
                  {items.slice(0, 50).map((finding) => (
                    <li key={finding.key} className="rounded border p-2">
                      {finding.message}{" "}
                      {finding.programmes.map((programme, index) => (
                        <span key={`${finding.key}-${programme.submissionId}-${index}`}>
                          {index > 0 ? " · " : ""}
                          <Link className="text-primary underline-offset-2 hover:underline" href={`/submissions/${programme.submissionId}`}>
                            {programme.name}
                          </Link>
                        </span>
                      ))}
                    </li>
                  ))}
                  {items.length > 50 && <li className="text-xs text-muted-foreground">and {items.length - 50} more</li>}
                </ul>
              </section>
            ))
          )}
        </CardContent>
      </Card>

      <Dialog open={returning} onOpenChange={(open) => !busy && setReturning(open)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Return {chosen.length} programme{chosen.length === 1 ? "" : "s"} to the department{chosen.length === 1 ? "" : "s"}
            </DialogTitle>
            <DialogDescription>
              Each goes back to Departmental Drafting with its revision items. The Head of Department has 3 working days and sees a countdown.
            </DialogDescription>
          </DialogHeader>
          {results ? (
            <ul className="space-y-1 text-sm">
              {results.map((result) => (
                <li key={result.submissionId} className={result.ok ? "" : "text-destructive"}>
                  {result.ok
                    ? `${result.programme}: returned with ${result.items} revision item${result.items === 1 ? "" : "s"}.`
                    : `${data.programmes.find((row) => row.submissionId === result.submissionId)?.programme ?? "A programme"}: ${result.error}`}
                </li>
              ))}
            </ul>
          ) : (
            <div className="space-y-4">
              <p className="text-sm">{chosen.map((row) => row.programme).join(", ")}</p>
              <div className="flex items-center gap-2">
                <Checkbox id="same-items" checked={sameForAll} onCheckedChange={(state) => setSameForAll(state === true)} />
                <Label htmlFor="same-items" className="font-normal">
                  The same revision items for every programme
                </Label>
              </div>
              {sameForAll ? (
                <RevisionItemsEditor idPrefix="bulk" items={sharedItems} onChange={setSharedItems} disabled={busy} />
              ) : (
                chosen.map((row) => (
                  <div key={row.submissionId} className="space-y-1 rounded-md border p-2">
                    <p className="text-sm font-medium">{row.programme}</p>
                    <RevisionItemsEditor
                      idPrefix={`bulk-${row.submissionId}`}
                      items={itemsFor(row.submissionId)}
                      onChange={(items) => setPerProgramme((current) => ({ ...current, [row.submissionId]: items }))}
                      disabled={busy}
                    />
                  </div>
                ))
              )}
              <div className="space-y-1">
                <Label htmlFor="bulk-remarks">Remarks (optional)</Label>
                <Textarea id="bulk-remarks" rows={3} maxLength={2000} value={remarks} onChange={(event) => setRemarks(event.target.value)} />
              </div>
              {isAdmin && (
                <div className="space-y-1">
                  <Label htmlFor="bulk-override">Override reason (you don&apos;t own School Board Harmonisation) *</Label>
                  <Textarea id="bulk-override" rows={2} maxLength={500} value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} />
                  <p className="text-xs text-muted-foreground">At least 20 characters. It is flagged on each programme and in the Activity Log.</p>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setReturning(false)}>
              {results ? "Close" : "Cancel"}
            </Button>
            {!results && (
              <Button type="button" disabled={busy || !ready} onClick={() => void sendReturns()}>
                {busy && <Loader2 className="animate-spin" />} Return {chosen.length} programme{chosen.length === 1 ? "" : "s"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
