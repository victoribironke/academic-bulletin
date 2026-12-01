"use client";

/**
 * The drafting watch on the Vetting Queue page: the programmes an officer
 * looks after while the department drafts them (and while the Dean has
 * them), with progress, desk status, last work and DAP's observations.
 * Reading it changes nothing for the department.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { TableCard } from "@/components/shared/table-toolbar";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/shared/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { WatchRow } from "@/lib/vetting/observations";

const TONE: Record<string, string> = {
  OVERDUE: "text-red-800 dark:text-red-300",
  AT_RISK: "text-red-700 dark:text-red-400",
  KEEP_AN_EYE: "text-amber-700 dark:text-amber-400",
  ON_TRACK: "text-blue-700 dark:text-blue-400",
};

const daysAgo = (iso: string | null) => {
  if (!iso) return "No work yet";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;
};

export function DraftingWatch({ scope }: { scope: "mine" | "all" }) {
  const [rows, setRows] = useState<WatchRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/vetting/watch?scope=${scope}`).catch(() => null);
    if (!res?.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setRows(((await res.json()) as { rows: WatchRow[] }).rows);
  }, [scope]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <section aria-labelledby="drafting-watch" className="space-y-2">
      <div>
        <h2 id="drafting-watch" className="text-base font-semibold">
          Drafting watch
        </h2>
        <p className="text-sm text-muted-foreground">
          {scope === "mine" ? "Your programmes" : "Every programme"} while the department drafts and the Dean reviews. Open one to read it and note
          observations; the department isn&apos;t told and its work isn&apos;t touched.
        </p>
      </div>
      {failed ? (
        <ErrorState title="Couldn't load the drafting watch" onRetry={() => void load()} />
      ) : !rows ? (
        <TableSkeleton rows={4} />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing to watch" description="No programme of yours is with its department or Dean." />
      ) : (
        <TableCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Programme</TableHead>
                <TableHead>Where it is</TableHead>
                <TableHead className="text-right">Done</TableHead>
                <TableHead>Status and why</TableHead>
                <TableHead>Last work</TableHead>
                <TableHead className="text-right">Observations</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.submissionId}>
                  <TableCell>
                    <Link className="font-medium text-primary underline-offset-2 hover:underline" href={`/submissions/${row.submissionId}`}>
                      {row.programme}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {row.department}
                      {scope === "all" && row.officer ? ` · ${row.officer}` : ""}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm">{row.stage}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.percentage}%
                    <span className="block text-xs text-muted-foreground">
                      {row.sections.done} of {row.sections.total} sections
                    </span>
                  </TableCell>
                  <TableCell className={`text-sm ${row.status ? (TONE[row.status.status] ?? "") : "text-muted-foreground"}`}>
                    {row.status?.reason ?? "With the Dean"}
                  </TableCell>
                  <TableCell className="text-sm">{daysAgo(row.lastWorked)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.observations.open}
                    {row.observations.total > row.observations.open && (
                      <span className="block text-xs text-muted-foreground">{row.observations.total - row.observations.open} settled</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
    </section>
  );
}
