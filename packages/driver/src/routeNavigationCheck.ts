import type { ExploreOptions } from "./explore.js";
import type { NavigationGuardOptions } from "./navigationGuard.js";
import { isRouteExcluded } from "./routeScope.js";

export function buildRouteNavigationCheck(
  options: Pick<ExploreOptions, "routes" | "isNavigationAllowed">,
  onExcludedRouteBlocked: () => void,
): NavigationGuardOptions["isNavigationAllowed"] | undefined {
  const excludePatterns = options.routes?.exclude;
  if (!options.isNavigationAllowed && (!excludePatterns || excludePatterns.length === 0)) {
    return undefined;
  }
  return (url) => {
    if (isRouteExcluded(url, excludePatterns)) {
      onExcludedRouteBlocked();
      return { allowed: false, reason: `route excluded by routes.exclude: ${url}` };
    }
    return options.isNavigationAllowed?.(url) ?? { allowed: true };
  };
}
