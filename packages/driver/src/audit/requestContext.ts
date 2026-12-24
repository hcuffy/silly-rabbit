import type { Frame, Page, Request } from "playwright";

export function frameOf(request: Request): Frame | undefined {
  try {
    return request.frame();
  } catch {
    return undefined;
  }
}

export function isMainFrameNavigation(page: Page, request: Request): boolean {
  return request.isNavigationRequest() && frameOf(request) === page.mainFrame();
}

export function pageUrlOf(page: Page, request: Request): string {
  return isMainFrameNavigation(page, request) ? request.url() : page.url();
}
