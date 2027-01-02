import { exactName, looseName } from "@silly-rabbit/driver";
import type { SessionRecordingStep } from "@silly-rabbit/shared";
import type { FrameLocator, Locator, Page } from "playwright";
import type { PlaywrightRole } from "./happyPathExecutor.js";

export const REPLAY_TARGET_TIMEOUT_MS = 10_000;

async function waitForFirstVisible(locator: Locator, timeoutMs: number): Promise<void> {
  await locator
    .first()
    .waitFor({ state: "visible", timeout: timeoutMs })
    .catch(() => undefined);
}

interface NamedTarget {
  role: PlaywrightRole;
  accessibleName: string;
  targetTimeoutMs: number;
}

type LocatorScope = Page | FrameLocator;

function locateNamed(page: LocatorScope, role: PlaywrightRole, name: RegExp): { byName: Locator; byText: Locator } {
  return {
    byName: page.getByRole(role, { name }).filter({ visible: true }),
    byText: page.getByRole(role).filter({ hasText: name, visible: true }),
  };
}

async function preferName({ byName, byText }: { byName: Locator; byText: Locator }): Promise<Locator> {
  return (await byName.count()) > 0 ? byName : byText;
}

async function resolveByName(page: LocatorScope, target: NamedTarget): Promise<Locator> {
  const { role, accessibleName, targetTimeoutMs } = target;
  const exact = locateNamed(page, role, exactName(accessibleName));
  await waitForFirstVisible(exact.byName.or(exact.byText), targetTimeoutMs);
  const exactMatch = await preferName(exact);
  return (await exactMatch.count()) > 0 ? exactMatch : preferName(locateNamed(page, role, looseName(accessibleName)));
}

export async function resolveReplayLocator(
  page: Page,
  step: SessionRecordingStep,
  targetTimeoutMs = REPLAY_TARGET_TIMEOUT_MS,
): Promise<Locator | undefined> {
  const scope = (step.frameSelectors ?? []).reduce<LocatorScope>((current, selector) => current.frameLocator(selector), page);
  if (step.action === "upload" && step.cssSelector) {
    const locator = scope.locator(step.cssSelector);
    await locator
      .first()
      .waitFor({ state: "attached", timeout: targetTimeoutMs })
      .catch(() => undefined);
    return locator;
  }
  if (step.selectorStrategy === "role" && step.role && step.accessibleName) {
    return resolveByName(scope, { role: step.role as PlaywrightRole, accessibleName: step.accessibleName, targetTimeoutMs });
  }
  if (step.selectorStrategy === "css" && step.cssSelector) {
    const locator = scope.locator(step.cssSelector).filter({ visible: true });
    await waitForFirstVisible(locator, targetTimeoutMs);
    return locator;
  }
  return undefined;
}
