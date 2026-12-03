"use client";

/**
 * S3: the draft's deans & hods section, loaded when it opens. Moved from
 * app/(main)/submissions/[id]/page.tsx without changes; the page passes its state.
 */
import type { Dispatch, SetStateAction, RefObject } from "react";
import { PhotoUploadGuidance } from "@/components/shared/photo-upload-guidance";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { StoredPhoto } from "@/components/shared/stored-photo";
import { Camera, Loader2, Trash2 } from "lucide-react";
import { LeaderDetails } from "@/components/submissions/leader-details";
import { Separator } from "@/components/ui/separator";
import type { Leaders } from "@/lib/leaders";
import type { ImageVerificationFeedback, Submission } from "@/lib/submissions/draft-page-types";

export type DeansHodsSectionProps = {
  imageVerificationFeedback: ImageVerificationFeedback | null;
  setImageVerificationFeedback: Dispatch<SetStateAction<ImageVerificationFeedback | null>>;
  deanImageUrl: string;
  /** DAP, December 3, 2026: each record by its office's holder, Academic Planning or the Super Administrator. */
  canEdit: { dean: boolean; hod: boolean };
  deanFileRef: RefObject<HTMLInputElement | null>;
  uploadRoleImage: (role: "dean" | "hod", file: File) => Promise<void>;
  uploadingDean: boolean;
  removePhoto: (who: "Dean" | "Head of Department", clear: () => void) => Promise<void>;
  setDeanImageUrl: Dispatch<SetStateAction<string>>;
  leaders: Leaders | null;
  submission: Submission;
  leaderPlaces: { school: string; department: string; } | null;
  applyLeaders: (next: Leaders) => void;
  hodImageUrl: string;
  hodFileRef: RefObject<HTMLInputElement | null>;
  uploadingHod: boolean;
  setHodImageUrl: Dispatch<SetStateAction<string>>;
};

export function DeansHodsSection({ imageVerificationFeedback, setImageVerificationFeedback, deanImageUrl, canEdit, deanFileRef, uploadRoleImage, uploadingDean, removePhoto, setDeanImageUrl, leaders, submission, leaderPlaces, applyLeaders, hodImageUrl, hodFileRef, uploadingHod, setHodImageUrl }: DeansHodsSectionProps) {
  return (
                  <div className="space-y-6">
                    <PhotoUploadGuidance />
                    {imageVerificationFeedback && (
                      <Alert
                        variant={
                          imageVerificationFeedback.status === "error"
                            ? "destructive"
                            : "default"
                        }
                      >
                        <AlertDescription className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-medium">
                              {imageVerificationFeedback.role === "dean"
                                ? "Dean"
                                : "HOD"}{" "}
                              image verification{" "}
                              {imageVerificationFeedback.status === "success"
                                ? "passed"
                                : "failed"}
                            </p>
                            <p>{imageVerificationFeedback.message}</p>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2"
                            onClick={() => setImageVerificationFeedback(null)}
                          >
                            Dismiss
                          </Button>
                        </AlertDescription>
                      </Alert>
                    )}

                    {/* Dean Photo */}
                    <div className="space-y-3">
                      <Label>Dean&apos;s Photo</Label>
                      <div className="flex items-start gap-4">
                        {deanImageUrl ? (
                          <StoredPhoto
                            src={deanImageUrl}
                            alt="Dean"
                            className="h-36 w-28 rounded-lg object-cover border"
                          />
                        ) : (
                          <div className="h-36 w-28 rounded-lg bg-muted border-2 border-dashed flex items-center justify-center">
                            <Camera className="h-6 w-6 text-muted-foreground" />
                          </div>
                        )}
                        {canEdit.dean && (
                          <div className="flex flex-col gap-2">
                            <input
                              ref={deanFileRef}
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) uploadRoleImage("dean", file);
                                e.target.value = "";
                              }}
                            />
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => deanFileRef.current?.click()}
                              disabled={uploadingDean}
                            >
                              {uploadingDean ? (
                                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                              ) : (
                                <Camera className="h-4 w-4 mr-2" />
                              )}
                              {deanImageUrl ? "Replace" : "Upload"}
                            </Button>
                            {deanImageUrl && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-destructive"
                                onClick={() => void removePhoto("Dean", () => setDeanImageUrl(""))}
                              >
                                <Trash2 className="h-4 w-4 mr-2" />
                                Remove
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {leaders && (
                      <LeaderDetails
                        key={`dean|${leaders.dean.title}|${leaders.dean.name}|${leaders.dean.capacity}`}
                        submissionId={submission.id}
                        role="dean"
                        leader={leaders.dean}
                        place={leaderPlaces?.school ?? "the school"}
                        canEdit={canEdit.dean}
                        onSaved={applyLeaders}
                      />
                    )}

                    <Separator />

                    {/* HOD Photo */}
                    <div className="space-y-3">
                      <Label>HOD&apos;s Photo</Label>
                      <div className="flex items-start gap-4">
                        {hodImageUrl ? (
                          <StoredPhoto
                            src={hodImageUrl}
                            alt="HOD"
                            className="h-36 w-28 rounded-lg object-cover border"
                          />
                        ) : (
                          <div className="h-36 w-28 rounded-lg bg-muted border-2 border-dashed flex items-center justify-center">
                            <Camera className="h-6 w-6 text-muted-foreground" />
                          </div>
                        )}
                        {canEdit.hod && (
                          <div className="flex flex-col gap-2">
                            <input
                              ref={hodFileRef}
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) uploadRoleImage("hod", file);
                                e.target.value = "";
                              }}
                            />
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => hodFileRef.current?.click()}
                              disabled={uploadingHod}
                            >
                              {uploadingHod ? (
                                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                              ) : (
                                <Camera className="h-4 w-4 mr-2" />
                              )}
                              {hodImageUrl ? "Replace" : "Upload"}
                            </Button>
                            {hodImageUrl && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-destructive"
                                onClick={() =>
                                  void removePhoto("Head of Department", () => setHodImageUrl(""))
                                }
                              >
                                <Trash2 className="h-4 w-4 mr-2" />
                                Remove
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    {leaders && (
                      <LeaderDetails
                        key={`hod|${leaders.hod.title}|${leaders.hod.name}|${leaders.hod.capacity}`}
                        submissionId={submission.id}
                        role="hod"
                        leader={leaders.hod}
                        place={leaderPlaces?.department ?? "the department"}
                        canEdit={canEdit.hod}
                        onSaved={applyLeaders}
                      />
                    )}
                  </div>
                );
}
