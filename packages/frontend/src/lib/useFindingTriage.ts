import type { Finding } from "@silly-rabbit/shared";
import { useEffect, useState } from "react";
import type { FeedbackVerdict, TriageSnapshot } from "./apiClient.js";
import { useAcceptBaseline } from "./baselineQueries.js";
import { useFindingFeedback } from "./queries.js";
import { useUndoFindingFeedback } from "./undoFeedbackQueries.js";

export function useFindingTriage(runId: string, findings: readonly Finding[]) {
  const feedbackMutation = useFindingFeedback(runId);
  const undoMutation = useUndoFindingFeedback(runId);
  const acceptMutation = useAcceptBaseline(runId);
  const [lastTriage, setLastTriage] = useState<TriageSnapshot | undefined>(undefined);

  useEffect(() => {
    setLastTriage(undefined);
  }, [runId]);

  function submitFeedback(findingId: string, verdict: FeedbackVerdict): void {
    const finding = findings.find((candidate) => candidate.id === findingId);
    if (!finding) {
      return;
    }
    const snapshot: TriageSnapshot = { findingId, verdict, previousStatus: finding.status, previousHumanVerdict: finding.humanVerdict };
    undoMutation.reset();
    feedbackMutation.mutate({ findingId, verdict }, { onSuccess: () => setLastTriage(snapshot) });
  }

  function undoLastTriage(): void {
    if (lastTriage) {
      undoMutation.mutate(lastTriage, { onSuccess: () => setLastTriage(undefined) });
    }
  }

  return {
    submitFeedback,
    undoLastTriage,
    acceptBaseline: (findingId: string) => acceptMutation.mutate(findingId),
    lastTriage,
    undoPending: undoMutation.isPending,
    pendingFindingId: feedbackMutation.isPending
      ? feedbackMutation.variables.findingId
      : acceptMutation.isPending
        ? acceptMutation.variables
        : undefined,
    feedbackError: feedbackMutation.error?.message,
    undoError: undoMutation.error?.message,
    acceptError: acceptMutation.error?.message,
  };
}

export type FindingTriage = ReturnType<typeof useFindingTriage>;
