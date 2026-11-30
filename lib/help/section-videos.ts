/**
 * Task H5: the short video for each section of a draft, recorded by DAP
 * (data/help/section-videos.json). A section shows "Watch the 1-minute
 * guide" only once its video has an https link.
 */
import videos from "@/data/help/section-videos.json";
import { SECTION_TITLES } from "@/lib/submissions/section-titles";

export type SectionVideo = { url: string; seconds: number | null; label: string };

export function sectionVideo(section: string): SectionVideo | null {
  const entry = (videos as Record<string, unknown>)[section];
  if (!entry || typeof entry !== "object") return null;
  const { url, seconds } = entry as Record<string, unknown>;
  if (typeof url !== "string" || !/^https:\/\/\S+$/.test(url.trim())) return null;
  const length = typeof seconds === "number" && seconds > 0 ? seconds : null;
  const minutes = length ? Math.max(1, Math.round(length / 60)) : null;
  return { url: url.trim(), seconds: length, label: minutes ? `Watch the ${minutes}-minute guide` : "Watch the short guide" };
}

/** The sections that should have a video: every section of a draft. */
export const VIDEO_SECTIONS = Object.keys(SECTION_TITLES);
