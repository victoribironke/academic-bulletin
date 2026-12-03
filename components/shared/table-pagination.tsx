"use client";

import { useCallback, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/**
 * "All" as a page size (DAP, December 3, 2026): the whole list on one page.
 * Only for lists already in the browser; the server sends at most 100 a time.
 */
export const ALL_ROWS = 100_000;

const PAGE_SIZE_PREFIX = "abrs-rows:";

/**
 * How many rows a table shows at once, chosen by the person and remembered
 * on their device per table (DAP, December 3, 2026).
 */
export function usePageSize(tableKey: string, initial = 25): [number, (size: number) => void] {
  const [size, setSize] = useState<number>(() => {
    if (typeof window === "undefined") return initial;
    try {
      const saved = Number(window.localStorage.getItem(PAGE_SIZE_PREFIX + tableKey));
      return Number.isFinite(saved) && saved > 0 ? saved : initial;
    } catch {
      return initial;
    }
  });
  const choose = useCallback(
    (next: number) => {
      setSize(next);
      try {
        window.localStorage.setItem(PAGE_SIZE_PREFIX + tableKey, String(next));
      } catch {
        // A private window or blocked storage: the choice lasts until the page closes.
      }
    },
    [tableKey],
  );
  return [size, choose];
}

/** "Showing 26–50 of 312 courses" with Previous / Next, under a table. */
export function TablePagination({
  page,
  pageSize,
  total,
  onPageChange,
  noun = "results",
  className,
  onPageSizeChange,
  pageSizeOptions = [25, 50, 100],
  allowAll = false,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  noun?: string;
  className?: string;
  /** Lets the person choose how many rows show at once (DAP, December 3, 2026). */
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  /** Offer "All" (lists already in the browser only). */
  allowAll?: boolean;
}) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);

  return (
    <div
      className={cn(
        "flex flex-col gap-2 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span>
          {total <= pageSize
            ? `${total} ${noun}`
            : `Showing ${first}–${last} of ${total} ${noun}`}
        </span>
        {onPageSizeChange && total > Math.min(...pageSizeOptions) && (
          <label className="flex items-center gap-2">
            <span>Rows per page</span>
            <Select
              value={String(pageSize)}
              onValueChange={(value) => {
                onPageSizeChange(Number(value));
                onPageChange(1);
              }}
            >
              <SelectTrigger className="h-8 w-[5.5rem] bg-card" aria-label="Rows per page">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    {option}
                  </SelectItem>
                ))}
                {allowAll && <SelectItem value={String(ALL_ROWS)}>All</SelectItem>}
              </SelectContent>
            </Select>
          </label>
        )}
      </div>
      {pageCount > 1 && (
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onPageChange(Math.max(1, page - 1))}
            disabled={page <= 1}
          >
            <ChevronLeft />
            Previous
          </Button>
          <span className="tabular-nums">
            Page {page} of {pageCount}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onPageChange(Math.min(pageCount, page + 1))}
            disabled={page >= pageCount}
          >
            Next
            <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Pages a list that is already in the browser. The page resets to 1 whenever
 * `resetKey` changes (pass the search text and filters), and is clamped if
 * the list shrinks, e.g. after a delete.
 */
export function useClientPagination<T>(
  items: T[],
  resetKey: string,
  pageSize = 25,
) {
  const [state, setState] = useState({ page: 1, resetKey });
  let page = state.resetKey === resetKey ? state.page : 1;
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  if (page > pageCount) page = pageCount;

  return {
    page,
    pageSize,
    total: items.length,
    pageItems: items.slice((page - 1) * pageSize, page * pageSize),
    setPage: (next: number) => setState({ page: next, resetKey }),
  };
}
