import type { CapturedObservation } from "@silly-rabbit/engine";

export interface RouteFailure {
  videoOffsetMs: number | undefined;
  url: string;
  error: Error;
}

export function toFailedRouteObservation({ url, error }: RouteFailure): CapturedObservation {
  return {
    url,
    ariaSnapshot: "",
    documentTitle: "",
    isBlank: false,
    loadFailed: true,
    consoleErrors: [`route failed to load: ${error.message}`],
  };
}
