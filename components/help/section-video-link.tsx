"use client";

/**
 * Task H5: "Watch the 1-minute guide" beside a section's title, once DAP has
 * recorded the section's video. Opens in a new tab so the draft stays open.
 */
import { PlayCircle } from "lucide-react";
import { sectionVideo } from "@/lib/help/section-videos";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";

export function SectionVideoLink({ section }: { section: string }) {
  const video = sectionVideo(section);
  if (!video) return null;
  return (
    <a
      href={video.url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm font-medium text-primary hover:bg-muted"
      aria-label={`${video.label} for ${SECTION_TITLES[section] ?? section} (opens in a new tab)`}
    >
      <PlayCircle className="size-4" aria-hidden="true" />
      {video.label}
    </a>
  );
}
