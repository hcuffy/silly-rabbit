import { assertNotDestructive } from "@silly-rabbit/shared";
import type { Locator, Page } from "playwright";
import { readLocatorDestinations, toNavigationAction } from "../agent/guardDestinations.js";
import { readFocusedGuardTarget, readLocatorGuardTarget } from "../agent/guardLabels.js";
import { PERMITTED_KEY_PATTERN } from "../agent/actionExecutor.js";
import { isActivationKey, isValueChangingKey, readVerifiableFocus, type VerifiableFocus } from "../agent/keyboardGuard.js";
import { AuthoredTestError } from "./errors.js";

const GUARDED_ROLE = "button";
const FIELD_ROLES: ReadonlySet<string> = new Set(["textbox", "searchbox", "spinbutton", "combobox", "slider"]);

function assertLabelsAreSafe(labels: readonly string[]): void {
  const readable = labels.filter((label) => label.length > 0);
  for (const label of readable.length > 0 ? readable : [""]) {
    assertNotDestructive({ role: GUARDED_ROLE, accessibleName: label });
  }
}

function assertDestinationsAreSafe(destinations: readonly string[]): void {
  for (const destination of destinations) {
    assertNotDestructive(toNavigationAction(destination));
  }
}

export function assertOptionIsSafe(option: string): void {
  assertNotDestructive({ role: "option", accessibleName: option });
}

export async function assertClickIsSafe(locator: Locator, targetText: string): Promise<void> {
  const target = await readLocatorGuardTarget(locator, "element");
  assertLabelsAreSafe([targetText, target.name, ...target.labels]);
  assertDestinationsAreSafe(await readLocatorDestinations(locator));
}

export function assertKeyIsPermitted(key: string): void {
  if (!PERMITTED_KEY_PATTERN.test(key)) {
    throw new AuthoredTestError(`key ${JSON.stringify(key)} is not permitted; use a single key without modifiers, such as Enter or Tab`);
  }
}

export async function assertActivationIsSafe(locator: Locator, targetText?: string): Promise<void> {
  const target = await readLocatorGuardTarget(locator, "element");
  if (!FIELD_ROLES.has(target.role)) {
    assertLabelsAreSafe([targetText ?? "", target.name, ...target.labels]);
    assertDestinationsAreSafe(await readLocatorDestinations(locator));
  }
}

async function assertFocusedElementIsSafe({ focused, activeDescendant }: VerifiableFocus): Promise<void> {
  for (const element of [focused, activeDescendant]) {
    if (element) {
      await assertActivationIsSafe(element);
    }
  }
}

export async function assertKeyPressIsSafe(page: Page, key: string): Promise<void> {
  const activatesControl = isActivationKey(key);
  if (!activatesControl && !isValueChangingKey(key)) {
    return;
  }
  const focus = await readVerifiableFocus(page);
  const target = await readFocusedGuardTarget(page, activatesControl ? (key === "Enter" ? "focusedEnter" : "focusedSpace") : "focusedKey");
  for (const label of target?.labels ?? []) {
    assertNotDestructive({ role: GUARDED_ROLE, accessibleName: label });
  }
  assertDestinationsAreSafe(target?.destinations ?? []);
  if (activatesControl) {
    await assertFocusedElementIsSafe(focus);
  }
}
