import { Children, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The programme page's right-hand rail (site restructure, Stage 4): the
 * programme's deadline and readiness first, then its notices and each role's
 * own tools, beside the editor instead of stacked above it. When the page is
 * too narrow for three columns, the same rail sits above the editor.
 */
export function ProgrammeRail({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <aside aria-label="Deadline, checks and notices" className={cn("space-y-4", className)}>
      {children}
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
