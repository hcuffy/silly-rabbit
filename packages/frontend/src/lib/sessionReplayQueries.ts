import type { SessionRecording } from "@silly-rabbit/shared";
import { useMutation, useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  getSessionReplayRunDetail,
  listSessionRecordings,
  listSessionReplayRuns,
  triggerSessionReplayRun,
  type CreateRunResponse,
  type SessionReplayRunDetail,
  type SessionReplayRunsPage,
  type TriggerSessionReplayRunInput,
} from "./apiClient.js";
import { isTerminalStatus, POLL_INTERVAL_MS } from "./queries.js";

export function useSessionReplayRunsList({
  limit,
  offset,
  cycleId,
}: {
  limit: number;
  offset: number;
  cycleId?: string;
}): UseQueryResult<SessionReplayRunsPage> {
  return useQuery({
    queryKey: ["sessionReplayRuns", limit, offset, cycleId],
    queryFn: () => listSessionReplayRuns({ limit, offset, cycleId }),
    refetchInterval: (query) =>
      query.state.data?.sessionReplayRuns.every((run) => isTerminalStatus(run.status)) === false ? POLL_INTERVAL_MS : false,
  });
}

export function useSessionRecordingsList(): UseQueryResult<SessionRecording[]> {
  return useQuery({ queryKey: ["sessionRecordings"], queryFn: listSessionRecordings });
}

export function useSessionReplayRunDetail(id: string | undefined): UseQueryResult<SessionReplayRunDetail> {
  return useQuery({
    queryKey: ["sessionReplayRunDetail", id],
    queryFn: () => getSessionReplayRunDetail(id as string),
    enabled: id !== undefined,
    refetchInterval: (query) => (isTerminalStatus(query.state.data?.status) ? false : POLL_INTERVAL_MS),
  });
}

export function useTriggerSessionReplayRun() {
  return useMutation<CreateRunResponse, Error, TriggerSessionReplayRunInput>({
    mutationFn: triggerSessionReplayRun,
  });
}
