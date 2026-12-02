"use client";

/**
 * Decision 6 (December 2, 2026): early advice from Academic Planning, shown
 * quietly to the department on the section it is about. No email, no
 * deadline, nothing blocked; it disappears once DAP settles it.
 */
import { useEffect, useState } from "react";
import { Lightbulb } from "lucide-react";
import { formatDate } from "@/lib/dates/format";

type Advice = { id: string; section: string | null; sectionLabel: string; note: string; author: string | null; createdAt: string };

export function EarlyAdviceNotes({ submissionId, section }: { submissionId: string; section: string | null }) {
  const [advice, setAdvice] = useState<Advice[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/submissions/${submissionId}/early-advice`)
      .then((res) => (res.ok ? res.json() : { advice: [] }))
      .then((body: { advice: Advice[] }) => {
        if (!cancelled) setAdvice(body.advice ?? []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [submissionId]);
  const here = advice.filter((item) => item.section === null || item.section === section);
  if (here.length === 0) return null;
  return (
    <aside aria-label="Early advice from Academic Planning" className="space-y-2 rounded-md border border-primary/20 bg-primary/5 p-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Lightbulb className="size-4 text-primary" aria-hidden="true" /> Early advice from Academic Planning
      </p>
      <ul className="space-y-1.5">
        {here.map((item) => (
          <li key={item.id} className="text-sm">
            <p className="whitespace-pre-wrap">{item.note}</p>
            <p className="text-xs text-muted-foreground">
              {item.sectionLabel} · {item.author ?? "Academic Planning"}, {formatDate(item.createdAt)}. Nothing to send back: it&apos;s advice for your drafting.
            </p>
          </li>
        ))}
      </ul>
    </aside>
  );
}
