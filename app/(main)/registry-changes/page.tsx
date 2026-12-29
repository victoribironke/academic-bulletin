"use client";

/**
 * Task B12: changes to the Course Catalogue after DAP signs it off. A Head of
 * Department asks for changes to their own department's courses; Academic
 * Planning to any course, or for a new one. Someone else in Academic
 * Planning approves or declines; an approved change reaches every programme
 * that uses the course and is kept as a version for the cycle.
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Lock, LockOpen, Plus } from "lucide-react";
import { useUser } from "@/contexts/user-context";
import { PageHeader } from "@/components/shared/page-header";
import { WorkspaceTabs } from "@/components/navigation/section-tabs";
import { ErrorState, TableSkeleton } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/dates/format";
import { TRY_AGAIN } from "@/lib/messages";
import { courseTypeLabel } from "@/lib/plain-words";

type Course = {
  id: string;
  code: string;
  title: string;
  units: number;
  level: number;
  semester: number | null;
  type: string;
  description: string | null;
  discoverable?: boolean;
  ownerDeptId?: string | null;
};
type ChangeRequest = {
  id: string;
  kind: "EDIT" | "ADD";
  changes: Record<string, unknown>;
  reason: string;
  status: "OPEN" | "APPROVED" | "DECLINED";
  response: string | null;
  headsTold: number | null;
  requestedAt: string;
  decidedAt: string | null;
  masterCourse: Course | null;
  requestedBy: { id: string; firstName: string; lastName: string; role: string; department: { name: string } | null };
  decidedBy: { firstName: string; lastName: string } | null;
};
type Data = {
  signedOff: { at: string; by: string | null; cycle: string } | null;
  requests: ChangeRequest[];
  canDecide: boolean;
  canSignOff: boolean;
};

const WORDS: Record<string, string> = {
  code: "Code",
  title: "Title",
  units: "Units",
  level: "Level",
  semester: "Semester",
  type: "Type",
  description: "Summary",
  discoverable: "Available to add",
  ownerDeptId: "Owning department",
};
const TYPES = ["CORE", "ELECTIVE", "REQUIRED", "GENERAL", "GST_NUC", "GST_BU"];
const shown = (key: string, value: unknown) =>
  value === null || value === undefined || value === ""
    ? "none"
    : key === "type"
      ? courseTypeLabel(String(value))
    : key === "semester"
      ? value === 1
        ? "First"
        : value === 2
          ? "Second"
          : "No semester"
      : key === "discoverable"
        ? value
          ? "Yes"
          : "No"
        : String(value);

type Draft = { code: string; title: string; units: string; level: string; semester: string; type: string; description: string };
const draftOf = (course: Course | null): Draft => ({
  code: course?.code ?? "",
  title: course?.title ?? "",
  units: course ? String(course.units) : "",
  level: course ? String(course.level) : "100",
  semester: course ? (course.semester === null ? "none" : String(course.semester)) : "1",
  type: course?.type ?? "CORE",
  description: course?.description ?? "",
});

export default function RegistryChangesPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useUser();
  const allowed = ["HOD", "ADMIN", "SUPER_ADMIN"].includes(currentUser?.role ?? "");
  const isDap = currentUser?.role === "ADMIN" || currentUser?.role === "SUPER_ADMIN";
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // Asking for a change
  const [asking, setAsking] = useState<"EDIT" | "ADD" | null>(null);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Course[]>([]);
  const [course, setCourse] = useState<Course | null>(null);
  const [draft, setDraft] = useState<Draft>(draftOf(null));
  const [reason, setReason] = useState("");
  // Deciding
  const [declining, setDeclining] = useState<ChangeRequest | null>(null);
  const [response, setResponse] = useState("");
  // Reopening (Super Administrator)
  const [reopening, setReopening] = useState(false);
  const [reopenReason, setReopenReason] = useState("");

  useEffect(() => {
    if (!userLoading && currentUser && !allowed) router.push("/dashboard");
  }, [userLoading, currentUser, allowed, router]);

  const load = useCallback(async () => {
    const res = await fetch("/api/registry-changes").catch(() => null);
    if (!res?.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setData(await res.json());
  }, []);
  useEffect(() => {
    if (!allowed) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [allowed, load]);

  useEffect(() => {
    if (asking !== "EDIT" || query.trim().length < 2) return;
    const timer = window.setTimeout(async () => {
      const res = await fetch(`/api/master-courses?q=${encodeURIComponent(query.trim())}&page=1&pageSize=8`).catch(() => null);
      if (res?.ok) setMatches(((await res.json()).items ?? []) as Course[]);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [asking, query]);

  const send = async (url: string, method: string, body: object, failure: string) => {
    setBusy(true);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(failure, { description: result.error ?? TRY_AGAIN });
        return null;
      }
      return result;
    } finally {
      setBusy(false);
    }
  };

  const proposed = () => {
    const base = draftOf(course);
    const changes: Record<string, unknown> = {};
    const differs = (key: keyof Draft) => asking === "ADD" || draft[key] !== base[key];
    if (asking === "ADD") changes.code = draft.code;
    if (differs("title")) changes.title = draft.title;
    if (differs("units")) changes.units = Number(draft.units);
    if (differs("level")) changes.level = Number(draft.level);
    if (differs("semester")) changes.semester = draft.semester === "none" ? null : Number(draft.semester);
    if (differs("type")) changes.type = draft.type;
    if (differs("description")) changes.description = draft.description;
    return changes;
  };

  const ask = async () => {
    const result = await send(
      "/api/registry-changes",
      "POST",
      { masterCourseId: asking === "EDIT" ? course?.id : undefined, changes: proposed(), reason },
      "Couldn't send the request",
    );
    if (!result) return;
    toast.success("Sent to Academic Planning to approve.");
    setAsking(null);
    setCourse(null);
    setReason("");
    void load();
  };

  const decide = async (request: ChangeRequest, decision: "APPROVE" | "DECLINE", note = "") => {
    const result = await send(`/api/registry-changes/${request.id}`, "PATCH", { decision, response: note }, decision === "APPROVE" ? "Couldn't approve it" : "Couldn't decline it");
    if (!result) return;
    toast.success(
      decision === "APPROVE"
        ? `Approved and applied${result.programmes?.length ? `; ${result.programmes.length} open draft${result.programmes.length === 1 ? "" : "s"} updated` : ""}. The Heads concerned are told tomorrow morning.`
        : "Declined; the person who asked can see why.",
    );
    setDeclining(null);
    setResponse("");
    void load();
  };

  if (!allowed) return null;
  if (failed) return <ErrorState title="Couldn't load the Catalogue changes." onRetry={() => void load()} />;
  if (!data) return <TableSkeleton columns={4} rows={6} />;

  const open = data.requests.filter((request) => request.status === "OPEN");
  const decided = data.requests.filter((request) => request.status !== "OPEN");
  const canAsk = asking === "ADD" ? Boolean(draft.code.trim() && draft.title.trim() && draft.units) : Boolean(course) && Object.keys(proposed()).length > 0;

  const requestCard = (request: ChangeRequest) => {
    const own = request.requestedBy.id === currentUser?.id;
    return (
      <li key={request.id} className="space-y-2 rounded-md border p-3 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-medium">
              {request.kind === "ADD" ? `New course: ${String(request.changes.code)} ${String(request.changes.title)}` : `${request.masterCourse?.code ?? "A course"} ${request.masterCourse?.title ?? ""}`}
            </p>
            <p className="text-xs text-muted-foreground">
              Asked by {request.requestedBy.firstName} {request.requestedBy.lastName}
              {request.requestedBy.department ? ` (${request.requestedBy.department.name})` : ""} on {formatDate(request.requestedAt)}
            </p>
          </div>
          <Badge variant={request.status === "APPROVED" ? "default" : request.status === "DECLINED" ? "destructive" : "secondary"}>
            {request.status === "OPEN" ? "Waiting for Academic Planning" : request.status === "APPROVED" ? "Approved" : "Declined"}
          </Badge>
        </div>
        <ul className="space-y-0.5">
          {Object.entries(request.changes).map(([key, value]) => (
            <li key={key}>
              <span className="text-muted-foreground">{WORDS[key] ?? key}:</span>{" "}
              {request.kind === "EDIT" && request.status === "OPEN" && request.masterCourse ? (
                <>
                  <span className="line-through">{shown(key, (request.masterCourse as Record<string, unknown>)[key])}</span> → <span className="font-medium">{shown(key, value)}</span>
                </>
              ) : (
                <span className="font-medium">{shown(key, value)}</span>
              )}
            </li>
          ))}
        </ul>
        <p>
          <span className="text-muted-foreground">Why:</span> {request.reason}
        </p>
        {request.response && (
          <p>
            <span className="text-muted-foreground">Academic Planning:</span> {request.response}
          </p>
        )}
        {request.status === "APPROVED" && request.headsTold !== null && (
          <p className="text-xs text-muted-foreground">{request.headsTold} Head{request.headsTold === 1 ? "" : "s"} of Department told by email.</p>
        )}
        {data.canDecide && request.status === "OPEN" && (
          <div className="flex flex-wrap gap-2">
            {own && currentUser?.role !== "SUPER_ADMIN" ? (
              <p className="text-xs text-muted-foreground">You asked for this, so someone else in Academic Planning approves it.</p>
            ) : (
              <>
                <Button type="button" size="sm" disabled={busy} onClick={() => void decide(request, "APPROVE")}>
                  Approve and apply
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDeclining(request)}>
                  Decline
                </Button>
              </>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <WorkspaceTabs area="courses" />
      <PageHeader
        title="Catalogue Changes"
        description="After the Course Catalogue is signed off, its courses change through requests Academic Planning approves. An approved change reaches every programme that uses the course."
      />

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              {data.signedOff ? <Lock className="size-4" aria-hidden="true" /> : <LockOpen className="size-4" aria-hidden="true" />}
              {data.signedOff ? "The Course Catalogue is signed off" : "The Course Catalogue isn't signed off yet"}
            </CardTitle>
            <CardDescription>
              {data.signedOff
                ? `Signed off on ${formatDate(data.signedOff.at)}${data.signedOff.by ? ` by ${data.signedOff.by}` : ""} for ${data.signedOff.cycle}. Code, title, units, level, semester and type change only by request.`
                : "Until Academic Planning signs it off, Academic Planning changes courses directly in the Course Catalogue."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {data.canSignOff && !data.signedOff && (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm("Sign off the Course Catalogue? From now on its courses change only through approved requests.")) return;
                  if (await send("/api/registry/sign-off", "POST", { signOff: true }, "Couldn't sign it off")) void load();
                }}
              >
                Sign off the Course Catalogue
              </Button>
            )}
            {currentUser?.role === "SUPER_ADMIN" && data.signedOff && (
              <Button type="button" size="sm" variant="outline" onClick={() => setReopening(true)}>
                Reopen
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => { setAsking("EDIT"); setCourse(null); setQuery(""); setMatches([]); setReason(""); }}>
              <Plus className="size-4" /> Ask for a change
            </Button>
            {isDap && (
              <Button type="button" size="sm" variant="outline" onClick={() => { setAsking("ADD"); setCourse(null); setDraft(draftOf(null)); setReason(""); }}>
                <Plus className="size-4" /> New course
              </Button>
            )}
          </div>
        </CardHeader>
      </Card>

      {asking && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{asking === "ADD" ? "Ask to add a course" : "Ask for a change"}</CardTitle>
            <CardDescription>
              {asking === "ADD"
                ? "Academic Planning adds it once someone else there approves."
                : isDap
                  ? "Any course. Someone else in Academic Planning approves it."
                  : "One of your department's courses. Academic Planning approves it."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {asking === "EDIT" && !course && (
              <div className="space-y-1">
                <Label htmlFor="course-search">Find the course by code or title</Label>
                <Input id="course-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. COS 201" />
                {matches.length > 0 && (
                  <ul className="divide-y rounded border text-sm">
                    {matches.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className="w-full p-2 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => {
                            setCourse(item);
                            setDraft(draftOf(item));
                          }}
                        >
                          <span className="font-medium">{item.code}</span> {item.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {(asking === "ADD" || course) && (
              <>
                {course && (
                  <p className="text-sm">
                    <span className="font-medium">{course.code}</span> {course.title}{" "}
                    <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setCourse(null)}>
                      Choose another
                    </Button>
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  {asking === "ADD" && (
                    <div className="space-y-1">
                      <Label htmlFor="change-code">Code</Label>
                      <Input id="change-code" value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value })} placeholder="e.g. BU-COS 205" />
                    </div>
                  )}
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="change-title">Title</Label>
                    <Input id="change-title" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="change-units">Units</Label>
                    <Input id="change-units" type="number" min={0} max={12} value={draft.units} onChange={(event) => setDraft({ ...draft, units: event.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="change-level">Level</Label>
                    <Select value={draft.level} onValueChange={(value) => setDraft({ ...draft, level: value })}>
                      <SelectTrigger id="change-level">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[100, 200, 300, 400, 500, 600].map((level) => (
                          <SelectItem key={level} value={String(level)}>
                            {level} level
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="change-semester">Semester</Label>
                    <Select value={draft.semester} onValueChange={(value) => setDraft({ ...draft, semester: value })}>
                      <SelectTrigger id="change-semester">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1">First</SelectItem>
                        <SelectItem value="2">Second</SelectItem>
                        <SelectItem value="none">No semester (sessional)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="change-type">Type</Label>
                    <Select value={draft.type} onValueChange={(value) => setDraft({ ...draft, type: value })}>
                      <SelectTrigger id="change-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TYPES.map((type) => (
                          <SelectItem key={type} value={type}>
                            {courseTypeLabel(type)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="change-summary">Short summary</Label>
                    <Textarea id="change-summary" rows={2} maxLength={2000} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="change-reason">Why *</Label>
                  <Textarea id="change-reason" rows={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="For example: Senate approved the new title in 2026" />
                </div>
              </>
            )}
            <div className="flex gap-2">
              <Button type="button" size="sm" disabled={busy || !canAsk || reason.trim().length < 10} onClick={() => void ask()}>
                {busy && <Loader2 className="animate-spin" />} Send to Academic Planning
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(null)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Waiting for Academic Planning ({open.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {open.length === 0 ? <p className="text-sm text-muted-foreground">Nothing waiting.</p> : <ul className="space-y-2">{open.map(requestCard)}</ul>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Decided ({decided.length})</CardTitle>
          <CardDescription>{isDap ? "Every decision, newest first." : "What you asked for, and approved changes to courses your programmes use."}</CardDescription>
        </CardHeader>
        <CardContent>
          {decided.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : <ul className="space-y-2">{decided.map(requestCard)}</ul>}
        </CardContent>
      </Card>

      <Dialog open={declining !== null} onOpenChange={(value) => !value && setDeclining(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Decline this request?</DialogTitle>
            <DialogDescription>The person who asked sees your reason.</DialogDescription>
          </DialogHeader>
          <Label htmlFor="decline-response">Why *</Label>
          <Textarea id="decline-response" rows={3} maxLength={1000} value={response} onChange={(event) => setResponse(event.target.value)} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeclining(null)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy || response.trim().length < 10} onClick={() => declining && void decide(declining, "DECLINE", response)}>
              Decline
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={reopening} onOpenChange={setReopening}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reopen the Course Catalogue?</DialogTitle>
            <DialogDescription>Academic Planning can then change courses directly again. It is logged and flagged.</DialogDescription>
          </DialogHeader>
          <Label htmlFor="reopen-reason">Why * (at least 20 characters)</Label>
          <Textarea id="reopen-reason" rows={3} maxLength={500} value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setReopening(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || reopenReason.trim().length < 20}
              onClick={async () => {
                if (await send("/api/registry/sign-off", "POST", { signOff: false, reason: reopenReason }, "Couldn't reopen it")) {
                  setReopening(false);
                  setReopenReason("");
                  void load();
                }
              }}
            >
              Reopen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
