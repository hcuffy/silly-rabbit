import type { Page } from "playwright";

export const LOAD_SETTLE_TIMEOUT_MS = 10_000;
export const NETWORK_SETTLE_TIMEOUT_MS = 5_000;

export async function settlePage(page: Page): Promise<void> {
  await page.waitForLoadState("load", { timeout: LOAD_SETTLE_TIMEOUT_MS }).catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: NETWORK_SETTLE_TIMEOUT_MS }).catch(() => undefined);
}
