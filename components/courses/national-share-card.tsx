"use client";

/**
 * The 70/30 card on Course Structure (DAP, December 1 and 2, 2026): how much
 * of the programme is national (CCMAS) and how much Babcock's, in credit
 * units over the whole programme, with each level shown to help the Head
 * plan. A code starting BU- is Babcock's, every other code NUC's (December 15,
 * 2026). Also the national core courses still missing; and Babcock's SIWES rule,
 * with a Move control for every course that shares the SIWES semester.
 * Worked out from the rows on screen, saved or not, with the checks' own
 * function, so the card and the checks always agree.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useUser } from "@/contexts/user-context";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  type NationalList,
  type ShareCourse,
  type ShareGroup,
  NATIONAL_SHARE_MIN,
  babcockCourses,
  babcockPercent,
  hasInnovation,
  isSiwesCourse,
  nationalShare,
  percent,
  siwesPlaceLabel,
  siwesProblems,
} from "@/lib/checks/national-share";
import { cn } from "@/lib/utils";
import { type SpecialisationRef, specialisationPaths } from "@/lib/courses/specialisations";

type Place = { level: number; semester: 2 };
type Loaded = { national: NationalList; siwes: Place | null; duration: number | null; offersSiwes?: boolean | null };

const semesterWord = (semester: number) => (semester === 1 ? "first" : "second");

function Bar({ share, marker = true, label }: { share: number; marker?: boolean; label: string }) {
  return (
    <div className="relative h-3 rounded bg-brand-gold/20" role="img" aria-label={label}>
      <div className="absolute inset-y-0 left-0 rounded-l bg-primary" style={{ width: `${Math.min(100, Math.round(share * 100))}%` }} />
      {marker && <div className="absolute -inset-y-1 w-0.5 rounded bg-foreground" style={{ left: `${NATIONAL_SHARE_MIN * 100}%` }} aria-hidden="true" />}
    </div>
  );
}

export function NationalShareCard({
  submissionId,
  rows,
  groups,
  levels,
  disabled,
  onMove,
  specialisations = [],
}: {
  submissionId: string;
  rows: (ShareCourse & { specialisationId?: string | null })[];
  groups: ShareGroup[];
  levels: number[];
  disabled: boolean;
  onMove: (code: string, level: number, semester: 1 | 2) => void;
  /** DAP, December 3, 2026: each specialisation's share is measured on its own path. */
  specialisations?: SpecialisationRef[];
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const { currentUser } = useUser();
  const isDap = currentUser?.role === "ADMIN" || currentUser?.role === "SUPER_ADMIN";
  // Links DAP confirmed or declined on this screen, until the rows reload.
  const [decided, setDecided] = useState<Record<string, boolean>>({});
  const decide = async (courseId: string, confirm: boolean) => {
    const res = await fetch(`/api/courses/${courseId}/national-link`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm }),
    }).catch(() => null);
    if (!res?.ok) {
      toast.error("Couldn't save that. Try again.");
      return;
    }
    setDecided((prev) => ({ ...prev, [courseId]: confirm }));
    toast.success(confirm ? "Link confirmed: it counts as national." : "Link declined: it's a Babcock course again.");
  };
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/submissions/${submissionId}/national`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Loaded | null) => {
        if (!cancelled && data) setLoaded(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [submissionId]);

  const effectiveRows = useMemo(
    () =>
      rows.map((row) =>
        row.id && row.id in decided
          ? { ...row, nationalLinkConfirmed: decided[row.id], nationalCode: decided[row.id] ? row.nationalCode : null }
          : row,
      ),
    [rows, decided],
  );
  const share = useMemo(() => (loaded ? nationalShare(effectiveRows, groups, loaded.national) : null), [loaded, effectiveRows, groups]);
  const pathShares = useMemo(
    () =>
      loaded && specialisations.length
        ? specialisationPaths(effectiveRows, specialisations).map((path) => ({ name: path.name, share: nationalShare(path.courses, groups, loaded.national) }))
        : [],
    [loaded, effectiveRows, groups, specialisations],
  );
  const babcock = useMemo(() => (loaded ? babcockCourses(effectiveRows) : []), [loaded, effectiveRows]);
  const pendingLinks = effectiveRows.filter((row) => row.id && row.nationalCode && !row.nationalLinkConfirmed);
  const problems = useMemo(() => (loaded ? siwesProblems(rows, loaded.duration, loaded.offersSiwes) : []), [loaded, rows]);
  const loads = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows) {
      if (row.status !== "CORE" || !row.semester) continue;
      const key = `${row.level}:${row.semester}`;
      map.set(key, (map.get(key) ?? 0) + (row.units || 0));
    }
    return map;
  }, [rows]);
  if (!loaded || !share) return null;

  const place = loaded.siwes;
  const shared = problems.find((problem) => problem.kind === "SHARED");
  const runsSiwes = rows.some((row) => !row.generalEducation && isSiwesCourse(row));
  const targets = levels.flatMap((level) =>
    ([1, 2] as const).filter((semester) => !(place && level === place.level && semester === place.semester)).map((semester) => ({ level, semester })),
  );

  return (
    <section aria-labelledby={`${submissionId}-national`} className="space-y-3 rounded-md border p-4">
      <div className="space-y-1">
        <h3 id={`${submissionId}-national`} className="text-sm font-semibold">
          National curriculum and Babcock&apos;s 30%
        </h3>
        <p className="text-xs text-muted-foreground">
          At least 70% of a programme&apos;s credit units are NUC&apos;s compulsory courses. The other 30% are Babcock&apos;s innovation
          courses, whose codes start with BU-, and each must state its innovation. Counted over the whole programme; each level is shown to
          help you plan, and never fails on its own.
        </p>
      </div>

      <div className="space-y-3">
        {share.share === null ? (
          <p className="text-sm text-muted-foreground">Add courses with credit units to see the split.</p>
        ) : (
          <div className="space-y-1.5 rounded-md bg-muted/60 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">Whole programme</span>
              <span className="tabular-nums text-muted-foreground">
                {share.national} of {share.total} credit units national
              </span>
            </div>
            <Bar share={share.share} label={`${percent(share.share)} national`} />
            <p
              className={cn(
                "text-sm font-medium",
                share.share >= NATIONAL_SHARE_MIN ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400",
              )}
            >
              {percent(share.share)} national · {babcockPercent(share.share)} Babcock
            </p>
            {pathShares.length === 0 && share.unitsShort > 0 && (
              <p className="text-sm">
                To reach 70%, {share.unitsShort} more credit unit{share.unitsShort === 1 ? "" : "s"} must come from NUC courses in place of
                Babcock&apos;s BU- courses. If that can&apos;t be done, you&apos;ll be asked why when you submit, and your Dean and DAP see your
                reason.
              </p>
            )}
            {pathShares.length > 0 && (
              <ul className="space-y-0.5 pt-1 text-xs">
                {pathShares.map((path) => (
                  <li key={path.name ?? "all"} className="flex flex-wrap justify-between gap-2">
                    <span>{path.name} (common courses and its own)</span>
                    <span className={cn("tabular-nums", path.share.share !== null && path.share.share < NATIONAL_SHARE_MIN && "text-amber-700 dark:text-amber-400")}>
                      {path.share.share === null ? "-" : `${percent(path.share.share)} national, ${path.share.national} of ${path.share.total}${path.share.unitsShort > 0 ? `; ${path.share.unitsShort} more must come from NUC courses` : ""}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {!share.known ? (
          <p className="text-sm text-muted-foreground">
            DAP hasn&apos;t named this programme&apos;s national (CCMAS) course list yet, so missing national core courses can&apos;t be listed.
          </p>
        ) : share.missing.length > 0 ? (
          <p className="text-sm text-red-700 dark:text-red-400">
            {share.missing.length} national core course{share.missing.length === 1 ? " isn't" : "s aren't"} in the programme yet:{" "}
            {share.missing
              .slice(0, 12)
              .map((course) => course.code)
              .join(", ")}
            {share.missing.length > 12 && ` and ${share.missing.length - 12} more`}. Add them, or ask DAP if a Babcock course already teaches one.
          </p>
        ) : (
          <p className="text-sm text-green-700 dark:text-green-400">Every national core course is in the programme.</p>
        )}
        {babcock.length > 0 && (
          <p className="text-sm">
            Innovation stated for {babcock.filter(hasInnovation).length} of {babcock.length} Babcock course{babcock.length === 1 ? "" : "s"}
            <span className="text-muted-foreground"> (written in Course Details)</span>
          </p>
        )}
        {pendingLinks.length > 0 && (
          <div className="space-y-1">
            <p className="text-sm">
              {pendingLinks.length} Babcock course{pendingLinks.length === 1 ? " is" : "s are"} linked to a national course, waiting for DAP to confirm:
            </p>
            <ul className="space-y-1">
              {pendingLinks.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
                  <span>
                    <span className="font-medium">{row.code}</span> teaches <span className="font-medium">{row.nationalCode}</span>
                  </span>
                  {isDap && (
                    <span className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => void decide(row.id as string, false)}>
                        Decline
                      </Button>
                      <Button size="sm" onClick={() => void decide(row.id as string, true)}>
                        Confirm
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {share.coveredByGeneralEducation.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Your General Education block teaches the national {share.coveredByGeneralEducation.map((course) => course.code).join(", ")} under its own codes.
          </p>
        )}
        {share.coveredBySiwes.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Your 6-credit SIWES stands in for the national {share.coveredBySiwes.map((course) => course.code).join(" and ")}.
          </p>
        )}

        {share.levels.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Level by level, for planning:</p>
            {share.levels.map((row) => (
              <div key={row.level} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-3 text-xs">
                <span className="font-medium">{row.level} level</span>
                <Bar share={row.total ? row.national / row.total : 0} marker={false} label={`${row.level} level: ${row.national} national, ${row.babcock} Babcock`} />
                <span className="tabular-nums text-muted-foreground">
                  {row.national} national · {row.babcock} Babcock
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {place && (runsSiwes || problems.length > 0) && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-sm">
            <span className="font-medium">SIWES</span> is one 6-credit course with {siwesPlaceLabel(place)} to itself.
          </p>
          {problems.length === 0 ? (
            <p className="text-sm text-green-700 dark:text-green-400">Your SIWES semester is set the Babcock way.</p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-sm text-red-700 dark:text-red-400">
              {problems.map((problem) => {
                if (problem.kind === "SEVERAL") return <li key="several">Merge {problem.codes.join(" and ")} into one course.</li>;
                if (problem.kind === "UNITS") return <li key={`units-${problem.code}`}>{problem.code} has {problem.units} credits; SIWES carries 6.</li>;
                if (problem.kind === "PLACE") return <li key={`place-${problem.code}`}>Move {problem.code} to {siwesPlaceLabel(place)}.</li>;
                if (problem.kind === "SHARED") return <li key="shared">Move the courses below out of the SIWES semester.</li>;
                return null;
              })}
            </ul>
          )}
          {shared && shared.kind === "SHARED" && (
            <ul className="space-y-2">
              {shared.codes.map((code) => {
                const course = rows.find((row) => row.code === code);
                return (
                  <li key={code} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
                    <span>
                      <span className="font-medium">{code}</span> {course?.title} · {course?.units} credits
                    </span>
                    <Select disabled={disabled} onValueChange={(value) => {
                      const [level, semester] = value.split(":").map(Number);
                      onMove(code, level, semester as 1 | 2);
                    }}>
                      <SelectTrigger className="h-8 w-64" aria-label={`Move ${code} to`}>
                        <SelectValue placeholder="Move to…" />
                      </SelectTrigger>
                      <SelectContent>
                        {targets.map((target) => (
                          <SelectItem key={`${target.level}:${target.semester}`} value={`${target.level}:${target.semester}`}>
                            {target.level} level, {semesterWord(target.semester)} semester ({loads.get(`${target.level}:${target.semester}`) ?? 0} credits now)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            General Education courses leave the SIWES semester by themselves: they move to the first semester of the same level when
            the course structure is saved.
          </p>
        </div>
      )}
    </section>
  );
}
