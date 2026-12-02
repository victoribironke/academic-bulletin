"use client";

import { useEffect, useState } from "react";

/** The active review cycle's name and Course Catalogue sign-off, fetched once per page load and shared. */
export type ActiveCycle = { name: string; catalogueSignedOffAt: string | null };

let pending: Promise<ActiveCycle | null> | null = null;

function loadActiveCycle(): Promise<ActiveCycle | null> {
  pending ??= fetch("/api/cycles")
    .then((res) => (res.ok ? res.json() : []))
    .then((cycles: Array<{ name: string; isActive: boolean; registrySignedOffAt?: string | null }>) => {
      const active = cycles.find((cycle) => cycle.isActive);
      return active ? { name: active.name, catalogueSignedOffAt: active.registrySignedOffAt ?? null } : null;
    })
    .catch(() => {
      pending = null;
      return null;
    });
  return pending;
}

export function useActiveCycle(): ActiveCycle | null {
  const [cycle, setCycle] = useState<ActiveCycle | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadActiveCycle().then((value) => {
      if (!cancelled) setCycle(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return cycle;
}
