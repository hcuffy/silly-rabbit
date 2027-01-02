import { SafetyViolation } from "@silly-rabbit/shared";
import type { Locator, Page } from "playwright";

const VALUE_CHANGING_KEY_PATTERN = /^(?:.|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right))$/;

export interface VerifiableFocus {
  focused?: Locator;
  activeDescendant?: Locator;
}

export function isActivationKey(key: string): boolean {
  return key === "Enter" || key === "Space";
}

export function isValueChangingKey(key: string): boolean {
  return VALUE_CHANGING_KEY_PATTERN.test(key);
}

async function isFocusInsideFrame(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active?.tagName === "IFRAME" || active?.tagName === "FRAME";
  });
}

export async function readVerifiableFocus(page: Page): Promise<VerifiableFocus> {
  if (await isFocusInsideFrame(page)) {
    throw new SafetyViolation("DESTRUCTIVE_ACTION", "focus is inside a frame, so the affected control cannot be verified as safe");
  }
  const focusChain = page.locator("*:focus");
  if ((await focusChain.count()) === 0) {
    return {};
  }
  const focused = focusChain.last();
  const activeDescendantId = await focused.getAttribute("aria-activedescendant");
  if (!activeDescendantId) {
    return { focused };
  }
  const activeDescendant = page.locator(`[id=${JSON.stringify(activeDescendantId)}]`).first();
  return (await activeDescendant.count()) > 0 ? { focused, activeDescendant } : { focused };
}
