/**
 * How to take a photo that passes (DAP, December 3, 2026): passport-style
 * rules, modelled on those US embassies use for visa photos, in plain words.
 * The first three are measured on upload (lib/images/photo-rules.ts) and a
 * photo that misses one is refused with the reason; the AI review judges the
 * rest.
 */
import Image from "next/image";
import { Camera, CheckCircle2, ShieldCheck, XCircle } from "lucide-react";
import { PHOTO_MIN_SIDE } from "@/lib/images/photo-limits";

type PhotoUploadGuidanceProps = {
  compact?: boolean;
};

/** Measured on upload: a photo that misses one is refused. */
const CHECKED = [
  { title: "White background", text: "A plain white wall or a white sheet behind you. No patterns, furniture, plants, doors or other people." },
  { title: "Upright or square", text: "Hold the phone upright. A sideways (landscape) photo is refused." },
  { title: "Sharp and full size", text: `At least ${PHOTO_MIN_SIDE} by ${PHOTO_MIN_SIDE} pixels: upload the original photo, not a screenshot or a WhatsApp copy.` },
];

/** Judged by the review. */
const LOOKED_AT = [
  { title: "Face the camera", text: "Head straight, both eyes open, a neutral expression or a natural smile." },
  { title: "Head and upper body", text: "Your head and upper body fill most of the photo, centred, as in the examples." },
  { title: "Even light", text: "No shadows on your face or on the wall behind you, and no flash glare." },
  { title: "Nothing covering the face", text: "Clear glasses are fine if your eyes show, with no tint or glare. No hats or caps; a religious or medical head covering is fine if your whole face shows." },
  { title: "Recent and unedited", text: "Taken in the last six months. No filters, beauty edits, stickers or text." },
  { title: "Professional clothing", text: "Everyday professional wear. Avoid an all-white top, which disappears into the background." },
];

export function PhotoUploadGuidance({ compact = false }: PhotoUploadGuidanceProps) {
  return (
    <section aria-label="How to take a photo that passes" className="space-y-3 rounded-lg border bg-muted/30 p-4 text-sm">
      <div className="space-y-1">
        <h4 className="font-semibold">A passport-style photo, on a white background</h4>
        <p className="text-xs text-muted-foreground">
          The bulletin uses the same kind of photo an embassy asks for. The quickest way: stand about a metre in front of a white
          wall, in daylight facing a window, and ask someone to take the photo at your eye level.
        </p>
      </div>

      <div className="space-y-1.5">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <ShieldCheck className="size-4 text-emerald-600" aria-hidden="true" />
          Checked automatically: a photo that misses one of these is refused, with the reason
        </p>
        <ol className="grid gap-2 sm:grid-cols-3">
          {CHECKED.map((rule, index) => (
            <li key={rule.title} className="rounded-md border bg-background p-2 text-xs">
              <span className="font-semibold">
                {index + 1}. {rule.title}
              </span>
              <span className="mt-0.5 block text-muted-foreground">{rule.text}</span>
            </li>
          ))}
        </ol>
      </div>

      {!compact && (
        <>
          <div className="space-y-1.5">
            <p className="flex items-center gap-1.5 text-xs font-semibold">
              <Camera className="size-4" aria-hidden="true" />
              Also looked at before the photo is accepted
            </p>
            <ol className="grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-2" start={CHECKED.length + 1}>
              {LOOKED_AT.map((rule, index) => (
                <li key={rule.title} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>
                    <span className="font-medium">
                      {CHECKED.length + index + 1}. {rule.title}:
                    </span>{" "}
                    <span className="text-muted-foreground">{rule.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <PhotoExamples />
        </>
      )}

      <p className="text-xs text-muted-foreground">JPG, PNG or WEBP, up to 4 MB. The photo is resized and stored as a JPG.</p>
    </section>
  );
}

/**
 * Real photos as examples (DAP, December 3, 2026): two that pass and four that
 * are refused, each with the reason the automatic check gives.
 */
const EXAMPLES = [
  { file: "passes-1", passes: true, width: 216, height: 240, note: "White background, facing the camera, even light." },
  { file: "passes-2", passes: true, width: 240, height: 232, note: "White background, head and shoulders, centred." },
  { file: "refused-blinds", passes: false, width: 216, height: 240, note: "Office blinds and a window behind: the background isn't white." },
  { file: "refused-selfie", passes: false, width: 240, height: 180, note: "A sideways selfie with a sign behind." },
  { file: "refused-doorway", passes: false, width: 240, height: 180, note: "Sideways, standing at a door, with a sign behind." },
  { file: "refused-night", passes: false, width: 180, height: 240, note: "A night photo with a building behind: the background isn't white." },
] as const;

function PhotoExamples() {
  return (
    <div className="space-y-2" aria-label="Photo examples">
      <p className="text-xs font-semibold">Examples</p>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {EXAMPLES.map((example) => (
          <li
            key={example.file}
            className={
              example.passes
                ? "space-y-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 p-2 dark:border-emerald-900 dark:bg-emerald-950/20"
                : "space-y-1.5 rounded-md border border-red-200 bg-red-50/70 p-2 dark:border-red-900 dark:bg-red-950/20"
            }
          >
            <div className="flex h-28 items-center justify-center overflow-hidden rounded bg-muted">
              <Image
                src={`/photo-examples/${example.file}.jpg`}
                alt={example.passes ? `A photo that passes: ${example.note}` : `A photo that is refused: ${example.note}`}
                width={example.width}
                height={example.height}
                className="h-full w-auto object-contain"
              />
            </div>
            <p className="text-xs">
              <span
                className={
                  example.passes
                    ? "flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400"
                    : "flex items-center gap-1 font-semibold text-red-700 dark:text-red-400"
                }
              >
                {example.passes ? <CheckCircle2 className="size-3.5" aria-hidden="true" /> : <XCircle className="size-3.5" aria-hidden="true" />}
                {example.passes ? "Passes" : "Refused"}
              </span>
              {example.note}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
