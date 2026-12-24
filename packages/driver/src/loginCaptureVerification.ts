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
}

export async function describeCapturedLoginProblem(input: VerifyCapturedLoginInput): Promise<string | undefined> {
  const allowedHosts = new Set(input.allowedDomains.map((domain) => domain.toLowerCase()));
  const isAllowed = (url: string): boolean => allowedHosts.has(new URL(url).host.toLowerCase());
  const targetUrl = isAllowed(input.capturedFromUrl) ? input.capturedFromUrl : input.fallbackUrl;

  try {
    const browser = await launchChromium({ headless: true });
    try {
      const context = await browser.newContext({ storageState: input.storageState });
      const page = await context.newPage();
      await installNavigationGuard(page, {
        isNavigationAllowed: (url) => (isAllowed(url) ? { allowed: true } : { allowed: false, reason: "outside the allowed domains" }),
      });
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
