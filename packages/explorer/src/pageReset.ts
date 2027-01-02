import { settlePage } from "@silly-rabbit/driver";
import type { Page } from "playwright";
import { locateSection, type SectionLocateOptions, type SectionLocateResult } from "./sectionLocate.js";

export interface PageResetOptions {
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  relocateSection?: () => Promise<void>;
}

export interface SectionRelocatorInput {
  page: Page;
  landingUrl: string;
  located: SectionLocateResult;
  options: SectionLocateOptions;
}

function hasOwnUrl(sectionUrl: string, landingUrl: string): boolean {
  const withoutEmptyFragment = (url: string): string => new URL(url).href.replace(/#$/, "");
  return /^https?:/i.test(sectionUrl) && withoutEmptyFragment(sectionUrl) !== withoutEmptyFragment(landingUrl);
}

export function createSectionRelocator(input: SectionRelocatorInput): (() => Promise<void>) | undefined {
  const { page, landingUrl, located, options } = input;
  if (hasOwnUrl(located.sectionUrl, landingUrl)) {
    return undefined;
  }
  return async () => {
    const { onBeforeNavigate, onBeforeAction } = options;
    if (!(await locateSection(page, located.matchedLabel, { onBeforeNavigate, onBeforeAction }))) {
      throw new Error(`section "${located.matchedLabel}" not found after resetting the page`);
    }
  };
}

export function createPageReset(page: Page, options: PageResetOptions = {}): () => Promise<void> {
  const startUrl = page.url();
  let isPageUsed = false;
  return async () => {
    if (isPageUsed && startUrl !== "about:blank") {
      await options.onBeforeNavigate?.(startUrl);
      await page.goto(startUrl);
      await page.reload();
      await settlePage(page);
      await options.relocateSection?.();
    }
    isPageUsed = true;
  };
}
