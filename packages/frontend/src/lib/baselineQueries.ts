import { useMutation, useQueryClient } from "@tanstack/react-query";
import { request } from "./apiClient.js";

async function acceptFindingAsBaseline(findingId: string): Promise<void> {
  await request(`/findings/${findingId}/accept-baseline`, { method: "POST" });
}

export function useAcceptBaseline(runId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: acceptFindingAsBaseline,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["runDetail", runId] });
      void queryClient.invalidateQueries({ queryKey: ["sessionReplayRunDetail", runId] });
    },
  });
}
