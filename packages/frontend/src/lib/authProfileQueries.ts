import type { AuthProfileCaptureRequest, AuthProfileCaptureView, AuthProfileList } from "@silly-rabbit/shared";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  cancelAuthProfileCapture,
  confirmAuthProfileCapture,
  deleteAuthProfile,
  getAuthProfileCapture,
  listAuthProfiles,
  startAuthProfileCapture,
} from "./authProfileApiClient.js";

const AUTH_PROFILES_QUERY_KEY = ["authProfiles"];
const CAPTURE_POLL_INTERVAL_MS = 2000;
const CAPTURE_POLL_STATUSES: readonly AuthProfileCaptureView["status"][] = ["AWAITING_LOGIN", "SAVING"];

export function useAuthProfiles(): UseQueryResult<AuthProfileList> {
  return useQuery({ queryKey: AUTH_PROFILES_QUERY_KEY, queryFn: listAuthProfiles });
}

export function useStartAuthProfileCapture() {
  return useMutation<AuthProfileCaptureView, Error, AuthProfileCaptureRequest>({ mutationFn: startAuthProfileCapture });
}

export function useAuthProfileCapture(name: string, captureId: string | undefined): UseQueryResult<AuthProfileCaptureView> {
  return useQuery({
    queryKey: ["authProfileCapture", name, captureId],
    queryFn: () => getAuthProfileCapture(name, captureId as string),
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

export function useConfirmAuthProfileCapture(name: string, captureId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation<AuthProfileCaptureView, Error, void>({
    mutationFn: () => confirmAuthProfileCapture(name, captureId as string),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["loginState"] });
      return queryClient.invalidateQueries({ queryKey: AUTH_PROFILES_QUERY_KEY });
    },
  });
}

export function useCancelAuthProfileCapture(name: string, captureId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, void>({
    mutationFn: () => cancelAuthProfileCapture(name, captureId as string),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["authProfileCapture", name, captureId] }),
  });
}

export function useDeleteAuthProfile() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: deleteAuthProfile,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["loginState"] });
      return queryClient.invalidateQueries({ queryKey: AUTH_PROFILES_QUERY_KEY });
    },
  });
}
