import { boundAriaObservation, DEFAULT_ARIA_TOKEN_BUDGET, type AgentObservation } from "@silly-rabbit/engine";
import type { Page } from "playwright";

export interface ObserveOptions {
  includeScreenshot: boolean;
  tokenBudget?: number;
}

export async function observePage(page: Page, options: ObserveOptions): Promise<AgentObservation> {
  const snapshot = await page.locator("body").ariaSnapshot();
  const aria = boundAriaObservation(snapshot, options.tokenBudget ?? DEFAULT_ARIA_TOKEN_BUDGET);
  const title = await page.title();
  const observation: AgentObservation = { url: page.url(), title, aria };
  if (options.includeScreenshot) {
    observation.screenshotBase64 = (await page.screenshot({ type: "png" })).toString("base64");
  }
  return observation;
}
