"use client";

/**
 * Task L2: Academic Planning's control tower. All 10 phases with dates and
 * days left; every Head of Department's desk with its status; each DAP
 * officer's vetting queue (R4); a school-by-section grid; who has never
 * signed in; drafts untouched for 7 days; missed checkpoints; GRACE pass rate by school; the Ask DAP queue and
 * reply times; the reminder agent's messages; and the weekly summary for the
 * Deputy Director, who handles the AVP's tasks (who gets it, what it says, when it last went).
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Send } from "lucide-react";
import { useUser } from "@/contexts/user-context";
import { PageHeader } from "@/components/shared/page-header";
import { TableCard } from "@/components/shared/table-toolbar";
import { ErrorState, TableSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ControlTower } from "@/lib/oversight/control-tower";
import { formatDate, formatDateTime } from "@/lib/dates/format";
import { TRY_AGAIN } from "@/lib/messages";

type Data = {
  tower: ControlTower;
  summary: {
    recipients: string[];
    last: { weekOf: string; sentAt: string; sent: number; recipients: number } | null;
    preview: Array<[string, string]>;
  };
};

const STATUS_TONE: Record<string, string> = {
  OVERDUE: "text-destructive font-medium",
  AT_RISK: "text-red-700 dark:text-red-300 font-medium",
  KEEP_AN_EYE: "text-amber-700 dark:text-amber-300",
  ON_TRACK: "text-emerald-700 dark:text-emerald-300",
};
const ROLE_WORDS: Record<string, string> = {
  HOD: "Head of Department",
  DEAN: "Dean",
  PROGRAMME_COORDINATOR: "Programme coordinator",
  LECTURER: "Lecturer",
  COMMITTEE_MEMBER: "Committee member",
};

function cellTone(cell: { complete: number; total: number }) {
  if (cell.total === 0) return "";
  const share = cell.complete / cell.total;
  if (share >= 1) return "bg-emerald-50 dark:bg-emerald-500/10";
  if (share >= 0.5) return "bg-amber-50 dark:bg-amber-500/10";
  return "bg-red-50 dark:bg-red-500/10";
}

export default function ControlTowerPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useUser();
  const allowed = currentUser?.role === "ADMIN" || currentUser?.role === "SUPER_ADMIN";
  // Site restructure, Stage 2 (December 2, 2026): the Monday summary is the Super Administrator's.
  const isSuperAdmin = currentUser?.role === "SUPER_ADMIN";
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [recipients, setRecipients] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!userLoading && currentUser && !allowed) router.push("/dashboard");
  }, [userLoading, currentUser, allowed, router]);

  const load = useCallback(async () => {
    const res = await fetch("/api/control-tower").catch(() => null);
    if (!res?.ok) {
      setFailed(true);
      return;
    }
    const body = (await res.json()) as Data;
    setFailed(false);
    setData(body);
    setRecipients(body.summary.recipients.join(", "));
  }, []);
  useEffect(() => {
    if (!allowed) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [allowed, load]);

  const call = async (key: string, method: string, body: object | null, failure: string) => {
    setBusy(key);
    try {
      const res = await fetch("/api/control-tower/summary", {
        method,
        headers: { "Content-Type": "application/json" },
        ...(body && { body: JSON.stringify(body) }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(failure, { description: result.error ?? TRY_AGAIN });
        return null;
      }
      return result;
    } finally {
      setBusy(null);
    }
  };

  if (!allowed) return null;
  if (failed) return <ErrorState title="Couldn't load the control tower." onRetry={() => void load()} />;
  if (!data) return <TableSkeleton columns={6} rows={8} />;
  const { tower, summary } = data;
  const notOnTrack = tower.desks.rows.filter((row) => row.status !== "ON_TRACK");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Control Tower"
        description={`The whole cycle at a glance${tower.cycle ? `: ${tower.cycle.name}` : ""}. As of ${formatDateTime(tower.generatedAt)}.`}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">The 10 phases</CardTitle>
        </CardHeader>
        <CardContent>
          {tower.phases.length === 0 ? (
            <p className="text-sm text-muted-foreground">No calendar is loaded for this cycle.</p>
          ) : (
            <TableCard>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Phase</TableHead>
                    <TableHead>Desk</TableHead>
                    <TableHead>Opens</TableHead>
                    <TableHead>Due</TableHead>
                    <TableHead className="text-right">Days left</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tower.phases.map((phase) => (
                    <TableRow key={phase.phase}>
                      <TableCell>
                        {phase.phase}. {phase.name}
                      </TableCell>
                      <TableCell className="text-sm">{phase.desk}</TableCell>
                      <TableCell className="text-sm">{phase.opens ?? "–"}</TableCell>
                      <TableCell className="text-sm">{phase.due ?? "–"}</TableCell>
                      <TableCell className={`text-right text-sm ${phase.daysLeft !== null && phase.daysLeft < 0 ? "text-muted-foreground" : ""}`}>
                        {phase.daysLeft === null ? "–" : phase.daysLeft < 0 ? "Closed" : phase.daysLeft}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Heads of Department&apos;s desks</CardTitle>
          <CardDescription>
            {tower.desks.counts.OVERDUE} overdue · {tower.desks.counts.AT_RISK} at risk · {tower.desks.counts.KEEP_AN_EYE} to keep an eye on ·{" "}
            {tower.desks.counts.ON_TRACK} on track
          </CardDescription>
        </CardHeader>
        <CardContent>
          {notOnTrack.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every desk is on track.</p>
          ) : (
            <TableCard>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Programme</TableHead>
                    <TableHead>School</TableHead>
                    <TableHead>Status and why</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {notOnTrack.map((row) => (
                    <TableRow key={row.submissionId}>
                      <TableCell>
                        <Link className="font-medium text-primary underline-offset-2 hover:underline" href={`/submissions/${row.submissionId}`}>
                          {row.programme}
                        </Link>
                        <span className="block text-xs text-muted-foreground">{row.department}</span>
                      </TableCell>
                      <TableCell className="text-sm">{row.school}</TableCell>
                      <TableCell className={`text-sm ${STATUS_TONE[row.status] ?? ""}`}>{row.reason}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">DAP officers&apos; vetting queues</CardTitle>
          <CardDescription>Programmes waiting for each officer&apos;s decision, against the end of Academic Planning Vetting.</CardDescription>
        </CardHeader>
        <CardContent>
          {tower.officers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No programme has reached vetting yet.</p>
          ) : (
            <TableCard>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Officer</TableHead>
                    <TableHead className="text-right">Waiting</TableHead>
                    <TableHead className="text-right">Decided</TableHead>
                    <TableHead>Status and why</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tower.officers.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-medium">{row.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.waiting}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.decided} of {row.given}
                      </TableCell>
                      <TableCell className={`text-sm ${STATUS_TONE[row.status] ?? ""}`}>{row.reason}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Schools by section</CardTitle>
          <CardDescription>How many programmes have each section complete. A programme past Departmental Drafting counts as complete.</CardDescription>
        </CardHeader>
        <CardContent>
          <TableCard>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>School</TableHead>
                  {tower.grid.sections.map((section) => (
                    <TableHead key={section.key} className="text-center text-xs">
                      {section.title}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {tower.grid.schools.map((school) => (
                  <TableRow key={school.id}>
                    <TableCell className="text-sm">
                      <Link className="text-primary underline-offset-2 hover:underline" href={`/school?schoolId=${school.id}`}>
                        {school.code}
                      </Link>
                      <span className="block text-xs text-muted-foreground">{school.programmes} programmes</span>
                    </TableCell>
                    {tower.grid.sections.map((section) => {
                      const cell = school.cells[section.key];
                      return (
                        <TableCell key={section.key} className={`text-center text-sm ${cellTone(cell)}`}>
                          {cell.complete}/{cell.total}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Missed checkpoints ({tower.missedCheckpoints.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {tower.missedCheckpoints.length === 0 ? (
              <p className="text-sm text-muted-foreground">No checkpoint missed.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {tower.missedCheckpoints.map((row) => (
                  <li key={row.submissionId}>
                    <Link className="text-primary underline-offset-2 hover:underline" href={`/submissions/${row.submissionId}`}>
                      {row.programme}
                    </Link>{" "}
                    <span className="text-muted-foreground">{row.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Untouched for 7 days or more ({tower.untouched.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {tower.untouched.length === 0 ? (
              <p className="text-sm text-muted-foreground">Every draft has been worked on this week.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {tower.untouched.map((item) => (
                  <li key={item.submissionId}>
                    <Link className="text-primary underline-offset-2 hover:underline" href={`/submissions/${item.submissionId}`}>
                      {item.programme}
                    </Link>{" "}
                    <span className="text-muted-foreground">
                      ({item.school}) {item.lastWorked ? `last worked on ${formatDate(item.lastWorked)}` : "never worked on"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Never signed in ({tower.neverSignedIn.length})</CardTitle>
            <CardDescription>
              <Link className="text-primary underline-offset-2 hover:underline" href="/users">
                Users and invitations
              </Link>
            </CardDescription>
          </CardHeader>
          <CardContent>
            {tower.neverSignedIn.length === 0 ? (
              <p className="text-sm text-muted-foreground">Everyone has signed in.</p>
            ) : (
              <ul className="max-h-72 space-y-1 overflow-y-auto text-sm">
                {tower.neverSignedIn.map((person) => (
                  <li key={person.id}>
                    {person.name} <span className="text-muted-foreground">· {ROLE_WORDS[person.role] ?? person.role}{person.unit ? `, ${person.unit}` : ""} · {person.invitedAt ? `invited ${formatDate(person.invitedAt)}` : "not invited yet"}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">GRACE pass rate by school</CardTitle>
            <CardDescription>Course descriptions with a GRACE result.</CardDescription>
          </CardHeader>
          <CardContent>
            {tower.grace.length === 0 ? (
              <p className="text-sm text-muted-foreground">No descriptions have a GRACE result yet.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {tower.grace.map((row) => (
                  <li key={row.school} className="flex justify-between gap-2">
                    <span>{row.school}</span>
                    <span className="font-medium">
                      {row.rate}% <span className="font-normal text-muted-foreground">of {row.checked}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Ask DAP</CardTitle>
            <CardDescription>
              <Link className="text-primary underline-offset-2 hover:underline" href="/dap-questions">
                Open the questions
              </Link>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>{tower.askDap.open} open, {tower.askDap.overdue} past one working day.</p>
            <p className="text-muted-foreground">
              {tower.askDap.answeredLast30} answered in the last 30 days
              {tower.askDap.medianReplyHours !== null ? `; typical reply ${tower.askDap.medianReplyHours} hours` : ""}.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Reminder agent</CardTitle>
            <CardDescription>
              <Link className="text-primary underline-offset-2 hover:underline" href="/agent">
                Open the messages
              </Link>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>
              Last {tower.agent.lastDays} days:{" "}
              {Object.entries(tower.agent.byStatus).length
                ? Object.entries(tower.agent.byStatus)
                    .map(([status, count]) => `${count} ${status.toLowerCase()}`)
                    .join(", ")
                : "no messages"}
              .
            </p>
            <p className="text-muted-foreground">{tower.agent.lastSentAt ? `Last sent ${formatDateTime(tower.agent.lastSentAt)}.` : "None sent yet."}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Weekly summary for the Deputy Director</CardTitle>
          <CardDescription>
            Sent every Monday at 8:00 am to the people below.{" "}
            {summary.last ? `Last sent ${formatDateTime(summary.last.sentAt)} to ${summary.last.sent} of ${summary.last.recipients}.` : "Not sent yet."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="summary-recipients">Who gets it (babcock.edu.ng addresses, separated by commas)</Label>
            <div className="flex flex-wrap gap-2">
              <Input id="summary-recipients" className="min-w-72 flex-1" value={recipients} disabled={!isSuperAdmin} onChange={(event) => setRecipients(event.target.value)} />
              <Button
                type="button"
                variant="outline"
                disabled={!isSuperAdmin || busy !== null}
                onClick={async () => {
                  const result = await call("save", "PUT", { recipients: recipients.split(",").map((item) => item.trim()).filter(Boolean) }, "Couldn't save the recipients");
                  if (result) {
                    toast.success(result.recipients.length ? `The summary goes to ${result.recipients.length} ${result.recipients.length === 1 ? "person" : "people"}.` : "Nobody gets the summary now.");
                    void load();
                  }
                }}
              >
                {busy === "save" && <Loader2 className="animate-spin" />} Save
              </Button>
              <Button
                type="button"
                disabled={!isSuperAdmin || busy !== null || summary.recipients.length === 0}
                onClick={async () => {
                  const result = await call("send", "POST", null, "Couldn't send the summary");
                  if (result) {
                    toast.success(`Sent to ${result.sent} of ${result.recipients}.`);
                    void load();
                  }
                }}
              >
                {busy === "send" ? <Loader2 className="animate-spin" /> : <Send />} Send this week&apos;s now
              </Button>
            </div>
            {summary.recipients.length === 0 && <p className="text-xs text-muted-foreground">Nobody is set, so nothing is sent.</p>}
          </div>
          <div>
            <p className="mb-1 text-sm font-medium">What it says this week</p>
            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[14rem_1fr]">
              {summary.preview.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
