"use client";

/**
 * Task D7: the revision items a Dean returns a programme with. Each names a
 * section and a field and says what should change; the Head of Department
 * works through them and marks each one done.
 */
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";

export type RevisionItemDraft = { section: string; field: string; note: string };

export const blankRevisionItem = (section = "overview"): RevisionItemDraft => ({ section, field: "", note: "" });

/** Every item names its field and says what should change. */
export function revisionItemsReady(items: RevisionItemDraft[]): boolean {
  return items.length > 0 && items.every((item) => item.section && item.field.trim() && item.note.trim().length >= 5);
}

export function RevisionItemsEditor({
  idPrefix,
  items,
  onChange,
  disabled,
}: {
  idPrefix: string;
  items: RevisionItemDraft[];
  onChange: (items: RevisionItemDraft[]) => void;
  disabled?: boolean;
}) {
  const update = (index: number, patch: Partial<RevisionItemDraft>) =>
    onChange(items.map((item, at) => (at === index ? { ...item, ...patch } : item)));
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-sm font-medium">Revision items *</legend>
      <p className="text-xs text-muted-foreground">One item for each change, with the section and the field it is about.</p>
      <ol className="space-y-2">
        {items.map((item, index) => (
          <li key={index} className="space-y-2 rounded-md border p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">Item {index + 1}</span>
              {items.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1"
                  aria-label={`Remove revision item ${index + 1}`}
                  onClick={() => onChange(items.filter((_, at) => at !== index))}
                >
                  <X className="size-4" />
                </Button>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor={`${idPrefix}-section-${index}`} className="text-xs">
                  Section
                </Label>
                <Select value={item.section} onValueChange={(value) => update(index, { section: value })}>
                  <SelectTrigger id={`${idPrefix}-section-${index}`} className="h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(SECTION_TITLES).map(([key, title]) => (
                      <SelectItem key={key} value={key}>
                        {title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${idPrefix}-field-${index}`} className="text-xs">
                  Field
                </Label>
                <Input
                  id={`${idPrefix}-field-${index}`}
                  className="h-8"
                  maxLength={120}
                  value={item.field}
                  placeholder="e.g. Mission, or COS 201 outcomes"
                  onChange={(event) => update(index, { field: event.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${idPrefix}-note-${index}`} className="text-xs">
                What should change
              </Label>
              <Textarea
                id={`${idPrefix}-note-${index}`}
                rows={2}
                maxLength={1000}
                value={item.note}
                onChange={(event) => update(index, { note: event.target.value })}
              />
            </div>
          </li>
        ))}
      </ol>
      {items.length < 30 && (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...items, blankRevisionItem(items.at(-1)?.section)])}>
          <Plus className="size-4" /> Add an item
        </Button>
      )}
    </fieldset>
  );
}
