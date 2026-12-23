import { findFirstNode, parseAriaSnapshot, type CapturedObservation } from "@silly-rabbit/engine";
import type { AuthOutcome } from "@silly-rabbit/shared";
import type { Browser, BrowserContext } from "playwright";
import { assessPageAuthentication, loginWithCredentials, navigateForAuthentication, type StoredLoginApplied } from "./authentication.js";
import { attachCapture, captureObservation } from "./capture.js";
import { resolveCharter, type CharterNavConfig } from "./charter.js";
import type { LoginCreds } from "./login.js";
import { installNavigationGuard, type NavigationGuardOptions } from "./navigationGuard.js";
import type { BrowserStorageState } from "./storageStateStore.js";

export interface ActionDescriptor {
  role: string;
  accessibleName: string;
}

export interface ExploreOptions {
  charter: string;
  baseUrl: string;
  browser: Browser;
  loginCreds?: LoginCreds;
  storageState?: string | BrowserStorageState;
  storageStateCapturedAt?: Date;
  loginUrl?: string;
  onAuthOutcome?: (outcome: AuthOutcome) => Promise<void> | void;
  installRoutes?: (context: BrowserContext) => Promise<void>;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
  isNavigationAllowed?: NavigationGuardOptions["isNavigationAllowed"];
  maxSteps?: number;
  charterNav?: CharterNavConfig;
}

export async function explore(options: ExploreOptions): Promise<CapturedObservation[]> {
  const plan = resolveCharter(options.charter, options.charterNav);
  const steps = options.maxSteps !== undefined ? plan.steps.slice(0, options.maxSteps) : plan.steps;
  const useStorageState = options.loginCreds === undefined && options.storageState !== undefined;
  const storedLogin: StoredLoginApplied | undefined = useStorageState ? { capturedAt: options.storageStateCapturedAt } : undefined;
  const context = await options.browser.newContext(useStorageState ? { storageState: options.storageState } : {});

  try {
    if (options.installRoutes) {
      await options.installRoutes(context);
    }

    const page = await context.newPage();
    if (options.isNavigationAllowed) {
      await installNavigationGuard(page, { isNavigationAllowed: options.isNavigationAllowed });
    }
    const handle = attachCapture(page);

    let authOutcome: AuthOutcome | undefined;
    if (options.loginCreds) {
      authOutcome = await loginWithCredentials(page, options.loginCreds, options.onBeforeNavigate);
      await options.onAuthOutcome?.(authOutcome);
    }

    const observations: CapturedObservation[] = [];

    for (const step of steps) {
      handle.reset();
      let requestedUrl: string | undefined;
      let responseStatus: number | undefined;
      if (step.kind === "navigate") {
        requestedUrl = `${options.baseUrl}${step.path}`;
        await options.onBeforeNavigate?.(requestedUrl);
        const response = await navigateForAuthentication({ page, url: requestedUrl, storedLogin });
        responseStatus = response?.status();
      } else {
        const snapshot = await page.ariaSnapshot();
        const tree = parseAriaSnapshot(snapshot);
        const firstLink = findFirstNode(tree, (node) => node.role === "link");
        const accessibleName = firstLink?.name ?? "";
        await options.onBeforeAction?.({ role: "link", accessibleName });

        const link = page.getByRole("link").first();
        const href = await link.getAttribute("href");
        if (href) {
          const resolvedUrl = new URL(href, page.url()).toString();
          await options.onBeforeNavigate?.(resolvedUrl);
        }
        await link.click();
      }
      await page.waitForLoadState("networkidle");
      if (authOutcome === undefined) {
        const assessment = { page, requestedUrl: requestedUrl ?? page.url(), loginUrl: options.loginUrl, responseStatus, storedLogin };
        authOutcome = await assessPageAuthentication(assessment);
        await options.onAuthOutcome?.(authOutcome);
      }
      observations.push(await captureObservation(page, handle));
    }

    return observations;
  } finally {
    await context.close();
  }
}
