"use client";

/** The deadline chip's details (components/calendar/countdown.tsx), loaded on first use. */
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CountdownCard, DeadlineChipButton } from "@/components/calendar/countdown";
import type { Countdown } from "@/lib/calendar/countdown";

export function DeadlineChipDetails({ desk }: { desk: Countdown }) {
  return (
    <Popover defaultOpen>
      <PopoverTrigger asChild>
        <DeadlineChipButton desk={desk} />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <CountdownCard countdown={desk} title={`Your deadline: ${desk.label}`} className="border-0" />
      </PopoverContent>
    </Popover>
  );
}
