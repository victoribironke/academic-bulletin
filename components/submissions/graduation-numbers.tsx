"use client";

/**
 * Task W5: the graduation numbers the app writes from the Course Structure
 * (minimum departmental credits, minimum credits outside the department and
 * the overall minimum), so the sums always agree. The Head adds any
 * programme-specific conditions in words.
 */
import { useEffect, useState } from "react";
import { Calculator } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CreditSummary } from "@/lib/courses/credit-summary";

type PathNumbers = { id: string | null; name: string | null; totals: CreditSummary["totals"]; graduationText: string | null };
type Numbers = CreditSummary & { statedTotal: number | null; graduationText: string | null; specialisations?: PathNumbers[] };

export function GraduationNumbers({
  submissionId,
  refreshKey,
  totalUnits,
  canEdit,
  onUseTotal,
}: {
  submissionId: string;
  refreshKey: string;
  /** The stated total, or null while the Head hasn't stated one. */
  totalUnits: number | null;
  canEdit: boolean;
  onUseTotal: (total: number) => void;
}) {
  const [numbers, setNumbers] = useState<Numbers | null>(null);
  const [bump, setBump] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/submissions/${submissionId}/credit-summary`)
      .then(async (res) => (res.ok ? ((await res.json()) as Numbers) : null))
      .then((data) => {
        if (!cancelled && data) setNumbers(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [submissionId, refreshKey, bump]);

  useEffect(() => {
    const onChange = () => setBump((value) => value + 1);
    window.addEventListener("bulletin:courses-changed", onChange);
    return () => window.removeEventListener("bulletin:courses-changed", onChange);
  }, []);

  if (!numbers || !numbers.graduationText) return null;
  // DAP, December 3, 2026: one set of numbers per specialisation.
  if (numbers.specialisations?.length) {
    const totalsHere = [...new Set(numbers.specialisations.map((path) => path.totals.total))];
    const shared = totalsHere.length === 1 ? totalsHere[0] : null;
    return (
      <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm">
        <p className="flex items-center gap-2 font-medium">
          <Calculator className="size-4" aria-hidden="true" />
          Graduation numbers for each specialisation, from the Course Structure
        </p>
        <ul className="divide-y rounded-md border bg-background">
          {numbers.specialisations.map((path) => (
            <li key={path.id ?? "all"} className="flex flex-wrap items-baseline justify-between gap-2 p-2">
              <span className="font-medium">{path.name}</span>
              <span className="text-xs text-muted-foreground">
                Departmental {path.totals.departmental} · Other departments {path.totals.outside} · General Education {path.totals.generalEducation} ·{" "}
                <span className="font-semibold text-foreground">Overall {path.totals.total}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Each specialisation counts the courses common to the programme and its own. The bulletin prints these numbers for each one; add any
          conditions of this programme in words above (rule W5).
        </p>
        {shared === null ? (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            The specialisations add up to different totals ({totalsHere.join(", ")}); the programme&apos;s Total Credit Units can only match one. Make them
            agree, or say in the graduation requirements how each differs.
          </p>
        ) : shared !== totalUnits ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
            <span>
              {totalUnits === null
                ? `The Total Credit Units below isn't stated yet; each specialisation adds up to ${shared}.`
                : `The Total Credit Units below says ${totalUnits}, but each specialisation adds up to ${shared}.`}
            </span>
            {canEdit && (
              <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => onUseTotal(shared)}>
                Use {shared}
              </Button>
            )}
          </div>
        ) : null}
      </div>
    );
  }
  const { totals } = numbers;
  const differs = totals.total !== totalUnits;

  return (
    <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <Calculator className="size-4" aria-hidden="true" />
        Graduation numbers, written by the app from the Course Structure
      </p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Departmental</dt>
          <dd className="font-semibold">{totals.departmental}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Other departments</dt>
          <dd className="font-semibold">{totals.outside}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">General Education</dt>
          <dd className="font-semibold">{totals.generalEducation}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Overall minimum</dt>
          <dd className="font-semibold">{totals.total}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        The bulletin prints: &ldquo;{numbers.graduationText}&rdquo; Add any conditions of this programme in words above (rule W5).
      </p>
      {differs && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
          <span>
            {totalUnits === null
              ? `The Total Credit Units below isn't stated yet; the saved Course Structure adds up to ${totals.total}.`
              : `The Total Credit Units below says ${totalUnits}, but the saved Course Structure adds up to ${totals.total}.`}
          </span>
          {canEdit && (
            <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => onUseTotal(totals.total)}>
              Use {totals.total}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
