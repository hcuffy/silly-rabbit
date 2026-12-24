import type { ProvidersStatus } from "@silly-rabbit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { getProvidersStatus } from "./providerApiClient.js";

export function useProvidersStatus(): UseQueryResult<ProvidersStatus> {
  return useQuery({ queryKey: ["providersStatus"], queryFn: getProvidersStatus });
}
