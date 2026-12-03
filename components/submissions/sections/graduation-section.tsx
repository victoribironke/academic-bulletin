"use client";

/**
 * S3: the draft's graduation section, loaded when it opens. Moved from
 * app/(main)/submissions/[id]/page.tsx without changes; the page passes its state.
 */
import type { Dispatch, SetStateAction } from "react";
import { Label } from "@/components/ui/label";
import { FieldHelp } from "@/components/forms/field-help";
import { CarriedNote } from "@/components/submissions/carried-text";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { MINIMUM_CGPA_RANGE, UNIVERSITY_MINIMUM_CGPA } from "@/lib/submissions/cgpa-rule";
import { GraduationNumbers } from "@/components/submissions/graduation-numbers";
import type { Submission } from "@/lib/submissions/draft-page-types";

export type GraduationSectionProps = {
  graduationRequirements: string;
  canEdit: boolean;
  setGraduationRequirements: Dispatch<SetStateAction<string>>;
  setHasChanges: Dispatch<SetStateAction<boolean>>;
  minimumCGPA: number;
  setMinimumCGPA: Dispatch<SetStateAction<number>>;
  submission: Submission;
  lastSavedAt: Date | null;
  totalUnits: number | null;
  setTotalUnits: Dispatch<SetStateAction<number | null>>;
};

export function GraduationSection({ graduationRequirements, canEdit, setGraduationRequirements, setHasChanges, minimumCGPA, setMinimumCGPA, submission, lastSavedAt, totalUnits, setTotalUnits }: GraduationSectionProps) {
  return (
                  <div className="space-y-6">
                    <div className="space-y-2">
                      <Label>Graduation Requirements *</Label>
                      <FieldHelp field="graduationRequirements" value={graduationRequirements} />
                      <CarriedNote field="graduationRequirements" value={graduationRequirements} />
                      {canEdit ? (
                        <Textarea
                          value={graduationRequirements}
                          onChange={(e) => {
                            setGraduationRequirements(e.target.value);
                            setHasChanges(true);
                          }}
                          placeholder="To be eligible for the award of the Bachelor degree, a student must have..."
                          rows={4}
                        />
                      ) : (
                        <p className="text-sm bg-muted p-3 rounded-md">
                          {graduationRequirements || "Not provided"}
                        </p>
                      )}
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label>Minimum CGPA *</Label>
                        {canEdit ? (
                          <>
                            <Input
                              type="number"
                              step="0.01"
                              min={MINIMUM_CGPA_RANGE.min}
                              max={MINIMUM_CGPA_RANGE.max}
                              value={minimumCGPA}
                              aria-describedby="minimum-cgpa-help"
                              onChange={(e) => {
                                setMinimumCGPA(parseFloat(e.target.value) || UNIVERSITY_MINIMUM_CGPA);
                                setHasChanges(true);
                              }}
                            />
                            {/* Rule W6: 2.00 to 5.00; a higher figure must be a programme rule. */}
                            <p id="minimum-cgpa-help" className="text-xs text-muted-foreground">
                              {minimumCGPA < MINIMUM_CGPA_RANGE.min || minimumCGPA > MINIMUM_CGPA_RANGE.max
                                ? "Use a figure from 2.00 to 5.00. The Academic Policy minimum is 2.00."
                                : minimumCGPA > UNIVERSITY_MINIMUM_CGPA
                                  ? "Higher than the university minimum of 2.00. Keep it only if it is a rule of this programme (as in Nursing or Medicine)."
                                  : "The Academic Policy minimum to graduate is 2.00."}
                            </p>
                          </>
                        ) : (
                          <p className="text-sm bg-muted p-3 rounded-md">
                            {minimumCGPA}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2 sm:col-span-2">
                        <GraduationNumbers
                          submissionId={submission.id}
                          refreshKey={String(lastSavedAt?.getTime() ?? 0)}
                          totalUnits={totalUnits}
                          canEdit={canEdit}
                          onUseTotal={(total) => {
                            setTotalUnits(total);
                            setHasChanges(true);
                          }}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label>Total Credit Units *</Label>
                        {canEdit ? (
                          <Input
                            type="number"
                            min="100"
                            max="250"
                            value={totalUnits ?? ""}
                            placeholder="As the Course Structure adds up"
                            onChange={(e) => {
                              // DAP, December 3, 2026: no assumed figure; the Head states it.
                              const value = parseInt(e.target.value, 10);
                              setTotalUnits(Number.isFinite(value) ? value : null);
                              setHasChanges(true);
                            }}
                          />
                        ) : (
                          <p className="text-sm bg-muted p-3 rounded-md">
                            {totalUnits ?? "Not stated yet"}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
}
