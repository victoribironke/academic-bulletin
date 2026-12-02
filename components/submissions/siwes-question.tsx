"use client";

/**
 * The SIWES question when drafting starts (DAP, December 2, 2026). Whoever can
 * edit the draft is asked once, before anything else, whether the programme
 * runs SIWES in the second semester of its penultimate year: 300 level for a
 * four-year programme, 400 level for a five-year one. Yes keeps that semester
 * for the 6-credit SIWES course alone; the server refuses any other course
 * there (lib/courses/siwes-guard.ts). The answer shows on Course Structure,
 * where it can be changed while the draft is open.
 */
import { useState } from "react";
import { Briefcase, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { siwesPlaceLabel, siwesSemesterFor } from "@/lib/checks/national-share";
import { TRY_AGAIN } from "@/lib/messages";

type Answer = { offersSiwes: boolean; sharing: string[] };

function useSiwesAnswer(submissionId: string, onAnswered: (offersSiwes: boolean) => void) {
  const [busy, setBusy] = useState<boolean | null>(null);
  const answer = async (offersSiwes: boolean): Promise<Answer | null> => {
    setBusy(offersSiwes);
    try {
      const res = await fetch(`/api/submissions/${submissionId}/siwes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offersSiwes }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't save your answer", { description: body.error ?? TRY_AGAIN });
        return null;
      }
      onAnswered(offersSiwes);
      const sharing: string[] = Array.isArray(body.sharing) ? body.sharing : [];
      if (offersSiwes && sharing.length > 0) {
        toast.warning("Move these courses out of the SIWES semester", {
          description: `${sharing.join(", ")} ${sharing.length === 1 ? "is" : "are"} in ${body.place?.label ?? "the SIWES semester"}, which SIWES has to itself.`,
          duration: 12000,
        });
      } else {
        toast.success(offersSiwes ? "Saved: the programme runs SIWES" : "Saved: no SIWES in this programme");
      }
      return { offersSiwes, sharing };
    } finally {
      setBusy(null);
    }
  };
  return { busy, answer };
}

function placeWords(duration: number | null | undefined): string {
  const place = siwesSemesterFor(duration);
  return place
    ? `${siwesPlaceLabel(place)} (a ${duration}-year programme)`
    : "the second semester of the penultimate year (Academic Planning hasn't set this programme's length yet, so the semester follows once it does)";
}

/** Asked once, before drafting starts, of whoever can edit the draft. */
export function SiwesQuestion({
  submissionId,
  programmeName,
  duration,
  offersSiwes,
  canAnswer,
  onAnswered,
}: {
  submissionId: string;
  programmeName: string;
  duration: number | null | undefined;
  offersSiwes: boolean | null | undefined;
  canAnswer: boolean;
  onAnswered: (offersSiwes: boolean) => void;
}) {
  const { busy, answer } = useSiwesAnswer(submissionId, onAnswered);
  const open = canAnswer && offersSiwes === null;
  return (
    <Dialog open={open} onOpenChange={() => undefined}>
      <DialogContent showCloseButton={false} onEscapeKeyDown={(event) => event.preventDefault()} onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Briefcase className="size-5" aria-hidden="true" />
            Before you start: SIWES
          </DialogTitle>
          <DialogDescription>
            Does {programmeName} run SIWES (the Students Industrial Work Experience Scheme) in {placeWords(duration)}?
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          If it does, that semester is for the 6-credit SIWES course alone, a six-month placement: no other course can be
          entered there, and General Education moves to the first semester by itself. You can change your answer on Course
          Structure while the draft is open.
        </p>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void answer(false)}>
            {busy === false && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />}
            No, it has no SIWES
          </Button>
          <Button type="button" disabled={busy !== null} onClick={() => void answer(true)}>
            {busy === true && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />}
            Yes, it runs SIWES
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The answer on Course Structure, with a way to change it. */
export function SiwesAnswerLine({
  submissionId,
  duration,
  offersSiwes,
  canAnswer,
  onAnswered,
}: {
  submissionId: string;
  duration: number | null | undefined;
  offersSiwes: boolean | null | undefined;
  canAnswer: boolean;
  onAnswered: (offersSiwes: boolean) => void;
}) {
  const { busy, answer } = useSiwesAnswer(submissionId, onAnswered);
  if (offersSiwes === undefined) return null;
  const place = siwesSemesterFor(duration);
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
      <p className="flex items-center gap-2">
        <Briefcase className="size-4 shrink-0" aria-hidden="true" />
        {offersSiwes === null ? (
          <span>Not answered yet: does the programme run SIWES?</span>
        ) : offersSiwes ? (
          <span>
            <span className="font-medium">SIWES:</span>{" "}
            {place ? `${siwesPlaceLabel(place)}, for the 6-credit SIWES course alone.` : "yes; its semester follows once Academic Planning sets the programme's length."}
          </span>
        ) : (
          <span>
            <span className="font-medium">SIWES:</span> none in this programme.
          </span>
        )}
      </p>
      {canAnswer && offersSiwes !== null && (
        <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void answer(!offersSiwes)}>
          {busy !== null && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />}
          {offersSiwes ? "Change: no SIWES" : "Change: runs SIWES"}
        </Button>
      )}
    </div>
  );
}
