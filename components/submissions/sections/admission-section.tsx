"use client";

/**
 * S3: the draft's admission section, loaded when it opens. Moved from
 * app/(main)/submissions/[id]/page.tsx without changes; the page passes its state.
 */
import type { Dispatch, SetStateAction } from "react";
import { Label } from "@/components/ui/label";
import { UNIVERSITY_ADMISSION, admissionWordingProblems } from "@/lib/bulletin/admission-wording";
import { FieldHelp } from "@/components/forms/field-help";
import { CarriedNote } from "@/components/submissions/carried-text";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";

export type AdmissionSectionProps = {
  utmeRequirements: string;
  canEdit: boolean;
  setUtmeRequirements: Dispatch<SetStateAction<string>>;
  setHasChanges: Dispatch<SetStateAction<boolean>>;
  directEntryRequirements: string;
  setDirectEntryRequirements: Dispatch<SetStateAction<string>>;
  transferRequirements: string;
  setTransferRequirements: Dispatch<SetStateAction<string>>;
  minimumDuration: string;
  setMinimumDuration: Dispatch<SetStateAction<string>>;
};

export function AdmissionSection({ utmeRequirements, canEdit, setUtmeRequirements, setHasChanges, directEntryRequirements, setDirectEntryRequirements, transferRequirements, setTransferRequirements, minimumDuration, setMinimumDuration }: AdmissionSectionProps) {
  return (
                  <div className="space-y-6">
                    {/* W13: the university-wide wording opens the section, locked; the Head adds the programme's own. */}
                    <div className="space-y-2">
                      <Label>UTME: this programme&apos;s subjects *</Label>
                      <p className="rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">University rule, the same for every programme:</span>{" "}
                        {UNIVERSITY_ADMISSION.utme.text}
                      </p>
                      <FieldHelp field="utmeRequirements" value={utmeRequirements} />
                      <CarriedNote field="utmeRequirements" value={utmeRequirements} />
                      {canEdit ? (
                        <Textarea
                          value={utmeRequirements}
                          onChange={(e) => {
                            setUtmeRequirements(e.target.value);
                            setHasChanges(true);
                          }}
                          placeholder="e.g. credits in Physics, Chemistry and Biology; UTME subjects: Use of English, Physics, Chemistry, Biology"
                          rows={3}
                        />
                      ) : (
                        <p className="text-sm bg-muted p-3 rounded-md">
                          {utmeRequirements || "Not provided"}
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label>Direct Entry: this programme&apos;s requirements</Label>
                      <p className="rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">University rule, the same for every programme:</span>{" "}
                        {UNIVERSITY_ADMISSION.directEntry.text}
                      </p>
                      <FieldHelp field="directEntryRequirements" value={directEntryRequirements} />
                      <CarriedNote field="directEntryRequirements" value={directEntryRequirements} />
                      {canEdit ? (
                        <Textarea
                          value={directEntryRequirements}
                          onChange={(e) => {
                            setDirectEntryRequirements(e.target.value);
                            setHasChanges(true);
                          }}
                          placeholder="A minimum of a credit at the University/National Diploma..."
                          rows={3}
                        />
                      ) : (
                        <p className="text-sm bg-muted p-3 rounded-md">
                          {directEntryRequirements || "Not provided"}
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label>Transfer: this programme&apos;s requirements</Label>
                      <p className="rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">University rule, the same for every programme:</span>{" "}
                        {UNIVERSITY_ADMISSION.transfer.text}
                      </p>
                      <FieldHelp field="transferRequirements" value={transferRequirements} />
                      <CarriedNote field="transferRequirements" value={transferRequirements} />
                      {canEdit ? (
                        <Textarea
                          value={transferRequirements}
                          onChange={(e) => {
                            setTransferRequirements(e.target.value);
                            setHasChanges(true);
                          }}
                          placeholder="Students can transfer into 200-Level courses provided..."
                          rows={2}
                        />
                      ) : (
                        <p className="text-sm bg-muted p-3 rounded-md">
                          {transferRequirements || "Not provided"}
                        </p>
                      )}
                    </div>
                    {admissionWordingProblems({ utmeRequirements, directEntryRequirements, transferRequirements }).map((problem) => (
                      <p key={problem} className="text-xs text-amber-700 dark:text-amber-400">{problem}</p>
                    ))}

                    <div className="space-y-2">
                      <Label>Programme Duration *</Label>
                      <p className="text-xs text-muted-foreground">
                        Select the minimum programme duration (4-6 years as per
                        NUC guidelines).
                      </p>
                      {canEdit ? (
                        <Select
                          value={minimumDuration}
                          onValueChange={(value) => {
                            setMinimumDuration(value);
                            setHasChanges(true);
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select programme duration" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="4 years">
                              4 Years (Minimum)
                            </SelectItem>
                            <SelectItem value="5 years">5 Years</SelectItem>
                            <SelectItem value="6 years">
                              6 Years (Maximum)
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <p className="text-sm bg-muted p-3 rounded-md">
                          {minimumDuration || "Not provided"}
                        </p>
                      )}
                    </div>
                  </div>
                );
}
