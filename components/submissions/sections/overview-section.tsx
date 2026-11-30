"use client";

/**
 * S3: the draft's overview section, loaded when it opens. Moved from
 * app/(main)/submissions/[id]/page.tsx without changes; the page passes its state.
 */
import type { Dispatch, SetStateAction } from "react";
import { UNIVERSITY_STATEMENTS } from "@/lib/bulletin/page-order";
import { Label } from "@/components/ui/label";
import { FieldHelp } from "@/components/forms/field-help";
import { CarriedNote } from "@/components/submissions/carried-text";
import { Textarea } from "@/components/ui/textarea";
import { GRACE_SUBMISSION_REQUIRED } from "@/lib/grace-config";
import { Button } from "@/components/ui/button";
import { Loader2, ShieldCheck, AlertCircle, XCircle, Plus } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { GraceResultPanel } from "@/components/submissions/grace-result-panel";

export type OverviewSectionProps = {
  vision: string;
  canEdit: boolean;
  setVision: Dispatch<SetStateAction<string>>;
  setHasChanges: Dispatch<SetStateAction<boolean>>;
  mission: string;
  setMission: Dispatch<SetStateAction<string>>;
  philosophy: string;
  checkPhilosophyGrace: () => Promise<void>;
  graceCheckingPhilosophy: boolean;
  isPhilosophyValid: boolean;
  philosophyWordCount: number;
  setPhilosophy: Dispatch<SetStateAction<string>>;
  gracePhilosophyResult: { scores: Record<string, number>; pillarSummaries?: Record<string, string>; explanation: string; recommendation: string; passed: boolean; suggestedContent?: string; } | null;
  setGracePhilosophyResult: Dispatch<SetStateAction<{ scores: Record<string, number>; pillarSummaries?: Record<string, string>; explanation: string; recommendation: string; passed: boolean; suggestedContent?: string; } | null>>;
  gracePhilosophyError: string | null;
  setGracePhilosophyError: Dispatch<SetStateAction<string | null>>;
  applyPhilosophyGraceSuggestion: (content: string) => void;
  objectives: string[];
  updateListItem: (setter: React.Dispatch<React.SetStateAction<string[]>>, index: number, value: string) => void;
  setObjectives: Dispatch<SetStateAction<string[]>>;
  removeListItem: (setter: React.Dispatch<React.SetStateAction<string[]>>, index: number, items: string[], noun: string) => Promise<void>;
  addListItem: (setter: React.Dispatch<React.SetStateAction<string[]>>) => void;
  uniqueFeatures: string[];
  setUniqueFeatures: Dispatch<SetStateAction<string[]>>;
  employability: string[];
  setEmployability: Dispatch<SetStateAction<string[]>>;
};

export function OverviewSection({ vision, canEdit, setVision, setHasChanges, mission, setMission, philosophy, checkPhilosophyGrace, graceCheckingPhilosophy, isPhilosophyValid, philosophyWordCount, setPhilosophy, gracePhilosophyResult, setGracePhilosophyResult, gracePhilosophyError, setGracePhilosophyError, applyPhilosophyGraceSuggestion, objectives, updateListItem, setObjectives, removeListItem, addListItem, uniqueFeatures, setUniqueFeatures, employability, setEmployability }: OverviewSectionProps) {
  return (
                  <div className="space-y-6">
                    {/* W14: the university's vision and mission, the same on every programme page. */}
                    <div className="rounded-md border bg-muted/40 p-3 text-sm">
                      <p className="font-medium">Babcock University: vision and mission</p>
                      {UNIVERSITY_STATEMENTS.vision || UNIVERSITY_STATEMENTS.mission ? (
                        <div className="mt-1 space-y-1 text-muted-foreground">
                          {UNIVERSITY_STATEMENTS.vision && <p><span className="font-medium text-foreground">Vision:</span> {UNIVERSITY_STATEMENTS.vision}</p>}
                          {UNIVERSITY_STATEMENTS.mission && <p><span className="font-medium text-foreground">Mission:</span> {UNIVERSITY_STATEMENTS.mission}</p>}
                        </div>
                      ) : (
                        <p className="mt-1 text-muted-foreground">DAP adds the university&apos;s wording; it opens every programme page in the bulletin and isn&apos;t edited here.</p>
                      )}
                    </div>

                    {/* Vision */}
                    <div className="space-y-2">
                      <Label>Programme Vision</Label>
                      <FieldHelp field="vision" value={vision} />
                      <CarriedNote field="vision" value={vision} />
                      {canEdit ? (
                        <Textarea
                          value={vision}
                          onChange={(e) => {
                            setVision(e.target.value);
                            setHasChanges(true);
                          }}
                          placeholder="e.g., To be a leading programme recognized for excellence in teaching, research, and community impact..."
                          rows={3}
                        />
                      ) : (
                        <p className="text-sm bg-muted p-3 rounded-md">
                          {vision || "Not provided"}
                        </p>
                      )}
                    </div>

                    {/* Mission */}
                    <div className="space-y-2">
                      <Label>Programme Mission</Label>
                      <FieldHelp field="mission" value={mission} />
                      <CarriedNote field="mission" value={mission} />
                      {canEdit ? (
                        <Textarea
                          value={mission}
                          onChange={(e) => {
                            setMission(e.target.value);
                            setHasChanges(true);
                          }}
                          placeholder="e.g., Our mission is to produce graduates who are competent, ethical, and innovative..."
                          rows={3}
                        />
                      ) : (
                        <p className="text-sm bg-muted p-3 rounded-md">
                          {mission || "Not provided"}
                        </p>
                      )}
                    </div>

                    {/* Philosophy */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <div>
                          <Label>Programme Philosophy *</Label>
                          <FieldHelp field="philosophy" value={philosophy} />
                          <CarriedNote field="philosophy" value={philosophy} />
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {GRACE_SUBMISSION_REQUIRED ? (
                              <>
                                Ensure this philosophy statement is{" "}
                                <strong>GRACE compliant</strong> as proposed by
                                the Vice Chancellor.
                              </>
                            ) : (
                              <>
                                GRACE guidance is temporarily optional and will
                                not prevent submission.
                              </>
                            )}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          {canEdit && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={checkPhilosophyGrace}
                              disabled={
                                graceCheckingPhilosophy || !philosophy.trim()
                              }
                            >
                              {graceCheckingPhilosophy ? (
                                <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                              ) : (
                                <ShieldCheck className="h-4 w-4 mr-1" />
                              )}
                              Check GRACE
                            </Button>
                          )}
                          <span
                            className={`text-xs ${isPhilosophyValid
                              ? "text-green-600"
                              : philosophyWordCount > 0
                                ? "text-red-600"
                                : "text-muted-foreground"
                              }`}
                          >
                            {philosophyWordCount}/150-250 words
                          </span>
                        </div>
                      </div>
                      {canEdit ? (
                        <Textarea
                          value={philosophy}
                          onChange={(e) => {
                            setPhilosophy(e.target.value);
                            setHasChanges(true);
                            if (gracePhilosophyResult) {
                              setGracePhilosophyResult(null);
                            }
                            if (gracePhilosophyError) {
                              setGracePhilosophyError(null);
                            }
                          }}
                          placeholder="The philosophy of this programme is to provide broad and high quality education... (GRACE compliant: clear, outcome-focused, and aligned with institutional goals)"
                          rows={4}
                          className={
                            !isPhilosophyValid && philosophyWordCount > 0
                              ? "border-red-500"
                              : ""
                          }
                        />
                      ) : (
                        <p className="text-sm bg-muted p-3 rounded-md">
                          {philosophy || "Not provided"}
                        </p>
                      )}

                      {/* GRACE Compliance Feedback */}
                      {gracePhilosophyResult && (
                        <GraceResultPanel
                          result={gracePhilosophyResult}
                          onApplySuggestion={
                            canEdit ? applyPhilosophyGraceSuggestion : undefined
                          }
                        />
                      )}
                      {gracePhilosophyError && (
                        <Alert variant="destructive">
                          <AlertCircle className="h-4 w-4" />
                          <AlertDescription>
                            GRACE service error: {gracePhilosophyError}
                          </AlertDescription>
                        </Alert>
                      )}
                    </div>

                    {/* Objectives */}
                    <div className="space-y-2">
                      <Label>Programme Objectives *</Label>
                      <FieldHelp field="objectives" value={objectives} />
                      <CarriedNote field="objectives" value={objectives} />
                      <p className="text-xs text-muted-foreground">
                        The specific objectives are to:
                      </p>
                      {objectives.map((obj, index) => (
                        <div key={index} className="flex items-start gap-2">
                          <span className="mt-2 text-sm text-muted-foreground w-6">
                            {index + 1}.
                          </span>
                          {canEdit ? (
                            <>
                              <Input
                                value={obj}
                                onChange={(e) =>
                                  updateListItem(
                                    setObjectives,
                                    index,
                                    e.target.value,
                                  )
                                }
                                placeholder="Enter objective..."
                                className="flex-1"
                              />
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() =>
                                  void removeListItem(setObjectives, index, objectives, "objective")
                                }
                                disabled={objectives.length <= 1}
                              >
                                <XCircle className="h-4 w-4" />
                              </Button>
                            </>
                          ) : (
                            <p className="text-sm">{obj}</p>
                          )}
                        </div>
                      ))}
                      {canEdit && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => addListItem(setObjectives)}
                        >
                          <Plus className="h-4 w-4 mr-1" /> Add Objective
                        </Button>
                      )}
                    </div>

                    {/* Unique Features */}
                    <div className="space-y-2">
                      <Label>Unique Features</Label>
                      <FieldHelp field="uniqueFeatures" value={uniqueFeatures} />
                      <CarriedNote field="uniqueFeatures" value={uniqueFeatures} />
                      {uniqueFeatures.map((feature, index) => (
                        <div key={index} className="flex items-start gap-2">
                          <span className="mt-2 text-sm text-muted-foreground w-6">
                            {index + 1}.
                          </span>
                          {canEdit ? (
                            <>
                              <Input
                                value={feature}
                                onChange={(e) =>
                                  updateListItem(
                                    setUniqueFeatures,
                                    index,
                                    e.target.value,
                                  )
                                }
                                placeholder="Enter unique feature..."
                                className="flex-1"
                              />
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() =>
                                  void removeListItem(setUniqueFeatures, index, uniqueFeatures, "unique feature")
                                }
                                disabled={uniqueFeatures.length <= 1}
                              >
                                <XCircle className="h-4 w-4" />
                              </Button>
                            </>
                          ) : (
                            <p className="text-sm">{feature}</p>
                          )}
                        </div>
                      ))}
                      {canEdit && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => addListItem(setUniqueFeatures)}
                        >
                          <Plus className="h-4 w-4 mr-1" /> Add Feature
                        </Button>
                      )}
                    </div>

                    {/* Employability */}
                    <div className="space-y-2">
                      <Label>Employability Skills</Label>
                      <FieldHelp field="employability" value={employability} />
                      <CarriedNote field="employability" value={employability} />
                      {employability.map((skill, index) => (
                        <div key={index} className="flex items-start gap-2">
                          <span className="mt-2 text-sm text-muted-foreground w-6">
                            {index + 1}.
                          </span>
                          {canEdit ? (
                            <>
                              <Input
                                value={skill}
                                onChange={(e) =>
                                  updateListItem(
                                    setEmployability,
                                    index,
                                    e.target.value,
                                  )
                                }
                                placeholder="Enter employability skill..."
                                className="flex-1"
                              />
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() =>
                                  void removeListItem(setEmployability, index, employability, "employability skill")
                                }
                                disabled={employability.length <= 1}
                              >
                                <XCircle className="h-4 w-4" />
                              </Button>
                            </>
                          ) : (
                            <p className="text-sm">{skill}</p>
                          )}
                        </div>
                      ))}
                      {canEdit && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => addListItem(setEmployability)}
                        >
                          <Plus className="h-4 w-4 mr-1" /> Add Skill
                        </Button>
                      )}
                    </div>
                  </div>
                );
}
