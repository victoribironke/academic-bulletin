"use client";

/**
 * A Babcock course's innovation, in Course Details (DAP, December 1 and 2,
 * 2026; decision 10). Babcock courses are the programme's 30%, and each
 * shows its innovation: at least one kind and two to four sentences. A course
 * that teaches a national (CCMAS) course under a Babcock code can be linked to
 * it instead; it counts as national once DAP confirms the link at vetting.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { INNOVATION_STATEMENT, INNOVATION_TYPES, codeKey, isSiwesTitle, NUC_GENERAL_STUDIES, type NationalList } from "@/lib/checks/national-share";

type InnovationCourse = {
  id: string;
  code: string;
  title: string;
  units: number;
  isGeneralEducation?: boolean;
  descriptionAccess?: "OWNER" | "LOCAL" | "LOCKED";
  innovationTypes?: string[] | null;
  innovationStatement?: string | null;
  nationalCode?: string | null;
  nationalLinkConfirmedAt?: string | null;
};

const NONE = "none";

export function InnovationFields({
  course,
  national,
  presentCodes,
  readOnly,
}: {
  course: InnovationCourse;
  national: NationalList | null;
  /** Codes already in the programme, so a link offers only national courses still missing. */
  presentCodes: string[];
  readOnly: boolean;
}) {
  const id = useId();
  const [types, setTypes] = useState<string[]>(course.innovationTypes ?? []);
  const [statement, setStatement] = useState(course.innovationStatement ?? "");
  const [link, setLink] = useState<string | null>(course.nationalCode ?? null);
  const [confirmedAt, setConfirmedAt] = useState<string | null>(course.nationalLinkConfirmedAt ?? null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const dirty = useRef(false);

  useEffect(() => {
    if (!dirty.current || readOnly) return;
    const timer = window.setTimeout(async () => {
      setSaveState("saving");
      const res = await fetch(`/api/courses/${course.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ innovationTypes: types, innovationStatement: statement, nationalCode: link }),
      }).catch(() => null);
      if (res?.ok) {
        const saved = await res.json().catch(() => ({}));
        setConfirmedAt(saved.nationalLinkConfirmedAt ?? null);
        setSaveState("saved");
      } else {
        setSaveState("error");
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [types, statement, link, course.id, readOnly]);

  if (!national?.known) return null;
  const nationalCodes = new Set([...national.courses.map((item) => codeKey(item.code)), ...NUC_GENERAL_STUDIES.map(codeKey)]);
  const babcock =
    !course.isGeneralEducation &&
    course.descriptionAccess !== "LOCKED" &&
    course.units > 0 &&
    !isSiwesTitle(course.title) &&
    !nationalCodes.has(codeKey(course.code));
  if (!babcock) return null;

  const present = new Set(presentCodes.map(codeKey));
  const linkOptions = national.courses.filter((item) => item.core && (!present.has(codeKey(item.code)) || codeKey(item.code) === codeKey(link ?? "")));
  const change = <T,>(setter: (value: T) => void) => (value: T) => {
    dirty.current = true;
    setter(value);
  };
  const length = statement.trim().length;

  return (
    <section aria-labelledby={`${id}-innovation`} className="space-y-3 rounded-md border border-brand-gold/40 bg-brand-gold/5 p-3">
      <div className="space-y-1">
        <h4 id={`${id}-innovation`} className="text-sm font-semibold">
          Babcock innovation
        </h4>
        <p className="text-xs text-muted-foreground">
          Babcock courses make up the programme&apos;s 30%, and each shows its innovation. Choose at least one kind, and say in two to four
          sentences what is new in the course and what a student can do after it that the national core doesn&apos;t give.
        </p>
      </div>

      {link ? (
        <p className="text-sm">
          Linked to the national course <span className="font-medium">{link}</span>:{" "}
          {confirmedAt ? "confirmed by DAP, so it counts as national." : "waiting for DAP to confirm at vetting."}
        </p>
      ) : (
        <>
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={readOnly}>
            <legend className="sr-only">Kinds of innovation</legend>
            {INNOVATION_TYPES.map((type) => {
              const checkboxId = `${id}-${type.key}`;
              return (
                <div key={type.key} className="flex items-start gap-2">
                  <Checkbox
                    id={checkboxId}
                    checked={types.includes(type.key)}
                    disabled={readOnly}
                    onCheckedChange={(checked) =>
                      change(setTypes)(checked ? [...types, type.key] : types.filter((item) => item !== type.key))
                    }
                  />
                  <Label htmlFor={checkboxId} className="text-sm font-normal leading-snug">
                    {type.label}
                  </Label>
                </div>
              );
            })}
          </fieldset>
          <div className="space-y-1">
            <Label htmlFor={`${id}-statement`} className="text-xs">
              What is innovative about {course.code}
            </Label>
            <Textarea
              id={`${id}-statement`}
              rows={3}
              maxLength={INNOVATION_STATEMENT.max}
              disabled={readOnly}
              value={statement}
              onChange={(event) => change(setStatement)(event.target.value)}
              placeholder="What is new in this course, and what a student can do after it that the national core doesn't give"
            />
            <p className={`text-xs ${length > 0 && length < INNOVATION_STATEMENT.min ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>
              {length} characters (at least {INNOVATION_STATEMENT.min})
            </p>
          </div>
        </>
      )}

      {linkOptions.length > 0 && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-link`} className="text-xs">
            Or, if this course teaches a national (CCMAS) course under a Babcock code
          </Label>
          <Select value={link ?? NONE} disabled={readOnly} onValueChange={(value) => change(setLink)(value === NONE ? null : value)}>
            <SelectTrigger id={`${id}-link`} className="h-8 w-full sm:w-96">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>It&apos;s a Babcock course</SelectItem>
              {linkOptions.map((item) => (
                <SelectItem key={item.code} value={item.code}>
                  Teaches {item.code} {item.title} ({item.units} credits)
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {saveState !== "idle" && (
        <p className="text-xs text-muted-foreground" role="status">
          {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Couldn't save. Check your connection and try again."}
        </p>
      )}
    </section>
  );
}
