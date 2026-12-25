import { buildNavigationAllowedCheck } from "@silly-rabbit/shared";
import { detectLoginWall } from "./loginWallDetection.js";
import { launchChromium } from "./launchChromium.js";
import { installNavigationGuard } from "./navigationGuard.js";
import { settlePage } from "./settlePage.js";
import type { BrowserStorageState } from "./storageStateStore.js";

export interface VerifyCapturedLoginInput {
  storageState: BrowserStorageState;
  capturedFromUrl: string;
  fallbackUrl: string;
  allowedDomains: readonly string[];
  productionUrlPatterns: readonly RegExp[];
}

export async function describeCapturedLoginProblem(input: VerifyCapturedLoginInput): Promise<string | undefined> {
  const checkNavigation = buildNavigationAllowedCheck(input.allowedDomains, input.productionUrlPatterns);
  const targetUrl = [input.capturedFromUrl, input.fallbackUrl].find((url) => checkNavigation(url).allowed);
  if (!targetUrl) {
    return "The saved login could not be verified: no allowed, non-production URL to open.";
  }

  try {
    const browser = await launchChromium({ headless: true });
    try {
      const context = await browser.newContext({ storageState: input.storageState });
      const page = await context.newPage();
      await installNavigationGuard(page, { isNavigationAllowed: checkNavigation });
      const response = await page.goto(targetUrl);
      await settlePage(page);
      const wall = await detectLoginWall(page, { requestedUrl: targetUrl, responseStatus: response?.status() });
      return wall.detected ? `The saved login still lands on a login page: ${wall.reason}. Sign in fully, then capture it again.` : undefined;
    } finally {
      await browser.close();
    }
  } catch {
    return "The saved login could not be verified against the target.";
  }
}
