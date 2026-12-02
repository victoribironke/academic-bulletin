"use client";

import { useEffect, useState } from "react";
import type { NationalList } from "@/lib/checks/national-share";

/** A programme's national (CCMAS) list and SIWES semester, fetched once per page load and shared. */
export type NationalInfo = { national: NationalList; siwes: { level: number; semester: 2 } | null; duration: number | null };

const pending = new Map<string, Promise<NationalInfo | null>>();

export function useNationalList(submissionId: string): NationalInfo | null {
  const [info, setInfo] = useState<NationalInfo | null>(null);
  useEffect(() => {
    let cancelled = false;
    let request = pending.get(submissionId);
    if (!request) {
      request = fetch(`/api/submissions/${submissionId}/national`)
        .then((res) => (res.ok ? (res.json() as Promise<NationalInfo>) : null))
        .catch(() => null);
      pending.set(submissionId, request);
    }
    void request.then((value) => {
      if (!cancelled) setInfo(value);
    });
    return () => {
      cancelled = true;
    };
  }, [submissionId]);
  return info;
}
