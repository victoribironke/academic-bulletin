"use client";

/**
 * Task N1: Academic Planning's vetting queues. Each programme waiting for
 * vetting (Phase 3) or in Departmental Revision (Phase 4), with its
 * officer, when it arrived, days left, the checklist's progress and the
 * revision items. An officer sees their own queue; DAP hands programmes to
 * officers here. Below it, the drafting watch: the programmes still with
 * their department or Dean, followed without disturbing them.
 */
import { ColumnToggleMenu, HiddenColumnsStyle, type ToggleColumn, useColumnPreferences } from "@/components/shared/column-toggle";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useUser } from "@/contexts/user-context";
import { PageHeader } from "@/components/shared/page-header";
import { WorkspaceTabs } from "@/components/navigation/section-tabs";
import { TableCard } from "@/components/shared/table-toolbar";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { QueueRow } from "@/lib/vetting/queue";
import { formatDate } from "@/lib/dates/format";
import { TRY_AGAIN } from "@/lib/messages";
import { DraftingWatch } from "@/components/vetting/drafting-watch";

type Officer = { id: string; name: string; school: string | null; role: string };
type Data = { rows: QueueRow[]; officers: Officer[]; me: string };
const NOBODY = "nobody";

// DAP, December 2, 2026: the vetting list's columns a person may hide.
const VETTING_COLUMNS: ToggleColumn[] = [
  { key: "programme", label: "Programme", required: true },
  { key: "where", label: "Where it is" },
  { key: "officer", label: "Officer" },
  { key: "checklist", label: "Checklist" },
  { key: "revision", label: "Revision items" },
  { key: "days", label: "Days left" },
  { key: "open", label: "", required: true },
];

export default function VettingQueuePage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useUser();
  const allowed = currentUser?.role === "ADMIN" || currentUser?.role === "SUPER_ADMIN";
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const columnPreferences = useColumnPreferences("vetting", VETTING_COLUMNS);

  useEffect(() => {
    if (!userLoading && currentUser && !allowed) router.push("/dashboard");
  }, [userLoading, currentUser, allowed, router]);

  const load = useCallback(async () => {
    const res = await fetch(`/api/vetting?scope=${scope}`).catch(() => null);
    if (!res?.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setData(await res.json());
  }, [scope]);
  useEffect(() => {
    if (!allowed) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [allowed, load]);

  const assign = async (row: QueueRow, officerId: string | null) => {
    setBusy(row.submissionId);
    try {
      const res = await fetch(`/api/vetting/${row.submissionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ officerId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't hand it over", { description: body.error ?? TRY_AGAIN });
        return;
      }
      toast.success(officerId ? `${row.programme} is in their queue now.` : `${row.programme} is in nobody's queue now.`);
      void load();
    } finally {
      setBusy(null);
    }
  };

  if (!allowed) return null;
  if (failed) return <ErrorState title="Couldn't load the vetting queue." onRetry={() => void load()} />;

  return (
    <div className="space-y-4">
      <WorkspaceTabs area="desk" />
      <PageHeader
        title="Vetting Queue"
        description="Programmes waiting for Academic Planning's vetting, and those in Departmental Revision. Open one to fill in its checklist and decide: Approve to Consolidation, or Request revision. The drafting watch below follows programmes still being drafted."
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={scope} onValueChange={(value) => setScope(value as "mine" | "all")}>
          <TabsList>
            <TabsTrigger value="mine">My queue</TabsTrigger>
            <TabsTrigger value="all">Every programme</TabsTrigger>
          </TabsList>
        </Tabs>
        <ColumnToggleMenu preferences={columnPreferences} />
      </div>
      {!data ? (
        <TableSkeleton columns={6} rows={6} />
      ) : data.rows.length === 0 ? (
        <EmptyState
          title={scope === "mine" ? "Nothing in your queue" : "Nothing in vetting yet"}
          description={scope === "mine" ? "Programmes given to you appear here when they reach Academic Planning." : "Programmes appear here when a Dean approves them to Academic Planning."}
        />
      ) : (
        <TableCard>
          <HiddenColumnsStyle tableKey="vetting" preferences={columnPreferences} />
          <Table data-columns="vetting">
            <TableHeader>
              <TableRow>
                <TableHead>Programme</TableHead>
                <TableHead>Where it is</TableHead>
                <TableHead>Officer</TableHead>
                <TableHead>Checklist</TableHead>
                <TableHead>Revision items</TableHead>
                <TableHead>Days left</TableHead>
                <TableHead className="text-right">Open</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((row) => (
                <TableRow key={row.submissionId}>
                  <TableCell>
                    <span className="font-medium">{row.programme}</span>
                    <span className="block text-xs text-muted-foreground">
                      {row.department} · {row.school}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm">
                    {row.stage}
                    {row.arrivedAt && <span className="block text-xs text-muted-foreground">Arrived {formatDate(row.arrivedAt)}</span>}
                  </TableCell>
                  <TableCell>
                    <Select value={row.officer?.id ?? NOBODY} onValueChange={(value) => void assign(row, value === NOBODY ? null : value)} disabled={busy === row.submissionId}>
                      <SelectTrigger className="h-8 w-52" aria-label={`Vetting officer for ${row.programme}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NOBODY}>Nobody yet</SelectItem>
                        {data.officers.map((officer) => (
                          <SelectItem key={officer.id} value={officer.id}>
                            {officer.name}
                            {officer.id === data.me ? " (you)" : officer.school ? ` (${officer.school.replace(/^School of /, "")})` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-sm">
                    {row.checklist.done} of {row.checklist.total}
                  </TableCell>
                  <TableCell className="text-sm">
                    {row.items.open + row.items.fixed + row.items.verified === 0
                      ? "None"
                      : `${row.items.open} open, ${row.items.fixed} fixed, ${row.items.verified} verified`}
                  </TableCell>
                  <TableCell className="text-sm">
                    {row.due ? (
                      <span className={row.due.daysLeft < 0 ? "font-medium text-destructive" : ""} title={`Due ${row.due.date}`}>
                        {row.due.daysLeft < 0 ? `${-row.due.daysLeft} days overdue` : `${row.due.daysLeft} days`}
                      </span>
                    ) : (
                      "–"
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button asChild size="sm">
                      <Link href={`/submissions/${row.submissionId}`}>{row.phase === 4 && row.status === "CORRECTIONS_REQUIRED" ? "Open" : "Vet"}</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      <DraftingWatch scope={scope} />
    </div>
  );
}
