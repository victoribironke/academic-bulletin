"use client";

/**
 * Oversight on the Super Administrator's Home (site restructure, Stage 2,
 * December 2, 2026): what needs them today, where today sits in the ten
 * phases, and a tile per area of the cycle that opens its detail.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { Oversight, SignalState } from "@/lib/oversight/oversight";
import { cn } from "@/lib/utils";

const STATE_WORDS: Record<SignalState, string | null> = { ok: "Clear", watch: "Watch", act: "Act", info: null };
const STATE_STYLES: Record<SignalState, string> = {
  ok: "border-green-600/30 bg-green-600/10 text-green-800 dark:text-green-300",
  watch: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  act: "border-red-600/30 bg-red-600/10 text-red-800 dark:text-red-300",
  info: "",
};

export function OversightPanel() {
  const [data, setData] = useState<Oversight | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/oversight")
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((body: Oversight) => {
        if (!cancelled) setData(body);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) return null;
  if (!data) return <Skeleton className="h-48 w-full" />;
  const current = data.phases.find((phase) => phase.daysLeft !== null && phase.daysLeft >= 0) ?? null;

  return (
    <section aria-labelledby="oversight-title" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="oversight-title" className="text-lg font-semibold tracking-tight">
          Oversight
        </h2>
        <Link href="/control-tower" className="text-sm text-primary hover:underline">
          Full detail in Control Tower
        </Link>
      </div>

      <Card className={cn("gap-3", data.needsYou.length > 0 && "border-brand-gold/60")}>
        <CardHeader>
          <CardTitle className="text-base">Needs you today</CardTitle>
          {data.needsYou.length === 0 && <CardDescription>Nothing needs you today.</CardDescription>}
        </CardHeader>
        {data.needsYou.length > 0 && (
          <CardContent>
            <ul className="divide-y">
              {data.needsYou.map((item) => (
                <li key={item.label}>
                  <Link href={item.href} className="flex items-center justify-between gap-3 py-2 text-sm hover:text-primary">
                    {item.label}
                    <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        )}
      </Card>

      {data.phases.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            {current ? `Today: ${current.name}, ${current.daysLeft} day${current.daysLeft === 1 ? "" : "s"} left` : "The cycle's phases"}
          </p>
          <ol className="grid grid-cols-5 gap-1 sm:grid-cols-10" aria-label="The ten phases">
            {data.phases.map((phase) => {
              const past = phase.daysLeft !== null && phase.daysLeft < 0;
              const now = current?.phase === phase.phase;
              return (
                <li
                  key={phase.phase}
                  title={`${phase.phase}. ${phase.name}${phase.due ? `, due ${phase.due}` : ""}`}
                  className={cn(
                    "rounded px-1.5 py-1 text-center text-[11px] font-medium",
                    now ? "bg-primary text-primary-foreground" : past ? "bg-muted text-muted-foreground line-through" : "border text-muted-foreground",
                  )}
                  aria-current={now ? "step" : undefined}
                >
                  {phase.phase}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {data.signals.map((signal) => (
          <li key={signal.key}>
            <Link href={signal.href} className="block h-full rounded-lg border bg-card p-3 transition-colors hover:border-primary/40">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{signal.label}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{signal.value}</p>
              <p className="text-xs text-muted-foreground">{signal.sub}</p>
              {STATE_WORDS[signal.state] && (
                <span className={cn("mt-2 inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium", STATE_STYLES[signal.state])}>
                  {STATE_WORDS[signal.state]}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
