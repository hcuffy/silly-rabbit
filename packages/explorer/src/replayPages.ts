import type { BrowserContext, Page } from "playwright";

const POPUP_TIMEOUT_MS = 5000;

const pagesByContext = new WeakMap<BrowserContext, Page[]>();

export function trackReplayPages(mainPage: Page, onPopup: (popup: Page) => void): Page[] {
  const context = mainPage.context();
  const tracked = pagesByContext.get(context);
  if (tracked) {
    return tracked;
  }
  const pages = [mainPage];
  pagesByContext.set(context, pages);
  context.on("page", (popup) => {
    pages.push(popup);
    onPopup(popup);
  });
  return pages;
}

export async function resolveReplayPage(pages: Page[], pageIndex: number): Promise<Page | undefined> {
  const context = pages[0]?.context();
  if (!pages[pageIndex] && context) {
    await context.waitForEvent("page", { timeout: POPUP_TIMEOUT_MS }).catch(() => undefined);
  }
  const page = pages[pageIndex];
  if (!page || page.isClosed()) {
    return undefined;
  }
  await page.waitForLoadState();
  return page;
}
