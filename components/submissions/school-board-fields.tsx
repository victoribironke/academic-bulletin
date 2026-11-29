"use client";

/**
 * Task D6: the School Board meeting behind a Dean's approval. The minute
 * reference uses the dialog's evidence box; this adds the meeting date and,
 * optionally, the minutes as a PDF (uploaded as soon as it is chosen).
 */
import { useState } from "react";
import { FileText, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TRY_AGAIN } from "@/lib/messages";

export type UploadedMinutes = { key: string; name: string };

export function SchoolBoardFields({
  submissionId,
  meetingDate,
  onMeetingDate,
  minutes,
  onMinutes,
  today,
}: {
  submissionId: string;
  meetingDate: string;
  onMeetingDate: (value: string) => void;
  minutes: UploadedMinutes | null;
  onMinutes: (value: UploadedMinutes | null) => void;
  /** Today as YYYY-MM-DD, the latest date allowed. */
  today: string;
}) {
  const [uploading, setUploading] = useState(false);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.type && file.type !== "application/pdf") {
      toast.error("Choose the minutes as a PDF file.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("The minutes are larger than 10 MB. Upload a smaller PDF.");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/submissions/${submissionId}/school-board-minutes`, { method: "POST", body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Couldn't upload the minutes", { description: body.error ?? TRY_AGAIN });
        return;
      }
      onMinutes({ key: body.minutesFileKey, name: body.name || file.name });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="school-board-date">School Board meeting date *</Label>
        <Input id="school-board-date" type="date" max={today} value={meetingDate} onChange={(event) => onMeetingDate(event.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="school-board-minutes">Minutes (PDF, optional)</Label>
        {minutes ? (
          <p className="flex items-center gap-2 text-sm">
            <FileText className="size-4" aria-hidden="true" />
            <span className="truncate">{minutes.name}</span>
            <Button type="button" variant="ghost" size="sm" className="h-6 px-1" aria-label="Remove the minutes" onClick={() => onMinutes(null)}>
              <X className="size-4" />
            </Button>
          </p>
        ) : (
          <div className="flex items-center gap-2">
            <Input
              id="school-board-minutes"
              type="file"
              accept="application/pdf"
              disabled={uploading}
              onChange={(event) => void upload(event.target.files?.[0])}
            />
            {uploading && <Loader2 className="size-4 animate-spin" aria-label="Uploading" />}
          </div>
        )}
        <p className="text-xs text-muted-foreground">Up to 10 MB. Whoever can see this programme can read them.</p>
      </div>
    </div>
  );
}
