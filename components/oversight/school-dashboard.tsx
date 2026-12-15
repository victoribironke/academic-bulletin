"use client";

/**
 * The Dean's Home (site restructure, Stage 2, December 2, 2026): every
 * department and programme in the school, with its Head, last sign-in, last
 * work, progress, status and 70/30 share, from the first day of drafting.
 */
import { ColumnToggleMenu, HiddenColumnsStyle, type ToggleColumn, useColumnPreferences } from "@/components/shared/column-toggle";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/dates/format";
import type { SchoolDashboard } from "@/lib/oversight/school-dashboard";
import { NATIONAL_SHARE_MIN, percent } from "@/lib/checks/national-share";
import { cn } from "@/lib/utils";

const STATUS_STYLES: Record<string, string> = {
  ON_TRACK: "text-green-700 dark:text-green-400",
  KEEP_AN_EYE: "text-amber-700 dark:text-amber-400",
  AT_RISK: "text-orange-700 dark:text-orange-400",
  OVERDUE: "text-red-700 dark:text-red-400",
};

// DAP, December 2, 2026: the school dashboard's columns a Dean may hide.
const SCHOOL_DASHBOARD_COLUMNS: ToggleColumn[] = [
  { key: "programme", label: "Programme", required: true },
  { key: "head", label: "Head" },
  { key: "signedIn", label: "Last signed in" },
  { key: "workedOn", label: "Last worked on" },
  { key: "done", label: "Done" },
  { key: "status", label: "Status" },
  { key: "share", label: "70/30" },
];

export function SchoolDashboardPanel() {
  const [data, setData] = useState<SchoolDashboard | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const columnPreferences = useColumnPreferences("school-dashboard", SCHOOL_DASHBOARD_COLUMNS);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/school/dashboard")
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? "The school dashboard couldn't be loaded.");
        return body as SchoolDashboard;
      })
      .then((body) => {
        if (!cancelled) setData(body);
      })
      .catch((error: Error) => {
        if (!cancelled) setFailed(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) return <p className="text-sm text-muted-foreground">{failed}</p>;
  if (!data) return <Skeleton className="h-48 w-full" />;
  const departments = new Set(data.rows.map((row) => row.department)).size;

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <CardHeader className="border-b px-5 py-4">
        <CardTitle className="text-base">{data.school.name}</CardTitle>
        <CardDescription>
          {data.rows.length} programme{data.rows.length === 1 ? "" : "s"} in {departments} department{departments === 1 ? "" : "s"}. Open one to read it; the
          70/30 column is the NUC share in credit units (at least 70%); the rest are Babcock&apos;s BU- courses.
        </CardDescription>
        <div className="pt-2">
          <ColumnToggleMenu preferences={columnPreferences} />
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <HiddenColumnsStyle tableKey="school-dashboard" preferences={columnPreferences} />
        <Table data-columns="school-dashboard">
          <TableHeader>
            <TableRow>
              <TableHead>Programme</TableHead>
              <TableHead>Head</TableHead>
              <TableHead>Last signed in</TableHead>
              <TableHead>Last worked on</TableHead>
              <TableHead className="text-right">Done</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">70/30</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((row) => (
              <TableRow key={row.submissionId}>
                <TableCell className="min-w-56">
                  <Link href={`/submissions/${row.submissionId}`} className="font-medium hover:text-primary hover:underline">
                    {row.programme}
                  </Link>
                  <span className="block text-xs text-muted-foreground">{row.department}</span>
                </TableCell>
                <TableCell className="text-sm">{row.head ?? <span className="text-muted-foreground">No Head yet</span>}</TableCell>
                <TableCell className="text-sm">{row.lastSignIn ? formatDate(row.lastSignIn) : <span className="text-amber-700 dark:text-amber-400">Never</span>}</TableCell>
                <TableCell className="text-sm">{row.lastWorked ? formatDate(row.lastWorked) : "Not started"}</TableCell>
                <TableCell className="text-right tabular-nums">{row.progress}%</TableCell>
                <TableCell className="min-w-40 text-sm">
                  {row.statusLabel ? (
                    <span className={cn("font-medium", STATUS_STYLES[row.status ?? ""])} title={row.reason ?? undefined}>
                      {row.statusLabel}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Phase {row.phase}</span>
                  )}
                  {(row.missingCore > 0 || row.siwesToFix) && (
                    <span className="block text-xs text-muted-foreground">
                      {[row.missingCore > 0 && `${row.missingCore} national course${row.missingCore === 1 ? "" : "s"} missing`, row.siwesToFix && "SIWES semester to fix"]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {row.share === null ? (
                    <span className="text-muted-foreground">–</span>
                  ) : (
                    <span className={row.share >= NATIONAL_SHARE_MIN ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400"}>
                      {percent(row.share)}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
