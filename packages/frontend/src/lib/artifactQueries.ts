import { useQuery } from "@tanstack/react-query";
import { isArtifactAvailable } from "./artifactApiClient.js";

const RECHECK_INTERVAL_MS = 2000;
const MAX_CHECKS = 3;

export function useArtifactAvailability(url: string, isEnabled: boolean): boolean {
  const query = useQuery({
    queryKey: ["artifactAvailability", url],
    queryFn: () => isArtifactAvailable(url),
    enabled: isEnabled,
    refetchInterval: (state) => (state.state.data === false && state.state.dataUpdateCount < MAX_CHECKS ? RECHECK_INTERVAL_MS : false),
  });
  return query.data === true;
}
