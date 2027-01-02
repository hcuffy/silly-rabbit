import { isLocationsCharter } from "@silly-rabbit/shared";
import { readCharterIntent } from "./charterText.js";
import type { CharterPlan } from "./types.js";

const MOCK_LOCATIONS_PATH = "/fleet/auth/platform/locations";

export interface CharterNavConfig {
  locationsPath?: string;
}

export function resolveCharter(charter: string, nav: CharterNavConfig = {}): CharterPlan {
  const { routes, negatedRoutes, rejectedRoutes } = readCharterIntent(charter);
  if (negatedRoutes.length > 0) {
    console.warn(`charter routes skipped because the charter negates them: ${negatedRoutes.join(", ")}`);
  }
  if (rejectedRoutes.length > 0) {
    console.warn(`charter routes skipped as destructive or unsupported (use routes.include to opt in): ${rejectedRoutes.join(", ")}`);
  }
  if (routes.length > 0 || rejectedRoutes.length > 0) {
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
