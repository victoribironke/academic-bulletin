"use client";

/**
 * Specialisations inside a programme (DAP, December 3, 2026): the Head names
 * them here, then chooses each course's specialisation in the
 * "Specialisation" column of the Course Structure table (empty: common to
 * the whole programme). Each specialisation is counted as its own path, the
 * common courses and its own, so the totals and loads are right for every
 * student.
 */
import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DELETE_WORD, useConfirmDelete } from "@/components/shared/typed-delete-dialog";
import { MAX_SPECIALISATIONS, MAX_SPECIALISATION_NAME } from "@/lib/courses/specialisations";
import { TRY_AGAIN } from "@/lib/messages";

export type SpecialisationView = { id: string; name: string; courses: number };

export function SpecialisationsPanel({
  submissionId,
  specialisations,
  totals,
  disabled,
  onChanged,
}: {
  submissionId: string;
  specialisations: SpecialisationView[];
  /** Each specialisation's total units, as the table now stands (common + its own). */
  totals: Record<string, number>;
  disabled?: boolean;
  /** Reload the specialisations (and anything that counts them). */
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const { confirmDelete, dialog } = useConfirmDelete();

  const send = async (key: string, url: string, init: RequestInit, failure: string) => {
    setBusy(key);
    try {
      const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(failure, { description: body.error ?? TRY_AGAIN });
        return false;
      }
      onChanged();
      return true;
    } finally {
      setBusy(null);
    }
  };

  const add = async () => {
    const ok = await send(
      "add",
      `/api/submissions/${submissionId}/specialisations`,
      { method: "POST", body: JSON.stringify({ name }) },
      "Couldn't add the specialisation",
    );
    if (ok) setName("");
  };

  const rename = (item: SpecialisationView, value: string) => {
    if (!value.trim() || value.trim() === item.name) return;
    void send(
      item.id,
      `/api/submissions/${submissionId}/specialisations/${item.id}`,
      { method: "PATCH", body: JSON.stringify({ name: value }) },
      "Couldn't rename the specialisation",
    );
  };

  const remove = async (item: SpecialisationView) => {
    if (item.courses > 0) {
      toast.error(`"${item.name}" still holds ${item.courses} course${item.courses === 1 ? "" : "s"}`, {
        description: "Move them to another specialisation, or make them common, in the Specialisation column first.",
      });
      return;
    }
    const confirmed = await confirmDelete({
      title: `Remove the specialisation "${item.name}"?`,
      description: "It has no courses.",
      actionLabel: "Remove specialisation",
    });
    if (!confirmed) return;
    await send(
      item.id,
      `/api/submissions/${submissionId}/specialisations/${item.id}`,
      { method: "DELETE", body: JSON.stringify({ confirm: DELETE_WORD }) },
      "Couldn't remove the specialisation",
    );
  };

  return (
    <section aria-labelledby={`${submissionId}-specialisations`} className="space-y-3 rounded-md border p-3">
      <div>
        <h3 id={`${submissionId}-specialisations`} className="text-sm font-semibold">
          Specialisations
        </h3>
        <p className="text-xs text-muted-foreground">
          If this programme offers specialisations (for example, options a student chooses in the final years), name them here. Then choose a
          course&apos;s specialisation in the &quot;Specialisation&quot; column below; leave it as &quot;Common&quot; for courses every student takes.
          Each specialisation&apos;s total counts the common courses and its own, so no course is counted twice. Leave this empty if the programme
          has none.
        </p>
      </div>

      {specialisations.length > 0 && (
        <ul className="space-y-2">
          {specialisations.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2 rounded border bg-background p-2 text-sm">
              <Label htmlFor={`${item.id}-name`} className="sr-only">
                Specialisation name
              </Label>
              <Input
                id={`${item.id}-name`}
                defaultValue={item.name}
                maxLength={MAX_SPECIALISATION_NAME}
                disabled={disabled || busy === item.id}
                onBlur={(event) => rename(item, event.target.value)}
                className="h-8 w-64 text-sm"
              />
              <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                {item.courses === 0 ? "no courses yet" : `${item.courses} course${item.courses === 1 ? "" : "s"} of its own`}
                {totals[item.id] !== undefined && ` · ${totals[item.id]} units with the common courses`}
              </span>
              {!disabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={busy === item.id}
                  onClick={() => void remove(item)}
                  aria-label={`Remove the specialisation ${item.name}`}
                >
                  {busy === item.id ? <Loader2 className="animate-spin" /> : <Trash2 />}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {!disabled && specialisations.length < MAX_SPECIALISATIONS && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={`${submissionId}-specialisation-name`} className="text-xs">
              New specialisation
            </Label>
            <Input
              id={`${submissionId}-specialisation-name`}
              value={name}
              maxLength={MAX_SPECIALISATION_NAME}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Chemical Pathology"
              className="h-8 w-64 text-sm"
            />
          </div>
          <Button type="submit" size="sm" className="h-8" disabled={busy === "add" || !name.trim()}>
            {busy === "add" ? <Loader2 className="animate-spin" /> : <Plus />} Add specialisation
          </Button>
        </form>
      )}
      {dialog}
    </section>
  );
}
