"use client";

import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type ColumnPreferences, ColumnToggleMenu } from "@/components/shared/column-toggle";

/**
 * The bar above every table: search on the left, filters next to it,
 * and actions (bulk upload, add, export) on the right. Same place on every page.
 */
export function TableToolbar({
  search,
  onSearchChange,
  searchPlaceholder = "Search...",
  filters,
  actions,
  columns,
  className,
}: {
  search?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  /** The table's column choices: a Columns menu at the right (December 2, 2026). */
  columns?: ColumnPreferences;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between",
        className,
      )}
    >
      <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {onSearchChange && (
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search ?? ""}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="bg-card pl-8 pr-8"
            />
            {search && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-0.5 top-1/2 size-7 -translate-y-1/2"
                onClick={() => onSearchChange("")}
                aria-label="Clear search"
              >
                <X className="size-3.5" />
              </Button>
            )}
          </div>
        )}
        {filters}
      </div>
      {(actions || columns) && (
        <div className="flex flex-wrap items-center gap-2">
          {columns && <ColumnToggleMenu preferences={columns} />}
          {actions}
        </div>
      )}
    </div>
  );
}

/** White rounded container that holds a table. */
export function TableCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    // Q2: "@container" lets a table show or hide columns by its own width,
    // so the side menu being open doesn't push a column off the edge.
    <div className={cn("@container overflow-hidden rounded-lg border bg-card", className)}>
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}
