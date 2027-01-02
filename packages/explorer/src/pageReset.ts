import { settlePage } from "@silly-rabbit/driver";
import type { Page } from "playwright";

export function createPageReset(page: Page, onBeforeNavigate?: (url: string) => Promise<void> | void): () => Promise<void> {
  const startUrl = page.url();
  let isPageUsed = false;
  return async () => {
    if (isPageUsed && startUrl !== "about:blank") {
      await onBeforeNavigate?.(startUrl);
      await page.goto(startUrl);
      await page.reload();
      await settlePage(page);
    }
    isPageUsed = true;
  };
}
