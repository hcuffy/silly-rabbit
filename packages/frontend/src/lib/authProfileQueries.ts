import type { AuthProfileList } from "@silly-rabbit/shared";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { listAuthProfiles } from "./authProfileApiClient.js";

export function useAuthProfiles(): UseQueryResult<AuthProfileList> {
  return useQuery({ queryKey: ["authProfiles"], queryFn: listAuthProfiles });
}
