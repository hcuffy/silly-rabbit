import { exactName } from "@silly-rabbit/driver";
import type { SessionRecordingStep } from "@silly-rabbit/shared";
import type { Locator, Page } from "playwright";
import type { PlaywrightRole } from "./happyPathExecutor.js";

export const REPLAY_TARGET_TIMEOUT_MS = 10_000;

async function waitForFirstVisible(locator: Locator, timeoutMs: number): Promise<void> {
  await locator
    .first()
    .waitFor({ state: "visible", timeout: timeoutMs })
    .catch(() => undefined);
}

export async function resolveReplayLocator(
  page: Page,
  step: SessionRecordingStep,
  targetTimeoutMs = REPLAY_TARGET_TIMEOUT_MS,
): Promise<Locator | undefined> {
  if (step.selectorStrategy === "role" && step.role && step.accessibleName) {
    const role = step.role as PlaywrightRole;
    const name = exactName(step.accessibleName);
    const byName = page.getByRole(role, { name }).filter({ visible: true });
    const byText = page.getByRole(role).filter({ hasText: name, visible: true });
    await waitForFirstVisible(byName.or(byText), targetTimeoutMs);
    return (await byName.count()) > 0 ? byName : byText;
  }
  if (step.selectorStrategy === "css" && step.cssSelector) {
    const locator = page.locator(step.cssSelector).filter({ visible: true });
    await waitForFirstVisible(locator, targetTimeoutMs);
    return locator;
  }
  return undefined;
}
