"use client";

/** What GRACE said about a course description: the pillar scores, why, and a corrected version. */
import { AlertTriangle, CheckCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface GraceResult {
  scores: Record<string, number>;
  pillarSummaries?: Record<string, string>;
  explanation: string;
  recommendation: string;
  passed: boolean;
  suggestedContent?: string;
}

const GRACE_PILLAR_LABELS: Record<string, string> = {
  G: "Global Relevance",
  R: "Research Focus",
  A: "Adventist Rooted",
  C: "Competent Community",
  E: "Entrepreneurship",
};

function getScoreColor(score: number) {
  if (score >= 4) return "bg-green-500";
  if (score >= 3) return "bg-yellow-500";
  return "bg-red-500";
}

function getScoreBgColor(score: number) {
  if (score >= 4) return "bg-green-50 border-green-200";
  if (score >= 3) return "bg-yellow-50 border-yellow-200";
  return "bg-red-50 border-red-200";
}

export function GraceResultDisplay({
  result,
  onApplySuggestion,
}: {
  result: GraceResult;
  onApplySuggestion?: (content: string) => void;
}) {
  const hasScores = Object.keys(result.scores).length > 0;
  const pillarKeys = Object.keys(GRACE_PILLAR_LABELS);
  const hasPillarSummaries = pillarKeys.some(
    (k) => result.pillarSummaries?.[k]?.trim(),
  );

  return (
    <div
      className={`rounded-lg border p-4 space-y-3 ${result.passed
        ? "bg-green-50 border-green-200"
        : "bg-amber-50 border-amber-200"
        }`}
    >
      {/* Header */}
      <div className="flex items-center gap-2">
        {result.passed ? (
          <CheckCircle className="h-4 w-4 text-green-600" />
        ) : (
          <AlertTriangle className="h-4 w-4 text-amber-600" />
        )}
        <span
          className={`text-sm font-medium ${result.passed ? "text-green-700" : "text-amber-700"
            }`}
        >
          {result.passed ? "GRACE Compliant" : "Improvements Needed"}
        </span>
      </div>

      {/* Pillar Scores */}
      {hasScores && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(GRACE_PILLAR_LABELS).map(([key, label]) => {
            const score = result.scores[key];
            if (score === undefined) return null;
            return (
              <div
                key={key}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${getScoreBgColor(score)}`}
              >
                <span className="font-semibold">{key}</span>
                <span className="text-muted-foreground">{label}</span>
                <span
                  className={`ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full text-white text-xs font-bold ${getScoreColor(score)}`}
                >
                  {score}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {hasPillarSummaries && (
        <div className="space-y-1.5 border-t border-border/60 pt-2">
          <p className="text-xs font-medium text-muted-foreground">
            Pillar feedback
          </p>
          {pillarKeys.map((key) => {
            const sum = result.pillarSummaries?.[key]?.trim();
            if (!sum) return null;
            return (
              <p key={key} className="text-xs text-muted-foreground leading-relaxed">
                <span className="font-semibold text-foreground">{key}</span>{" "}
                ({GRACE_PILLAR_LABELS[key]}): {sum}
              </p>
            );
          })}
        </div>
      )}

      {/* Explanation */}
      {result.explanation && (
        <div className="text-sm text-muted-foreground whitespace-pre-line leading-relaxed">
          {result.explanation.replace(/\*\*/g, "").replace(/\* /g, "• ")}
        </div>
      )}

      {/* Recommendation */}
      {result.recommendation && !result.passed && (
        <div className="border-t pt-2 mt-2">
          <p className="text-xs font-medium text-amber-700 mb-1">
            Recommendations:
          </p>
          <div className="text-xs text-muted-foreground whitespace-pre-line leading-relaxed">
            {result.recommendation.replace(/\*\*/g, "").replace(/\* /g, "• ")}
          </div>
        </div>
      )}

      {!result.passed && result.suggestedContent?.trim() && (
        <div className="space-y-3 border-t border-amber-200 pt-3">
          <div>
            <p className="text-sm font-semibold text-foreground">
              Suggested corrected version
            </p>
            <p className="text-xs text-muted-foreground">
              Review this wording before applying it to the course description.
            </p>
          </div>
          <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border bg-background p-3 text-sm leading-relaxed">
            {result.suggestedContent}
          </div>
          {onApplySuggestion && (
            <Button
              type="button"
              size="sm"
              onClick={() => onApplySuggestion(result.suggestedContent!)}
            >
              Use corrected version
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
