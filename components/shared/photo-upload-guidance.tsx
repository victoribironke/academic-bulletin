/**
 * How to take a photo that passes (DAP, December 3, 2026): passport-style
 * rules, modelled on those US embassies use for visa photos, in plain words.
 * The first three are measured on upload (lib/images/photo-rules.ts) and a
 * photo that misses one is refused with the reason; the AI review judges the
 * rest.
 */
import { Camera, CheckCircle2, ShieldCheck, UserRound, XCircle } from "lucide-react";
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
  { title: "Head and shoulders", text: "Your head and the top of your shoulders fill most of the photo, centred." },
  { title: "Even light", text: "No shadows on your face or on the wall behind you, and no flash glare." },
  { title: "Nothing covering the face", text: "No glasses or hats. A religious or medical head covering is fine if your whole face shows." },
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

          <div className="grid gap-3 sm:grid-cols-2" aria-label="Photo examples">
            <div className="flex items-center gap-3 rounded-md border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-900 dark:bg-emerald-950/20">
              <div className="flex h-20 w-16 shrink-0 items-end justify-center overflow-hidden rounded border border-emerald-300 bg-white">
                <UserRound className="size-14 translate-y-1 text-slate-700" strokeWidth={1.5} aria-hidden="true" />
              </div>
              <p className="text-xs">
                <span className="flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="size-4" aria-hidden="true" /> Passes
                </span>
                One person, upright, white background, head and shoulders centred, even light.
              </p>
            </div>
            <div className="flex items-center gap-3 rounded-md border border-red-200 bg-red-50/70 p-3 dark:border-red-900 dark:bg-red-950/20">
              <div className="flex h-20 w-16 shrink-0 items-end justify-center overflow-hidden rounded border border-red-300 bg-sky-300">
                <UserRound className="size-14 translate-y-1 text-slate-700" strokeWidth={1.5} aria-hidden="true" />
              </div>
              <p className="text-xs">
                <span className="flex items-center gap-1 font-semibold text-red-700 dark:text-red-400">
                  <XCircle className="size-4" aria-hidden="true" /> Refused
                </span>
                A coloured or busy background, a sideways photo, a selfie at arm&apos;s length, sunglasses, a group or a screenshot.
              </p>
            </div>
          </div>
        </>
      )}

      <p className="text-xs text-muted-foreground">JPG, PNG or WEBP, up to 4 MB. The photo is resized and stored as a JPG.</p>
    </section>
  );
}
