"use client";

/**
 * Saves course descriptions as a person types (user-friendliness review,
 * December 2026), one request at a time for each course. A course counts as
 * unsaved while its text differs from what the server last took, so typing
 * during a save is saved next. A failed save is tried again every 15 seconds
 * and when the connection returns; a refused one waits for a change, with
 * the server's reason. Unsaved text stays on the device until it saves.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SaveState } from "@/components/shared/save-status";
import { useOnline } from "@/hooks/use-online";
import {
  type DescriptionSaveResult,
  type DescriptionText,
  descriptionPrint,
  deviceCopyKey,
  removeDeviceCopy,
  sendDescription,
  writeDeviceCopy,
} from "@/lib/courses/description-save";

const TYPING_PAUSE_MS = 3_000;
const RETRY_MS = 15_000;

type SaveProblem = { message: string; retry: boolean; print: string };
type Texts = Record<string, DescriptionText>;

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
};

export function useDescriptionSaves({
  userId,
  enabled,
  texts,
  initialSaved,
  onSaved,
}: {
  userId: string | null;
  /** False while the person may only read. */
  enabled: boolean;
  texts: Texts;
  /** What the server had when the page opened, where it is known at once. */
  initialSaved?: Record<string, string>;
  /** `current` is false when the person typed more while it was saving. */
  onSaved?: (courseId: string, saved: Record<string, unknown> | null, current: boolean) => void;
}) {
  const online = useOnline();
  const [savedPrints, setSavedPrints] = useState<Record<string, string>>(initialSaved ?? {});
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [problems, setProblems] = useState<Record<string, SaveProblem>>({});
  const [savedAt, setSavedAt] = useState<Record<string, Date>>({});

  const dirty = useMemo(
    () =>
      new Set(
        Object.keys(texts).filter((id) => savedPrints[id] !== undefined && savedPrints[id] !== descriptionPrint(texts[id])),
      ),
    [texts, savedPrints],
  );

  // What the saves read after waiting for the network: always the latest.
  const latest = useRef({ texts, dirty, enabled, userId, onSaved });
  useEffect(() => {
    latest.current = { texts, dirty, enabled, userId, onSaved };
  });
  const savedPrintsRef = useRef(savedPrints);
  const inFlight = useRef(new Map<string, Promise<DescriptionSaveResult>>());
  const saveCount = useRef(0);
  const lastSave = useRef(new Map<string, number>());

  const markSaved = useCallback((prints: Record<string, string>) => {
    savedPrintsRef.current = { ...savedPrintsRef.current, ...prints };
    setSavedPrints(savedPrintsRef.current);
  }, []);

  const save = useCallback(
    async (courseId: string, options: { force?: boolean } = {}): Promise<DescriptionSaveResult> => {
      let waited: DescriptionSaveResult | undefined;
      while (inFlight.current.has(courseId)) waited = await inFlight.current.get(courseId);
      // The save just ahead failed: the retry below, or a change, sends it again.
      if (waited && !waited.ok && !options.force) return waited;
      const text = latest.current.texts[courseId];
      if (!text) return { ok: true, saved: null };
      const print = descriptionPrint(text);
      if (!options.force && savedPrintsRef.current[courseId] === print) return { ok: true, saved: null };

      const request = sendDescription(courseId, text);
      inFlight.current.set(courseId, request);
      setSaving((current) => new Set(current).add(courseId));
      const result = await request;
      inFlight.current.delete(courseId);
      setSaving((current) => {
        const next = new Set(current);
        next.delete(courseId);
        return next;
      });

      if (!result.ok) {
        setProblems((current) => ({ ...current, [courseId]: { message: result.message, retry: result.retry, print } }));
        return result;
      }
      saveCount.current += 1;
      lastSave.current.set(courseId, saveCount.current);
      markSaved({ [courseId]: print });
      setProblems((current) => without(current, courseId));
      setSavedAt((current) => ({ ...current, [courseId]: new Date() }));
      const now = latest.current.texts[courseId];
      const current = !now || descriptionPrint(now) === print;
      if (current && latest.current.userId) removeDeviceCopy(deviceCopyKey(latest.current.userId, courseId));
      latest.current.onSaved?.(courseId, result.saved, current);
      return result;
    },
    [markSaved],
  );

  // Saves three seconds after the last change; tries a failed one again later.
  useEffect(() => {
    if (!enabled || !online) return;
    const due = [...dirty].filter((id) => {
      const problem = problems[id];
      return !problem || problem.retry || problem.print !== descriptionPrint(texts[id]);
    });
    if (due.length === 0) return;
    const allFailed = due.every((id) => problems[id]?.print === descriptionPrint(texts[id]));
    const timer = window.setTimeout(
      () => {
        void (async () => {
          for (const id of due) await save(id);
        })();
      },
      allFailed ? RETRY_MS : TYPING_PAUSE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [dirty, texts, problems, enabled, online, save]);

  // Back online: what failed for want of a connection goes at once.
  useEffect(() => {
    const retry = () =>
      setProblems((current) => Object.fromEntries(Object.entries(current).filter(([, problem]) => !problem.retry)));
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);

  // The copy on this device, for as long as the text is unsaved.
  const kept = useRef(new Set<string>());
  useEffect(() => {
    if (!userId) return;
    if (enabled) {
      for (const id of dirty) {
        const copy = { text: texts[id], base: savedPrints[id], at: new Date().toISOString() };
        if (writeDeviceCopy(deviceCopyKey(userId, id), copy)) kept.current.add(id);
      }
    }
    for (const id of [...kept.current]) {
      if (dirty.has(id)) continue;
      removeDeviceCopy(deviceCopyKey(userId, id));
      kept.current.delete(id);
    }
  }, [dirty, texts, savedPrints, enabled, userId]);

  const unsaved = enabled && dirty.size > 0;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // Moving to another page of the site sends what is left at once.
  useEffect(
    () => () => {
      const { enabled: canSave, dirty: left } = latest.current;
      if (canSave) for (const id of left) void save(id);
    },
    [save],
  );

  /** The problem with a course's text as it is now, if its last save failed. */
  const problemFor = (courseId: string): SaveProblem | null => {
    const problem = problems[courseId];
    return problem && texts[courseId] && problem.print === descriptionPrint(texts[courseId]) ? problem : null;
  };

  const stateFor = (courseId: string): SaveState => {
    if (!enabled) return "idle";
    if (saving.has(courseId)) return "saving";
    if (dirty.has(courseId) && !online) return "offline";
    if (problemFor(courseId)) return "error";
    if (dirty.has(courseId)) return "pending";
    return savedAt[courseId] ? "saved" : "idle";
  };

  /** One state for everything on the page, worst first. */
  const overall = (): SaveState => {
    const states = Object.keys(texts).map(stateFor);
    return (["offline", "error", "saving", "pending", "saved"] as const).find((state) => states.includes(state)) ?? "idle";
  };

  // For a refresh from the server: text it must not replace.
  const mark = useCallback(() => saveCount.current, []);
  const keepLocal = useCallback((courseId: string, since: number) => {
    const text = latest.current.texts[courseId];
    const saved = savedPrintsRef.current[courseId];
    if (!text || saved === undefined) return false;
    return (
      inFlight.current.has(courseId) ||
      (lastSave.current.get(courseId) ?? 0) > since ||
      descriptionPrint(text) !== saved
    );
  }, []);
  const lastSavedPrint = useCallback((courseId: string): string | undefined => savedPrintsRef.current[courseId], []);

  const times = Object.values(savedAt);
  return {
    dirty,
    saving,
    save,
    markSaved,
    mark,
    keepLocal,
    lastSavedPrint,
    stateFor,
    problemFor,
    overall,
    savedAtFor: (courseId: string) => savedAt[courseId] ?? null,
    lastSavedAt: times.length ? new Date(Math.max(...times.map((time) => time.getTime()))) : null,
  };
}
