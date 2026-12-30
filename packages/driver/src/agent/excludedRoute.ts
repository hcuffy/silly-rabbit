import type { Page } from "playwright";

export const EXCLUDED_ROUTE_DETAIL = "blocked: route excluded by routes.exclude; returned to the previous page";

const RETURN_ATTEMPTS = 5;
const RETRY_DELAY_MS = 200;

async function returnTo(page: Page, url: string): Promise<void> {
  for (let attempt = 1; attempt < RETURN_ATTEMPTS; attempt++) {
    const arrived = await page.goto(url).then(
      () => true,
      () => false,
    );
    if (arrived) {
      return;
    }
    await page.waitForTimeout(RETRY_DELAY_MS);
  }
  await page.goto(url);
}

export async function leaveExcludedRoute(page: Page, returnUrl: string, takeExcludedVisit: (() => boolean) | undefined): Promise<boolean> {
  if (!takeExcludedVisit?.()) {
    return false;
  }
  await returnTo(page, returnUrl);
  takeExcludedVisit();
  return true;
}
