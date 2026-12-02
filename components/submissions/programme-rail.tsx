"use client";

import { Children, useId, type ReactNode } from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The programme page's right-hand rail (site restructure, Stage 4): the
 * programme's deadline and readiness first, then its notices and each role's
 * own tools, beside the editor instead of stacked above it. When the page is
 * too narrow for three columns, the same rail sits above the editor.
 *
 * The rail can be tucked away. Its contents stay mounted while hidden, so a
 * half-filled vetting checklist is not lost.
 */
export function ProgrammeRail({
  children,
  className,
  open,
  onToggle,
}: {
  children: ReactNode;
  className?: string;
  open: boolean;
  onToggle: () => void;
}) {
  const contentId = useId();
  return (
    <aside aria-label="Deadline, checks and notices" className={cn("space-y-3", className)}>
      <div className={cn("flex", open ? "justify-end" : "justify-start")}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
          aria-expanded={open}
          aria-controls={contentId}
          title={open ? "Hide this panel to give the section more room" : "Show the deadline, checks and notices"}
          onClick={onToggle}
        >
          {open ? <PanelRightClose className="size-4" aria-hidden="true" /> : <PanelRightOpen className="size-4" aria-hidden="true" />}
          {/* Tucked away beside the editor, only the icon shows; above the editor, the words too. */}
          <span className={open ? undefined : "@min-[70rem]:sr-only"}>{open ? "Hide panel" : "Show deadline, checks and notices"}</span>
        </Button>
      </div>
      <div id={contentId} hidden={!open} className="space-y-4">
        {children}
      </div>
    </aside>
  );
}

/**
 * One group in the rail. `title` is shown as its heading; `label` names an
 * untitled group for screen readers. A group whose children are all left out
 * (false, null or undefined) is not shown at all, heading included.
 */
export function RailGroup({ title, label, children }: { title?: string; label?: string; children: ReactNode }) {
  if (Children.toArray(children).length === 0) return null;
  const headingId = title ? `rail-${title.toLowerCase().replace(/[^a-z]+/g, "-")}` : undefined;
  return (
    <section aria-labelledby={headingId} aria-label={title ? undefined : label} className="space-y-2">
      {title && (
        <h2 id={headingId} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}

/** Sections whose editor is a wide table: there the rail starts tucked away. */
export const WIDE_TABLE_SECTIONS = new Set(["staff", "courses"]);

export type RailPreferences = { normal: boolean; wide: boolean };
const RAIL_STORAGE_KEY = "abrs-programme-rail";
const RAIL_DEFAULTS: RailPreferences = { normal: true, wide: false };

/** The person's last choice in this browser, for the wide-table sections and for the others. */
export function readRailPreferences(): RailPreferences {
  if (typeof window === "undefined") return RAIL_DEFAULTS;
  try {
    const saved = JSON.parse(window.localStorage.getItem(RAIL_STORAGE_KEY) ?? "null") as Partial<RailPreferences> | null;
    return {
      normal: typeof saved?.normal === "boolean" ? saved.normal : RAIL_DEFAULTS.normal,
      wide: typeof saved?.wide === "boolean" ? saved.wide : RAIL_DEFAULTS.wide,
    };
  } catch {
    return RAIL_DEFAULTS;
  }
}

export function saveRailPreferences(preferences: RailPreferences) {
  try {
    window.localStorage.setItem(RAIL_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Private windows and blocked storage: the choice lasts for this visit only.
  }
}
