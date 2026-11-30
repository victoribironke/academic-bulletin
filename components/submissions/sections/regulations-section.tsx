"use client";

/**
 * S3: the draft's regulations section, loaded when it opens. Moved from
 * app/(main)/submissions/[id]/page.tsx without changes; the page passes its state.
 */
import type { Dispatch, SetStateAction } from "react";
import dynamic from "next/dynamic";
import { Label } from "@/components/ui/label";
import { FieldHelp } from "@/components/forms/field-help";
import { CarriedNote, DraftSummaryButton } from "@/components/submissions/carried-text";
import { Separator } from "@/components/ui/separator";

const SectionLoading = () => <div className="h-40 animate-pulse rounded-lg border bg-muted/40" aria-hidden="true" />;
const RichTextEditor = dynamic(() => import("@/components/editor/rich-text-editor").then((m) => m.RichTextEditor), { loading: SectionLoading });
const RichTextViewer = dynamic(() => import("@/components/editor/rich-text-editor").then((m) => m.RichTextViewer));

export type RegulationsSectionProps = {
  regulations: string;
  canEdit: boolean;
  regulationsVersion: number;
  setRegulations: Dispatch<SetStateAction<string>>;
  setHasChanges: Dispatch<SetStateAction<boolean>>;
  summaryOfChanges: string;
  id: string;
  setSummaryOfChanges: Dispatch<SetStateAction<string>>;
  setSummaryVersion: Dispatch<SetStateAction<number>>;
  summaryVersion: number;
};

export function RegulationsSection({ regulations, canEdit, regulationsVersion, setRegulations, setHasChanges, summaryOfChanges, id, setSummaryOfChanges, setSummaryVersion, summaryVersion }: RegulationsSectionProps) {
  return (
                  <div className="space-y-6">
                    <div className="space-y-2">
                      <Label>Programme Regulations</Label>
                      <FieldHelp field="regulations" value={regulations} />
                      <CarriedNote field="regulations" value={regulations} />
                      {canEdit ? (
                        <RichTextEditor
                          key={regulationsVersion}
                          content={regulations}
                          onChange={(content) => {
                            setRegulations(content);
                            setHasChanges(true);
                          }}
                          placeholder="Assessment methods, probation rules, internship requirements..."
                        />
                      ) : (
                        <RichTextViewer content={regulations} />
                      )}
                    </div>

                    <Separator />

                    <div className="space-y-2">
                      <Label>Summary of Changes</Label>
                      <FieldHelp field="summaryOfChanges" value={summaryOfChanges} />
                      <DraftSummaryButton
                        submissionId={id}
                        current={summaryOfChanges}
                        onUse={(html) => {
                          setSummaryOfChanges(html);
                          setSummaryVersion((version) => version + 1);
                          setHasChanges(true);
                        }}
                      />
                      {canEdit ? (
                        <RichTextEditor
                          key={summaryVersion}
                          content={summaryOfChanges}
                          onChange={(content) => {
                            setSummaryOfChanges(content);
                            setHasChanges(true);
                          }}
                          placeholder="List changes to structure, new/deleted courses, policy changes..."
                        />
                      ) : (
                        <RichTextViewer content={summaryOfChanges} />
                      )}
                    </div>
                  </div>
                );
}
