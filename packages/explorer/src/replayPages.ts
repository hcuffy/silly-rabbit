import { attachAccessibilityAudit, attachCapture, settlePage, type CaptureHandle } from "@silly-rabbit/driver";
import type { BrowserContext, Page } from "playwright";

const captureByPage = new WeakMap<Page, CaptureHandle>();

export function captureFor(page: Page, accessibilityEnabled: boolean | undefined): CaptureHandle {
  const existing = captureByPage.get(page);
  if (existing) {
    return existing;
  }
  const handle = attachCapture(page, accessibilityEnabled ? attachAccessibilityAudit(page) : undefined);
  captureByPage.set(page, handle);
  return handle;
}

const POPUP_TIMEOUT_MS = 5000;

interface StepPageObservation<Result> {
  page: Page;
  mainPage: Page;
  observe: () => Promise<Result>;
  observeMain: () => Promise<Result>;
}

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

export async function observeStepPage<Result>(observation: StepPageObservation<Result>): Promise<Result> {
  const { page, mainPage, observe, observeMain } = observation;
  try {
    await settlePage(page);
    return await observe();
  } catch (error) {
    if (page === mainPage || !page.isClosed()) {
      throw error;
    }
    await settlePage(mainPage);
    return observeMain();
  }
}
