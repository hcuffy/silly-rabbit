import { assertNotDestructive, SafetyViolation } from "@silly-rabbit/shared";
import type { Locator, Page } from "playwright";
import { readFocusedGuardTarget, readLocatorGuardTarget } from "../agent/guardLabels.js";
import { PERMITTED_KEY_PATTERN } from "../agent/actionExecutor.js";
import { AuthoredTestError } from "./errors.js";

const GUARDED_ROLE = "button";
const FIELD_ROLES: ReadonlySet<string> = new Set(["textbox", "searchbox", "spinbutton", "combobox", "slider"]);
const FRAME_SELECTOR = "iframe, frame";

function assertLabelsAreSafe(labels: readonly string[]): void {
  const readable = labels.filter((label) => label.length > 0);
  for (const label of readable.length > 0 ? readable : [""]) {
    assertNotDestructive({ role: GUARDED_ROLE, accessibleName: label });
  }
}

export async function assertClickIsSafe(locator: Locator, targetText: string): Promise<void> {
  const target = await readLocatorGuardTarget(locator, "element");
  assertLabelsAreSafe([targetText, target.name, ...target.labels]);
}

export function assertKeyIsPermitted(key: string): void {
  if (!PERMITTED_KEY_PATTERN.test(key)) {
    throw new AuthoredTestError(`key ${JSON.stringify(key)} is not permitted; use a single key without modifiers, such as Enter or Tab`);
  }
}

export function isActivationKey(key: string): boolean {
  return key === "Enter" || key === "Space";
}

export async function assertActivationIsSafe(locator: Locator, targetText?: string): Promise<void> {
  const target = await readLocatorGuardTarget(locator, "element");
  if (!FIELD_ROLES.has(target.role)) {
    assertLabelsAreSafe([targetText ?? "", target.name, ...target.labels]);
  }
}

async function assertFocusedElementIsSafe(page: Page): Promise<void> {
  const focusChain = page.locator("*:focus");
  if ((await focusChain.count()) === 0) {
    return;
  }
  const focused = focusChain.last();
  if (await focused.and(page.locator(FRAME_SELECTOR)).count()) {
    throw new SafetyViolation("DESTRUCTIVE_ACTION", "focus is inside a frame, so the activated control cannot be verified as safe");
  }
  await assertActivationIsSafe(focused);
  const activeDescendant = await focused.getAttribute("aria-activedescendant");
  if (activeDescendant) {
    await assertActivationIsSafe(page.locator(`[id=${JSON.stringify(activeDescendant)}]`).first());
  }
}

export async function assertKeyPressIsSafe(page: Page, key: string): Promise<void> {
  if (!isActivationKey(key)) {
    return;
  }
  const target = await readFocusedGuardTarget(page, key === "Enter" ? "focusedEnter" : "focusedSpace");
  for (const label of target?.labels ?? []) {
    assertNotDestructive({ role: GUARDED_ROLE, accessibleName: label });
  }
  await assertFocusedElementIsSafe(page);
}
