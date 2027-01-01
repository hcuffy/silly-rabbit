import { assertNotDestructive } from "@silly-rabbit/shared";
import type { Locator, Page } from "playwright";
import { readFocusedGuardTarget, readLocatorGuardTarget } from "../agent/guardLabels.js";

const GUARDED_ROLE = "button";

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

export async function assertKeyPressIsSafe(page: Page, key: string): Promise<void> {
  const pressed = key.split("+").at(-1) ?? key;
  const isEnter = pressed === "Enter" || pressed === "NumpadEnter";
  if (!isEnter && pressed !== "Space" && pressed !== " ") {
    return;
  }
  const target = await readFocusedGuardTarget(page, isEnter ? "focusedEnter" : "focusedSpace");
  for (const label of target?.labels ?? []) {
    assertNotDestructive({ role: GUARDED_ROLE, accessibleName: label });
  }
}
