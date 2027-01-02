import { ConcreteRoutePathSchema, isLocationsCharter } from "@silly-rabbit/shared";
import type { CharterPlan } from "./types.js";

const MOCK_LOCATIONS_PATH = "/fleet/auth/platform/locations";
const CHARTER_ROUTE_PATTERN = /(?<![\w.:/-])\/[\w\-.~%/]*/g;
const TRAILING_PUNCTUATION_PATTERN = /[.]+$/;

export interface CharterNavConfig {
  locationsPath?: string;
}

export function extractCharterRoutes(charter: string): string[] {
  const candidates = [...charter.matchAll(CHARTER_ROUTE_PATTERN)].map(([match]) => match.replace(TRAILING_PUNCTUATION_PATTERN, ""));
  return [...new Set(candidates.filter((candidate) => ConcreteRoutePathSchema.safeParse(candidate).success))];
}

export function resolveCharter(charter: string, nav: CharterNavConfig = {}): CharterPlan {
  const routes = extractCharterRoutes(charter);
  if (routes.length > 0) {
    return { name: "charter-routes", steps: routes.map((path) => ({ kind: "navigate", path })) };
  }
  if (isLocationsCharter(charter)) {
    return { name: "locations-flow", steps: [{ kind: "navigate", path: nav.locationsPath ?? MOCK_LOCATIONS_PATH }] };
  }
  return {
    name: "charter-links",
    steps: [
      { kind: "navigate", path: "" },
      { kind: "visitMentionedLinks", charter },
    ],
  };
}
