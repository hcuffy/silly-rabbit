import { hasRecordedPlaceholder, looseName, recordedName } from "@silly-rabbit/driver";
import type { SessionRecordingStep } from "@silly-rabbit/shared";
import type { FrameLocator, Locator, Page } from "playwright";
import type { PlaywrightRole } from "./happyPathExecutor.js";

export const REPLAY_TARGET_TIMEOUT_MS = 10_000;

const TEXT_ENTRY_ROLES: ReadonlySet<string> = new Set(["textbox", "searchbox", "spinbutton", "combobox"]);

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
  const exact = locateNamed(page, role, recordedName(accessibleName));
  await waitForFirstVisible(exact.byName.or(exact.byText), targetTimeoutMs);
  const exactMatch = await preferName(exact);
  if ((await exactMatch.count()) > 0 || !TEXT_ENTRY_ROLES.has(role)) {
    return exactMatch;
  }
  const loose = await preferName(locateNamed(page, role, looseName(accessibleName)));
  return (await loose.count()) === 1 ? loose : exactMatch;
}

interface ElementContext {
  hasTestId: boolean;
  hasContainerLabel: boolean;
}

interface RecordedContext {
  testId?: string;
  containerPattern?: string;
}

function readElementContexts(elements: Element[], recorded: RecordedContext): ElementContext[] {
  const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();
  const containerPattern = new RegExp(recorded.containerPattern ?? "(?!)");
  return elements.map((element) => {
    const container = element.closest("li, tr, article, fieldset, section, [role='listitem'], [role='row'], [data-testid]");
    return {
      hasTestId: element.closest("[data-testid]")?.getAttribute("data-testid") === recorded.testId,
      hasContainerLabel: Array.from(container?.querySelectorAll("*") ?? []).some((node) => containerPattern.test(collapse(node.textContent ?? ""))),
    };
  });
}

async function narrowRepeatedTarget(locator: Locator, step: SessionRecordingStep): Promise<Locator> {
  const { testId, matchIndex, matchCount } = step;
  const containerLabel = step.containerLabel && !hasRecordedPlaceholder(step.containerLabel) ? step.containerLabel : undefined;
  const hasContext = testId !== undefined || containerLabel !== undefined;
  const count = await locator.count();
  if (count === 0 || matchIndex === undefined) {
    return locator;
  }
  if (!hasContext && count !== matchCount) {
    return locator.nth(count);
  }
  const containerPattern = containerLabel === undefined ? undefined : recordedName(containerLabel).source;
  const contexts = await locator.evaluateAll(readElementContexts, { testId, containerPattern });
  let candidates = contexts.map((context, index) => ({ ...context, index }));
  if (testId !== undefined) {
    candidates = candidates.filter((candidate) => candidate.hasTestId);
  }
  if (containerLabel !== undefined) {
    candidates = candidates.filter((candidate) => candidate.hasContainerLabel);
  }
  const [only] = candidates;
  if (!only) {
    return locator.nth(count);
  }
  if (candidates.length === 1) {
    return locator.nth(only.index);
  }
  const isIndexTrustworthy = count === matchCount && candidates.some((candidate) => candidate.index === matchIndex);
  return isIndexTrustworthy ? locator.nth(matchIndex) : locator;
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
    const named = await resolveByName(scope, { role: step.role as PlaywrightRole, accessibleName: step.accessibleName, targetTimeoutMs });
    return narrowRepeatedTarget(named, step);
  }
  if (step.selectorStrategy === "css" && step.cssSelector) {
    const locator = scope.locator(step.cssSelector).filter({ visible: true });
    await waitForFirstVisible(locator, targetTimeoutMs);
    return locator;
  }
  return undefined;
}
