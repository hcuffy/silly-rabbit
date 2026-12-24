import { useMutation, useQueryClient } from "@tanstack/react-query";
import { undoFindingFeedback, type TriageSnapshot } from "./apiClient.js";

export function useUndoFindingFeedback(runId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, TriageSnapshot>({
    mutationFn: undoFindingFeedback,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["runDetail", runId] });
    },
  });
}
