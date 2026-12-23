import { findFirstNode, parseAriaSnapshot, type CapturedObservation } from "@silly-rabbit/engine";
import { DEFAULT_RUN_MODE, type RouteScope, type RunMode } from "@silly-rabbit/shared";
import type { Browser, BrowserContext } from "playwright";
import { attachCapture, captureObservation } from "./capture.js";
import type { CharterNavConfig } from "./charter.js";
import { resolveExplorationPlan } from "./explorationPlan.js";
import { login, type LoginCreds } from "./login.js";
import { installNavigationGuard, type NavigationGuardOptions } from "./navigationGuard.js";
import { isRouteExcluded } from "./routeScope.js";

export interface ActionDescriptor {
  role: string;
  accessibleName: string;
}

export interface ExploreOptions {
  charter: string;
  mode?: RunMode;
  routes?: RouteScope;
  baseUrl: string;
  browser: Browser;
  loginCreds?: LoginCreds;
  storageState?: string;
  installRoutes?: (context: BrowserContext) => Promise<void>;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
  isNavigationAllowed?: NavigationGuardOptions["isNavigationAllowed"];
  maxSteps?: number;
  charterNav?: CharterNavConfig;
}

function buildNavigationCheck(
  options: ExploreOptions,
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

export async function explore(options: ExploreOptions): Promise<CapturedObservation[]> {
  const plan = resolveExplorationPlan({
    mode: options.mode ?? DEFAULT_RUN_MODE,
    charter: options.charter,
    nav: options.charterNav,
    routes: options.routes,
  });
  const steps = options.maxSteps !== undefined ? plan.steps.slice(0, options.maxSteps) : plan.steps;
  const useStorageState = options.loginCreds === undefined && options.storageState !== undefined;
  const context = await options.browser.newContext(useStorageState ? { storageState: options.storageState } : {});

  try {
    if (options.installRoutes) {
      await options.installRoutes(context);
    }

    const page = await context.newPage();
    let excludedRouteBlocked = false;
    const isNavigationAllowed = buildNavigationCheck(options, () => {
      excludedRouteBlocked = true;
    });
    if (isNavigationAllowed) {
      await installNavigationGuard(page, { isNavigationAllowed });
    }
    const handle = attachCapture(page);

    if (options.loginCreds) {
      await login(page, options.loginCreds, options.onBeforeNavigate);
    }

    const observations: CapturedObservation[] = [];

    for (const step of steps) {
      handle.reset();
      excludedRouteBlocked = false;
      if (step.kind === "navigate") {
        const url = `${options.baseUrl}${step.path}`;
        if (isRouteExcluded(url, options.routes?.exclude)) {
          continue;
        }
        await options.onBeforeNavigate?.(url);
        try {
          await page.goto(url);
        } catch (error) {
          if (excludedRouteBlocked) {
            continue;
          }
          throw error;
        }
      } else {
        if (isRouteExcluded(page.url(), options.routes?.exclude)) {
          continue;
        }
        const snapshot = await page.ariaSnapshot();
        const tree = parseAriaSnapshot(snapshot);
        const firstLink = findFirstNode(tree, (node) => node.role === "link");
        const accessibleName = firstLink?.name ?? "";
        await options.onBeforeAction?.({ role: "link", accessibleName });

        const link = page.getByRole("link").first();
        const href = await link.getAttribute("href");
        if (href) {
          const resolvedUrl = new URL(href, page.url()).toString();
          if (isRouteExcluded(resolvedUrl, options.routes?.exclude)) {
            continue;
          }
          await options.onBeforeNavigate?.(resolvedUrl);
        }
        await link.click();
      }
      await page.waitForLoadState("networkidle");
      if (excludedRouteBlocked || isRouteExcluded(page.url(), options.routes?.exclude)) {
        continue;
      }
      observations.push(await captureObservation(page, handle));
    }

    if (observations.length === 0 && steps.length > 0) {
      throw new Error("every planned route is excluded by routes.exclude; nothing to visit");
    }

    return observations;
  } finally {
    await context.close();
  }
}
