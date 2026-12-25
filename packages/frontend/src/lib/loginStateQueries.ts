import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  cancelLoginCapture,
  confirmLoginCapture,
  getLoginCapture,
  getLoginState,
  startLoginCapture,
  type LoginCapture,
  type LoginState,
} from "./targetProfileApiClient.js";

const CAPTURE_POLL_INTERVAL_MS = 2000;

const CAPTURE_POLL_STATUSES: readonly LoginCapture["status"][] = ["AWAITING_LOGIN", "SAVING"];

export function useLoginState(profileId: string | undefined): UseQueryResult<LoginState> {
  return useQuery({
    queryKey: ["loginState", profileId],
    queryFn: () => getLoginState(profileId as string),
    enabled: profileId !== undefined,
  });
}

export function useStartLoginCapture(profileId: string) {
  return useMutation<LoginCapture, Error, void>({ mutationFn: () => startLoginCapture(profileId) });
}

export function useLoginCapture(profileId: string, captureId: string | undefined): UseQueryResult<LoginCapture> {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["loginCapture", profileId, captureId],
    queryFn: async () => {
      const capture = await getLoginCapture(profileId, captureId as string);
      if (capture.status === "SAVED") {
        await queryClient.invalidateQueries({ queryKey: ["loginState", profileId] });
        await queryClient.invalidateQueries({ queryKey: ["authProfiles"] });
      }
      return capture;
    },
    enabled: captureId !== undefined,
    refetchInterval: (query) => {
      if (query.state.status === "error") {
        return false;
      }
      return query.state.data && !CAPTURE_POLL_STATUSES.includes(query.state.data.status) ? false : CAPTURE_POLL_INTERVAL_MS;
    },
    retry: false,
  });
}

export function useConfirmLoginCapture(profileId: string, captureId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation<LoginCapture, Error, void>({
    mutationFn: () => confirmLoginCapture(profileId, captureId as string),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["loginState", profileId] });
      void queryClient.invalidateQueries({ queryKey: ["authProfiles"] });
      void queryClient.invalidateQueries({ queryKey: ["loginCapture", profileId, captureId] });
    },
  });
}

export function useCancelLoginCapture(profileId: string, captureId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, void>({
    mutationFn: () => cancelLoginCapture(profileId, captureId as string),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["loginCapture", profileId, captureId] });
    },
  });
}
