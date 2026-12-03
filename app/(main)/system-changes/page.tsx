"use client";

/**
 * System-wide changes (DAP, December 3, 2026; lib/system-changes.ts): the
 * Super Administrator brings General Education up to date, adds a Course
 * Catalogue course, or removes a course, in every open draft at once. Each
 * change is previewed first: which drafts change, which don't and why. Drafts
 * can be reset to the starting point, and an archived test cycle removed.
 */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Eye, Loader2, Search, Trash2, Wand2 } from "lucide-react";
import { useUser } from "@/contexts/user-context";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useConfirmDelete } from "@/components/shared/typed-delete-dialog";
import { formatDate } from "@/lib/dates/format";
import type { Preview, TestCycleSummary } from "@/lib/system-changes";

type Unit = { id: string; name: string; departments: { id: string; name: string; programmes?: { id: string; name: string }[] }[] };
type CatalogueCourse = { id: string; code: string; title: string; units: number; level: number; semester: number | null };
type GePreview = Preview & { computing: string[]; unmarkedComputing: string[] };

const ALL = "all";

async function send<T>(body: Record<string, unknown>): Promise<T | null> {
  const res = await fetch("/api/system-changes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const data = (await res?.json().catch(() => ({}))) as T & { error?: string };
  if (!res?.ok) {
    toast.error("Couldn't do that", { description: data?.error ?? "Check your connection and try again." });
    return null;
  }
  return data;
}

export default function SystemChangesPage() {
  const { currentUser, isLoading } = useUser();
  const router = useRouter();
  const [units, setUnits] = useState<Unit[]>([]);
  const [schoolId, setSchoolId] = useState(ALL);
  const [departmentId, setDepartmentId] = useState(ALL);
  const [includeTestRecords, setIncludeTestRecords] = useState(false);

  useEffect(() => {
    if (!isLoading && currentUser && currentUser.role !== "SUPER_ADMIN") router.replace("/dashboard");
  }, [isLoading, currentUser, router]);
  useEffect(() => {
    fetch("/api/academic-units")
      .then((res) => (res.ok ? res.json() : []))
      .then((tree: Unit[] | { schools?: Unit[] }) => setUnits(Array.isArray(tree) ? tree : (tree.schools ?? [])))
      .catch(() => undefined);
  }, []);

  const departments = useMemo(
    () => (schoolId === ALL ? units.flatMap((school) => school.departments) : (units.find((school) => school.id === schoolId)?.departments ?? [])),
    [units, schoolId],
  );
  const filter = {
    schoolId: schoolId === ALL ? null : schoolId,
    departmentId: departmentId === ALL ? null : departmentId,
    includeTestRecords,
  };

  if (isLoading || currentUser?.role !== "SUPER_ADMIN") return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="System-wide changes"
        description="Change every open draft at once. Each change shows you first which drafts it reaches, and which it leaves and why; every draft changed is in the Activity Log."
      />
      <Card>
        <CardContent className="grid gap-3 pt-6 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label>School</Label>
            <Select
              value={schoolId}
              onValueChange={(value) => {
                setSchoolId(value);
                setDepartmentId(ALL);
              }}
            >
              <SelectTrigger aria-label="School">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every school</SelectItem>
                {units.map((school) => (
                  <SelectItem key={school.id} value={school.id}>
                    {school.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Department</Label>
            <Select value={departmentId} onValueChange={setDepartmentId}>
              <SelectTrigger aria-label="Department">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every department</SelectItem>
                {departments.map((department) => (
                  <SelectItem key={department.id} value={department.id}>
                    {department.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-start gap-2 self-end pb-2 text-sm">
            <Checkbox checked={includeTestRecords} onCheckedChange={(value) => setIncludeTestRecords(value === true)} className="mt-0.5" />
            <span>Include DAP&apos;s test records (Nursing Science, Law, Economics)</span>
          </label>
        </CardContent>
      </Card>

      <Tabs defaultValue="general-education">
        <TabsList>
          <TabsTrigger value="general-education">General Education</TabsTrigger>
          <TabsTrigger value="add">Add a course</TabsTrigger>
          <TabsTrigger value="remove">Remove a course</TabsTrigger>
          <TabsTrigger value="reset">Reset drafts</TabsTrigger>
          <TabsTrigger value="test-cycles">Test cycles</TabsTrigger>
        </TabsList>
        <TabsContent value="general-education">
          <GeneralEducationTool filter={filter} />
        </TabsContent>
        <TabsContent value="add">
          <AddTool filter={filter} />
        </TabsContent>
        <TabsContent value="remove">
          <RemoveTool filter={filter} />
        </TabsContent>
        <TabsContent value="reset">
          <ResetTool units={units} filter={filter} />
        </TabsContent>
        <TabsContent value="test-cycles">
          <TestCycleTool />
        </TabsContent>
      </Tabs>
    </div>
  );
}

type Filter = { schoolId: string | null; departmentId: string | null; includeTestRecords: boolean };

function PreviewResult({ preview, verb }: { preview: Preview; verb: string }) {
  const [showUnchanged, setShowUnchanged] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-sm">
        <span className="font-semibold">{preview.change.length}</span> draft{preview.change.length === 1 ? "" : "s"} {verb};{" "}
        {preview.unchanged.length} left as {preview.unchanged.length === 1 ? "it is" : "they are"}
        {preview.leftAlone.length > 0 ? `; test records left alone: ${preview.leftAlone.join(", ")}` : ""}.
      </p>
      {preview.notes.map((note) => (
        <p key={note} className="rounded-md border bg-muted/40 p-2 text-sm">
          {note}
        </p>
      ))}
      {preview.change.length > 0 && (
        <ul className="max-h-80 divide-y overflow-y-auto rounded-md border text-sm">
          {preview.change.map((item) => (
            <li key={item.draftId} className="p-2">
              <span className="font-medium">{item.programme}</span> <span className="text-muted-foreground">({item.school})</span>
              <p className="text-muted-foreground">{item.detail}</p>
            </li>
          ))}
        </ul>
      )}
      {preview.unchanged.length > 0 && (
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setShowUnchanged((value) => !value)}>
            {showUnchanged ? "Hide" : "Show"} the {preview.unchanged.length} left as they are
          </Button>
          {showUnchanged && (
            <ul className="max-h-60 divide-y overflow-y-auto rounded-md border text-sm">
              {preview.unchanged.map((item) => (
                <li key={item.draftId} className="p-2">
                  <span className="font-medium">{item.programme}</span>: <span className="text-muted-foreground">{item.detail}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function GeneralEducationTool({ filter }: { filter: Filter }) {
  const [preview, setPreview] = useState<GePreview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => {
    setBusy("preview");
    try {
      setPreview(await send<GePreview>({ action: "GE_PREVIEW", ...filter }));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Bring General Education up to date</CardTitle>
        <CardDescription>
          Gives every draft the General Education courses it lacks for its levels, such as BU-GST 124 Innovating with AI outside the
          computing programmes. Courses the Course Catalogue lacks are added there first.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {preview && preview.unmarkedComputing.length > 0 && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            <p>
              Not yet marked as computing, so they would get the AI course: {preview.unmarkedComputing.join(", ")}.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={async () => {
                setBusy("mark");
                try {
                  const result = await send<{ marked: string[] }>({ action: "MARK_COMPUTING" });
                  if (result) {
                    toast.success(`Marked ${result.marked.length} programme${result.marked.length === 1 ? "" : "s"} as computing`);
                    await load();
                  }
                } finally {
                  setBusy(null);
                }
              }}
            >
              Mark them as computing
            </Button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void load()}>
            {busy === "preview" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Eye className="mr-2 size-4" />} Preview
          </Button>
          {preview && preview.change.length > 0 && (
            <Button
              type="button"
              disabled={busy !== null}
              onClick={async () => {
                if (!window.confirm(`Add the missing General Education courses to ${preview.change.length} draft${preview.change.length === 1 ? "" : "s"}?`)) return;
                setBusy("apply");
                try {
                  const result = await send<{ drafts: number; courses: number }>({ action: "GE_APPLY", ...filter });
                  if (result) {
                    toast.success(`Added ${result.courses} course${result.courses === 1 ? "" : "s"} to ${result.drafts} draft${result.drafts === 1 ? "" : "s"}`);
                    await load();
                  }
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === "apply" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Wand2 className="mr-2 size-4" />} Apply to{" "}
              {preview.change.length} draft{preview.change.length === 1 ? "" : "s"}
            </Button>
          )}
        </div>
        {preview && (
          <>
            {preview.computing.length > 0 && <p className="text-sm text-muted-foreground">Computing programmes (no AI course): {preview.computing.join(", ")}.</p>}
            <PreviewResult preview={preview} verb="gain courses" />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function AddTool({ filter }: { filter: Filter }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CatalogueCourse[]>([]);
  const [course, setCourse] = useState<CatalogueCourse | null>(null);
  const [level, setLevel] = useState("");
  const [semester, setSemester] = useState("");
  const [status, setStatus] = useState<"CORE" | "ELECTIVE">("CORE");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const search = async () => {
    if (query.trim().length < 2) return;
    const res = await fetch(`/api/master-courses?q=${encodeURIComponent(query.trim())}&limit=20`).catch(() => null);
    const data = res?.ok ? await res.json() : [];
    setResults(Array.isArray(data) ? data : (data.courses ?? []));
  };
  const body = (action: string) => ({
    action,
    ...filter,
    masterCourseId: course?.id,
    level: level ? Number(level) : undefined,
    semester: semester === "" ? undefined : semester === "none" ? null : Number(semester),
    status,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Add a course to drafts</CardTitle>
        <CardDescription>Choose a Course Catalogue course; drafts that have it already, or don&apos;t run its level, are left as they are.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex gap-2">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && void search()}
            placeholder="Search the Course Catalogue by code or title"
            aria-label="Search the Course Catalogue"
          />
          <Button type="button" variant="outline" onClick={() => void search()}>
            <Search className="mr-2 size-4" /> Find
          </Button>
        </div>
        {results.length > 0 && !course && (
          <ul className="max-h-60 divide-y overflow-y-auto rounded-md border text-sm">
            {results.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="w-full p-2 text-left hover:bg-muted"
                  onClick={() => {
                    setCourse(item);
                    setLevel(String(item.level));
                    setSemester(item.semester === null ? "none" : String(item.semester));
                    setPreview(null);
                  }}
                >
                  <span className="font-medium">{item.code}</span> {item.title}{" "}
                  <span className="text-muted-foreground">
                    ({item.units} units, {item.level} level)
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {course && (
          <div className="space-y-3 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm">
                <Badge variant="outline">{course.code}</Badge> <span className="font-medium">{course.title}</span> · {course.units} units
              </p>
              <Button type="button" size="sm" variant="ghost" onClick={() => setCourse(null)}>
                Choose another
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Level</Label>
                <Select value={level} onValueChange={setLevel}>
                  <SelectTrigger aria-label="Level">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[100, 200, 300, 400, 500, 600].map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        {value} level
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Semester</Label>
                <Select value={semester} onValueChange={setSemester}>
                  <SelectTrigger aria-label="Semester">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">First</SelectItem>
                    <SelectItem value="2">Second</SelectItem>
                    <SelectItem value="none">Sessional (no semester)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select value={status} onValueChange={(value: "CORE" | "ELECTIVE") => setStatus(value)}>
                  <SelectTrigger aria-label="Status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CORE">Compulsory</SelectItem>
                    <SelectItem value="ELECTIVE">Elective</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy("preview");
                  try {
                    setPreview(await send<Preview>(body("ADD_PREVIEW")));
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {busy === "preview" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Eye className="mr-2 size-4" />} Preview
              </Button>
              {preview && preview.change.length > 0 && (
                <Button
                  type="button"
                  disabled={busy !== null}
                  onClick={async () => {
                    if (!window.confirm(`Add ${course.code} to ${preview.change.length} draft${preview.change.length === 1 ? "" : "s"}?`)) return;
                    setBusy("apply");
                    try {
                      const result = await send<{ drafts: number }>(body("ADD_APPLY"));
                      if (result) {
                        toast.success(`Added ${course.code} to ${result.drafts} draft${result.drafts === 1 ? "" : "s"}`);
                        setPreview(await send<Preview>(body("ADD_PREVIEW")));
                      }
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {busy === "apply" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Wand2 className="mr-2 size-4" />} Add to {preview.change.length} draft
                  {preview.change.length === 1 ? "" : "s"}
                </Button>
              )}
            </div>
            {preview && <PreviewResult preview={preview} verb="gain it" />}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function RemoveTool({ filter }: { filter: Filter }) {
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Q7: a removal is confirmed by typing DELETE.
  const { confirmDelete, dialog } = useConfirmDelete();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Remove a course from drafts</CardTitle>
        <CardDescription>The rows go to the Archive with their descriptions, where they can be restored.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="remove-code">Course code</Label>
            <Input id="remove-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="e.g. BU-GST 220" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="remove-reason">Why it goes (kept with each draft&apos;s record)</Label>
            <Textarea id="remove-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy !== null || code.trim().length < 3}
            onClick={async () => {
              setBusy("preview");
              try {
                setPreview(await send<Preview>({ action: "REMOVE_PREVIEW", ...filter, code }));
              } finally {
                setBusy(null);
              }
            }}
          >
            {busy === "preview" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Eye className="mr-2 size-4" />} Preview
          </Button>
          {preview && preview.change.length > 0 && (
            <Button
              type="button"
              variant="destructive"
              disabled={busy !== null || reason.trim().length < 10}
              onClick={async () => {
                const confirmed = await confirmDelete({
                  title: `Remove ${code.trim().toUpperCase()} from ${preview.change.length} draft${preview.change.length === 1 ? "" : "s"}?`,
                  description: "Each row goes to the Archive with its description and can be restored from there. Every draft changed is logged.",
                  actionLabel: "Remove from drafts",
                  items: preview.change.map((item) => item.programme),
                });
                if (!confirmed) return;
                setBusy("apply");
                try {
                  const result = await send<{ drafts: number; skipped: string[] }>({ action: "REMOVE_APPLY", ...filter, code, reason, confirm: "DELETE" });
                  if (result) {
                    toast.success(`Removed from ${result.drafts} draft${result.drafts === 1 ? "" : "s"}`, {
                      description: result.skipped.length ? `Left alone (read-only): ${result.skipped.join(", ")}` : undefined,
                    });
                    setPreview(await send<Preview>({ action: "REMOVE_PREVIEW", ...filter, code }));
                  }
                } finally {
                  setBusy(null);
                }
              }}
            >
              <Trash2 className="mr-2 size-4" /> Remove from {preview.change.length} draft{preview.change.length === 1 ? "" : "s"}
            </Button>
          )}
        </div>
        {preview && <PreviewResult preview={preview} verb="lose it" />}
        {dialog}
      </CardContent>
    </Card>
  );
}

function ResetTool({ units, filter }: { units: Unit[]; filter: Filter }) {
  const programmes = useMemo(
    () =>
      units
        .filter((school) => !filter.schoolId || school.id === filter.schoolId)
        .flatMap((school) => school.departments)
        .filter((department) => !filter.departmentId || department.id === filter.departmentId)
        .flatMap((department) => department.programmes ?? [])
        .sort((a, b) => a.name.localeCompare(b.name)),
    [units, filter.schoolId, filter.departmentId],
  );
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Q7: a reset is confirmed by typing DELETE.
  const { confirmDelete, dialog } = useConfirmDelete();
  const ids = [...chosen];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Reset drafts to the starting point</CardTitle>
        <CardDescription>
          The draft goes back to how a new draft starts: General Education and the Course Catalogue&apos;s courses for the programme, and
          empty texts showing the 2023-2027 wording. Its course rows go to the Archive (each can be restored), and its texts are kept in
          the Activity Log record. Only drafts still at Departmental Drafting are reset.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="max-h-64 overflow-y-auto rounded-md border p-2">
          {programmes.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">No programmes here. Choose another school or department above.</p>
          ) : (
            <ul className="grid gap-1 sm:grid-cols-2">
              {programmes.map((programme) => (
                <li key={programme.id}>
                  <label className="flex items-center gap-2 rounded p-1 text-sm hover:bg-muted">
                    <Checkbox
                      checked={chosen.has(programme.id)}
                      onCheckedChange={(value) => {
                        setPreview(null);
                        setChosen((current) => {
                          const next = new Set(current);
                          if (value === true) next.add(programme.id);
                          else next.delete(programme.id);
                          return next;
                        });
                      }}
                    />
                    {programme.name}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reset-reason">Why (kept with each draft&apos;s record)</Label>
          <Textarea id="reset-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy !== null || ids.length === 0}
            onClick={async () => {
              setBusy("preview");
              try {
                setPreview(await send<Preview>({ action: "RESET_PREVIEW", programmeIds: ids }));
              } finally {
                setBusy(null);
              }
            }}
          >
            {busy === "preview" ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Eye className="mr-2 size-4" />} Preview {ids.length || ""}
          </Button>
          {preview && preview.change.length > 0 && (
            <Button
              type="button"
              variant="destructive"
              disabled={busy !== null || reason.trim().length < 10}
              onClick={async () => {
                const confirmed = await confirmDelete({
                  title: `Reset ${preview.change.length} draft${preview.change.length === 1 ? "" : "s"} to the starting point?`,
                  description: "Their course rows go to the Archive, their texts and other work are cleared (kept in the Activity Log record), and each is pre-filled again.",
                  actionLabel: "Reset drafts",
                  items: preview.change.map((item) => item.programme),
                });
                if (!confirmed) return;
                setBusy("apply");
                try {
                  const result = await send<{ drafts: number; skipped: string[] }>({ action: "RESET_APPLY", programmeIds: ids, reason, confirm: "DELETE" });
                  if (result) {
                    toast.success(`Reset ${result.drafts} draft${result.drafts === 1 ? "" : "s"} to the starting point`, {
                      description: result.skipped.length ? `Left as they are: ${result.skipped.join(", ")}` : undefined,
                    });
                    setPreview(await send<Preview>({ action: "RESET_PREVIEW", programmeIds: ids }));
                  }
                } finally {
                  setBusy(null);
                }
              }}
            >
              <Trash2 className="mr-2 size-4" /> Reset {preview.change.length} draft{preview.change.length === 1 ? "" : "s"}
            </Button>
          )}
        </div>
        {preview && <PreviewResult preview={preview} verb="go back to the starting point" />}
        {dialog}
      </CardContent>
    </Card>
  );
}

const STATUS_WORDS: Record<string, string> = {
  DRAFT: "in draft",
  IN_REVIEW: "in review",
  CORRECTIONS_REQUIRED: "with corrections required",
  APPROVED: "approved",
  REJECTED: "rejected",
};

function TestCycleTool() {
  const [cycles, setCycles] = useState<TestCycleSummary[] | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  // Q7: removing a test cycle is confirmed by typing DELETE.
  const { confirmDelete, dialog } = useConfirmDelete();
  const load = async () => {
    const result = await send<{ cycles: TestCycleSummary[] }>({ action: "TEST_CYCLE_PREVIEW" });
    setCycles(result?.cycles ?? []);
  };
  useEffect(() => {
    send<{ cycles: TestCycleSummary[] }>({ action: "TEST_CYCLE_PREVIEW" }).then((result) => setCycles(result?.cycles ?? []));
  }, []);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Remove an archived test cycle</CardTitle>
        <CardDescription>
          A review cycle marked as a test and already archived goes for good, with every draft in it: course rows, texts, comments,
          sign-offs and workflow history, the course rows from it in the Archive, and the Activity Log entries about it. One Activity
          Log entry records the removal and keeps a copy of those entries. Only a database backup brings it back, so take one first.
          The school and department above don&apos;t apply here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {cycles === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Looking for archived test cycles
          </p>
        ) : cycles.length === 0 ? (
          <p className="text-sm text-muted-foreground">There are no archived test cycles.</p>
        ) : (
          cycles.map((cycle) => {
            const reason = reasons[cycle.id] ?? "";
            const statuses = Object.entries(cycle.byStatus)
              .map(([status, count]) => `${count} ${STATUS_WORDS[status] ?? status.toLowerCase()}`)
              .join(", ");
            return (
              <div key={cycle.id} className="space-y-3 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{cycle.name}</span>
                  <Badge variant="secondary">Test</Badge>
                  {cycle.archivedAt && <span className="text-sm text-muted-foreground">Archived {formatDate(cycle.archivedAt)}</span>}
                </div>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  <li>
                    {cycle.drafts} draft{cycle.drafts === 1 ? "" : "s"}
                    {statuses ? ` (${statuses})` : ""}, with {cycle.courses} course row{cycle.courses === 1 ? "" : "s"}
                  </li>
                  <li>
                    {cycle.comments} comment{cycle.comments === 1 ? "" : "s"}, {cycle.ledger} workflow step{cycle.ledger === 1 ? "" : "s"},{" "}
                    {cycle.logEntries} Activity Log entr{cycle.logEntries === 1 ? "y" : "ies"}, {cycle.archivedRows} course row
                    {cycle.archivedRows === 1 ? "" : "s"} in the Archive
                  </li>
                  {cycle.people.length > 0 && <li>Work in it by: {cycle.people.join(", ")}</li>}
                </ul>
                <div className="space-y-1.5">
                  <Label htmlFor={`test-cycle-reason-${cycle.id}`}>Why it goes (kept in the Activity Log record)</Label>
                  <Textarea
                    id={`test-cycle-reason-${cycle.id}`}
                    value={reason}
                    onChange={(event) => setReasons((current) => ({ ...current, [cycle.id]: event.target.value }))}
                    rows={2}
                    maxLength={500}
                  />
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy !== null || reason.trim().length < 10}
                  onClick={async () => {
                    const confirmed = await confirmDelete({
                      title: `Remove the test cycle ${cycle.name} for good?`,
                      description: `Its ${cycle.drafts} draft${cycle.drafts === 1 ? "" : "s"} and everything in them are deleted. This can't be undone except by restoring a database backup.`,
                      actionLabel: "Remove the test cycle",
                      items: cycle.programmes,
                    });
                    if (!confirmed) return;
                    setBusy(cycle.id);
                    try {
                      const result = await send<TestCycleSummary>({ action: "TEST_CYCLE_APPLY", cycleId: cycle.id, reason, confirm: "DELETE" });
                      if (result) {
                        toast.success(`Removed ${result.name}`, {
                          description: `${result.drafts} draft${result.drafts === 1 ? "" : "s"} deleted; the removal is in the Activity Log.`,
                        });
                        await load();
                      }
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {busy === cycle.id ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Trash2 className="mr-2 size-4" />} Remove this test cycle
                </Button>
              </div>
            );
          })
        )}
        {dialog}
      </CardContent>
    </Card>
  );
}
