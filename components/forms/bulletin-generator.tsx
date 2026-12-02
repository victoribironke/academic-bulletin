"use client";

/**
 * Generate the curriculum at your level (DAP, December 2, 2026;
 * lib/bulletin/official-copies.ts). A Head generates their programmes and
 * department; a Dean their school and its college; Academic Planning any
 * programme, department, school or college; the Super Administrator the whole
 * university too. Every copy carries "DRAFT - NOT AN OFFICIAL COPY" on each
 * page, for the person's own reference, except the Super Administrator's when
 * they choose an official copy, and, once the cycle is complete, a copy the
 * Super Administrator has authorised.
 */
import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { BookOpen, Download, Loader2, Printer, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { BulletinData } from "@/lib/bulletin/generation";
import type { OfficialCopies } from "@/lib/bulletin/official-copies";
import { BulletinProgrammeView } from "@/components/preview/bulletin-programme-view";
import { useUser } from "@/contexts/user-context";
import { formatDate } from "@/lib/dates/format";

type Level = "programme" | "department" | "school" | "college" | "institution";
type Unit = {
  id: string;
  name: string;
  collegeName?: string | null;
  departments: { id: string; name: string; programmes: { id: string; name: string }[] }[];
};

const LEVEL_LABELS: Record<Level, string> = {
  programme: "Programme",
  department: "Department",
  school: "School",
  college: "College",
  institution: "University (every school)",
};

const DRAFT_MARK = "DRAFT - NOT AN OFFICIAL COPY";

export function BulletinGenerator() {
  const { currentUser } = useUser();
  const role = currentUser?.role;
  const isSuper = role === "SUPER_ADMIN";
  const [units, setUnits] = useState<Unit[]>([]);
  const [copies, setCopies] = useState<OfficialCopies | null>(null);
  const [reload, setReload] = useState(0);
  const [level, setLevel] = useState<Level>(role === "HOD" || role === "PROGRAMME_COORDINATOR" ? "department" : "school");
  const [target, setTarget] = useState("");
  const [official, setOfficial] = useState(false);
  const [exporting, setExporting] = useState<"docx" | "pdf" | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<BulletinData | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/academic-units").then((res) => (res.ok ? res.json() : [])),
      fetch("/api/bulletin/official-copies", { cache: "no-store" }).then((res) => (res.ok ? res.json() : null)),
    ])
      .then(([tree, requests]: [Unit[] | { schools?: Unit[] }, OfficialCopies | null]) => {
        if (cancelled) return;
        setUnits(Array.isArray(tree) ? tree : (tree.schools ?? []));
        setCopies(requests);
      })
      .catch(() => toast.error("Couldn't load the schools and departments."));
    return () => {
      cancelled = true;
    };
  }, [reload]);

  // What this person may generate: their own units, or every unit for Academic Planning.
  const scoped = useMemo(() => {
    if (role === "ADMIN" || role === "SUPER_ADMIN") return units;
    if (role === "DEAN") return units.filter((school) => school.id === currentUser?.schoolId);
    return units
      .map((school) => ({ ...school, departments: school.departments.filter((department) => department.id === currentUser?.departmentId) }))
      .filter((school) => school.departments.length > 0);
  }, [units, role, currentUser?.schoolId, currentUser?.departmentId]);

  const levels = useMemo<Level[]>(() => {
    const list: Level[] = ["programme", "department"];
    if (role === "DEAN" || role === "ADMIN" || role === "SUPER_ADMIN") list.push("school");
    if ((role === "ADMIN" || role === "SUPER_ADMIN" || role === "DEAN") && scoped.some((school) => school.collegeName)) list.push("college");
    if (isSuper) list.push("institution");
    return list;
  }, [role, isSuper, scoped]);

  const choices = useMemo(() => {
    if (level === "programme") {
      return scoped
        .flatMap((school) => school.departments.flatMap((department) => department.programmes.map((programme) => ({ id: programme.id, name: programme.name }))))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
    if (level === "department") return scoped.flatMap((school) => school.departments.map((department) => ({ id: department.id, name: department.name }))).sort((a, b) => a.name.localeCompare(b.name));
    if (level === "school") return scoped.map((school) => ({ id: school.id, name: school.name }));
    if (level === "college") {
      return [...new Set(scoped.map((school) => school.collegeName).filter((name): name is string => Boolean(name)))].sort().map((name) => ({ id: name, name }));
    }
    return [];
  }, [level, scoped]);
  const chosen =
    level === "institution" ? "institution" : choices.some((choice) => choice.id === target) ? target : choices.length === 1 ? choices[0].id : "";
  const scopeKey = level === "institution" ? "institution" : `${level}:${chosen}`;
  const scopeName = level === "institution" ? LEVEL_LABELS.institution : (choices.find((choice) => choice.id === chosen)?.name ?? "");

  const complete = Boolean(copies?.cycle?.complete);
  const authorised = copies?.requests.find((request) => request.mine && request.scope === scopeKey && request.usable) ?? null;
  const pending = copies?.requests.find((request) => request.mine && request.scope === scopeKey && request.status === "PENDING") ?? null;
  const mayChooseOfficial = isSuper || Boolean(authorised);
  const isOfficial = official && mayChooseOfficial;

  const exportParams = (format: "docx" | "pdf") => {
    const params = new URLSearchParams({ level, format });
    if (level === "programme") params.set("programmeId", chosen);
    if (level === "department") params.set("departmentId", chosen);
    if (level === "school") params.set("schoolId", chosen);
    if (level === "college") params.set("college", chosen);
    if (isOfficial) params.set("official", "1");
    return params;
  };

  const handleExport = async (format: "docx" | "pdf") => {
    if (!chosen) {
      toast.error(`Choose the ${LEVEL_LABELS[level].toLowerCase()} first.`);
      return;
    }
    setExporting(format);
    try {
      const response = await fetch(`/api/bulletin/export?${exportParams(format)}`);
      if (!response.ok) {
        const error = (await response.json().catch(() => ({}))) as { error?: string; issues?: Array<{ message?: string }> };
        const details = error.issues?.map((issue) => issue.message).filter(Boolean).join(" ");
        throw new Error([error.error || "Export failed", details].filter(Boolean).join(" "));
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${scopeName.replace(/[^a-zA-Z0-9\s]/g, "").replace(/\s+/g, "_") || "Bulletin"}${isOfficial ? "" : "_DRAFT"}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(`${format === "docx" ? "Word" : "PDF"} ${isOfficial ? "official copy" : "draft copy"} ready.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed.");
    } finally {
      setExporting(null);
    }
  };

  const canPreview = level === "school" || level === "institution";
  const handlePreview = async () => {
    if (!chosen) return;
    setPreviewing(true);
    setPreview(null);
    try {
      const params = new URLSearchParams({ level });
      if (level === "school") params.set("schoolId", chosen);
      const res = await fetch(`/api/bulletin/generate?${params}`);
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || "Failed to generate the preview");
      setPreview(await res.json());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to generate the preview.");
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="print:hidden">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="h-5 w-5" />
            Generate the curriculum
          </CardTitle>
          <CardDescription>
            {isSuper
              ? "Copies carry DRAFT - NOT AN OFFICIAL COPY on every page unless you choose an official copy."
              : complete
                ? "Copies carry DRAFT - NOT AN OFFICIAL COPY on every page, for your own reference. The cycle is complete: ask the Super Administrator for an official copy."
                : "Copies carry DRAFT - NOT AN OFFICIAL COPY on every page, for your own reference and archiving. Official copies come from the Super Administrator."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label>Level</Label>
              <Select
                value={level}
                onValueChange={(value: Level) => {
                  setLevel(value);
                  setTarget("");
                  setPreview(null);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {levels.map((item) => (
                    <SelectItem key={item} value={item}>
                      {LEVEL_LABELS[item]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {level !== "institution" && (
              <div className="space-y-2 md:col-span-2">
                <Label>{LEVEL_LABELS[level]}</Label>
                <Select
                  value={chosen}
                  onValueChange={(value) => {
                    setTarget(value);
                    setPreview(null);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={`Choose the ${LEVEL_LABELS[level].toLowerCase()}`} />
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map((choice) => (
                      <SelectItem key={choice.id} value={choice.id}>
                        {choice.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {mayChooseOfficial && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={official} onCheckedChange={(value) => setOfficial(value === true)} className="mt-0.5" />
              <span>
                <span className="font-medium">Official copy, without the DRAFT mark</span>
                {authorised?.expiresAt && !isSuper && (
                  <span className="text-muted-foreground"> (authorised until {formatDate(authorised.expiresAt)})</span>
                )}
              </span>
            </label>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void handleExport("docx")} disabled={exporting !== null || !chosen}>
              {exporting === "docx" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
              Word
            </Button>
            <Button variant="outline" onClick={() => void handleExport("pdf")} disabled={exporting !== null || !chosen}>
              {exporting === "pdf" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
              PDF
            </Button>
            {canPreview && (
              <Button variant="ghost" onClick={() => void handlePreview()} disabled={previewing || !chosen}>
                {previewing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Preview on screen
              </Button>
            )}
            {!isSuper && complete && chosen && !authorised && (
              <Button variant="secondary" disabled={Boolean(pending)} onClick={() => setAsking(true)}>
                <ShieldCheck className="mr-2 h-4 w-4" />
                {pending ? "Official copy asked for" : "Ask for an official copy"}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {copies && copies.requests.length > 0 && <OfficialCopyRequests copies={copies} onChanged={() => setReload((n) => n + 1)} />}

      {preview && (
        <>
          <div className="flex justify-end print:hidden">
            <Button variant="outline" onClick={() => window.print()}>
              <Printer className="mr-2 h-4 w-4" />
              Print
            </Button>
          </div>
          <div className="light-scope relative min-h-screen bg-white p-8 shadow-sm print:p-0 print:shadow-none">
            {!isOfficial && (
              // The mark on every printed page too.
              <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-10 hidden items-center justify-center print:flex">
                <span className="-rotate-45 text-6xl font-bold text-red-700/15">{DRAFT_MARK}</span>
              </div>
            )}
            <div className="mb-8 border-b pb-4 print:hidden">
              <h2 className="text-2xl font-bold">{preview.title}</h2>
              <p className="text-muted-foreground">
                {preview.summary.totalProgrammes} programmes, {preview.summary.totalCourses} courses, {preview.summary.totalStaff} staff.{" "}
                {!isOfficial && <Badge variant="outline">{DRAFT_MARK}</Badge>}
              </p>
            </div>
            {preview.programmes.map((programme, index) => (
              <div key={programme.id || index}>
                <BulletinProgrammeView programme={programme} />
              </div>
            ))}
          </div>
        </>
      )}

      {asking && (
        <AskDialog
          level={level}
          id={chosen}
          name={scopeName}
          onClose={() => setAsking(false)}
          onSent={() => {
            setAsking(false);
            setReload((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

function AskDialog({ level, id, name, onClose, onSent }: { level: Level; id: string; name: string; onClose: () => void; onSent: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ask for an official copy of {name}</DialogTitle>
          <DialogDescription>The Super Administrator decides. Once authorised, you can generate it without the DRAFT mark for 30 days.</DialogDescription>
        </DialogHeader>
        <Label htmlFor="official-copy-reason">What it is for</Label>
        <Textarea id="official-copy-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={4} />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            disabled={busy || reason.trim().length < 10}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await fetch("/api/bulletin/official-copies", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ level, id: level === "institution" ? null : id, reason }),
                });
                const body = (await res.json().catch(() => ({}))) as { error?: string };
                if (!res.ok) {
                  toast.error("Couldn't send the request", { description: body.error });
                  return;
                }
                toast.success("Sent to the Super Administrator");
                onSent();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Send the request
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STATUS_LABEL: Record<string, string> = { PENDING: "Waiting", APPROVED: "Authorised", DECLINED: "Declined" };

function OfficialCopyRequests({ copies, onChanged }: { copies: OfficialCopies; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const decide = async (id: string, approve: boolean) => {
    const note = approve ? "" : (window.prompt("Why are you declining? The person sees it.") ?? "").trim();
    if (!approve && !note) return;
    setBusy(id);
    try {
      const res = await fetch(`/api/bulletin/official-copies/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve, note }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) toast.error("Couldn't save the decision", { description: body.error });
      else onChanged();
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="print:hidden">
      <CardHeader>
        <CardTitle className="text-base">{copies.canDecide ? "Official copy requests" : "Your official copy requests"}</CardTitle>
        {copies.cycle && <CardDescription>{copies.cycle.name}</CardDescription>}
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {copies.requests.map((request) => (
            <li key={request.id} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm">
              <div className="space-y-0.5">
                <p className="font-medium">
                  {request.scopeName} <Badge variant="outline">{STATUS_LABEL[request.status]}</Badge>
                </p>
                <p className="text-muted-foreground">
                  {copies.canDecide ? `${request.requester}: ` : ""}
                  {request.reason}
                </p>
                {request.note && <p className="text-muted-foreground">Note: {request.note}</p>}
                {request.status === "APPROVED" && request.expiresAt && (
                  <p className="text-muted-foreground">{request.usable ? `Usable until ${formatDate(request.expiresAt)}` : "No longer usable"}</p>
                )}
              </div>
              {copies.canDecide && request.status === "PENDING" && (
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy === request.id} onClick={() => void decide(request.id, true)}>
                    Authorise for 30 days
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy === request.id} onClick={() => void decide(request.id, false)}>
                    Decline
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
