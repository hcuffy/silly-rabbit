import { exactName } from "@silly-rabbit/driver";
import type { Locator, Page } from "playwright";
import type { PlaywrightRole } from "./happyPathExecutor.js";
import { escapeRegExp, normalizeLabelForLlmMatchComparison } from "./sectionLocateLlmFallback.js";

export async function resolveLabelLocator(page: Page, role: string, label: string): Promise<Locator | undefined> {
  const text = normalizeLabelForLlmMatchComparison(label);
  const byRole = page.getByRole(role as PlaywrightRole);
  const exact = page.getByRole(role as PlaywrightRole, { name: exactName(text) }).or(byRole.filter({ hasText: exactName(text) }));
  if ((await exact.count()) > 0) {
    return exact.first();
  }
  const partial = byRole.filter({ hasText: new RegExp(escapeRegExp(text), "i") });
  return (await partial.count()) === 1 ? partial : undefined;
}
