"use client";

/**
 * Show or hide a table's columns (DAP, December 2, 2026). A Columns menu sits
 * in the table's toolbar; each person's choice is remembered on their device,
 * per table. Columns a table can't do without (its name, its actions) can't
 * be hidden.
 *
 * Two ways in:
 * - a table that builds its columns from a list (DynamicTable) leaves the
 *   hidden ones out itself;
 * - any other table lists its columns in order and gets a style that hides
 *   the hidden ones by position, so its cells need no change. Rows with a
 *   cell spanning columns (an empty state, an expanded row) are left whole.
 */
import { useCallback, useMemo, useState } from "react";
import { Columns3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type ToggleColumn = {
  key: string;
  label: string;
  /** Always shown: the menu doesn't offer it. */
  required?: boolean;
  /** Hidden until the person shows it. */
  defaultHidden?: boolean;
};

const STORAGE_PREFIX = "abrs-columns:";

function readHidden(tableKey: string): string[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + tableKey);
    const value = raw ? JSON.parse(raw) : null;
    return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
  } catch {
    return null;
  }
}

function saveHidden(tableKey: string, hidden: string[]) {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + tableKey, JSON.stringify(hidden));
  } catch {
    // A private window or blocked storage: the choice lasts until the page closes.
  }
}

export type ColumnPreferences = {
  columns: ToggleColumn[];
  hidden: Set<string>;
  isVisible: (key: string) => boolean;
  setVisible: (key: string, visible: boolean) => void;
  showAll: () => void;
};

/** The person's hidden columns for this table, remembered on the device. */
export function useColumnPreferences(tableKey: string, columns: ToggleColumn[]): ColumnPreferences {
  // Tables show after their rows load in the browser, so the saved choice is read at once.
  const [hiddenList, setHiddenList] = useState<string[]>(
    () => readHidden(tableKey) ?? columns.filter((column) => column.defaultHidden && !column.required).map((column) => column.key),
  );
  const required = useMemo(() => new Set(columns.filter((column) => column.required).map((column) => column.key)), [columns]);
  const hidden = useMemo(() => new Set(hiddenList.filter((key) => !required.has(key))), [hiddenList, required]);
  const setVisible = useCallback(
    (key: string, visible: boolean) => {
      setHiddenList((current) => {
        const next = visible ? current.filter((item) => item !== key) : [...new Set([...current, key])];
        saveHidden(tableKey, next);
        return next;
      });
    },
    [tableKey],
  );
  const showAll = useCallback(() => {
    setHiddenList([]);
    saveHidden(tableKey, []);
  }, [tableKey]);
  return { columns, hidden, isVisible: (key) => !hidden.has(key), setVisible, showAll };
}

/** The Columns menu for a table's toolbar. */
export function ColumnToggleMenu({ preferences, className }: { preferences: ColumnPreferences; className?: string }) {
  const optional = preferences.columns.filter((column) => !column.required && column.label);
  if (optional.length === 0) return null;
  const hiddenCount = optional.filter((column) => preferences.hidden.has(column.key)).length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" className={className}>
          <Columns3 className="mr-1.5 size-4" aria-hidden="true" />
          Columns{hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ""}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Show columns</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {optional.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.key}
            checked={!preferences.hidden.has(column.key)}
            onCheckedChange={(checked) => preferences.setVisible(column.key, checked === true)}
            onSelect={(event) => event.preventDefault()}
          >
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
        {hiddenCount > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => preferences.showAll()}>Show every column</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The CSS that hides a table's hidden columns by position, for <Table data-columns={tableKey}>. */
export function hiddenColumnsCss(tableKey: string, preferences: ColumnPreferences): string {
  const safeKey = tableKey.replace(/[^a-z0-9-]/gi, "");
  return preferences.columns
    .map((column, index) => (preferences.hidden.has(column.key) ? index + 1 : null))
    .filter((position): position is number => position !== null)
    .map((position) => `[data-columns="${safeKey}"] tr:not(:has(> [colspan])) > :nth-child(${position}){display:none}`)
    .join("");
}

/** Renders the hiding style; put it next to the table. */
export function HiddenColumnsStyle({ tableKey, preferences }: { tableKey: string; preferences: ColumnPreferences }) {
  const css = hiddenColumnsCss(tableKey, preferences);
  return css ? <style>{css}</style> : null;
}
