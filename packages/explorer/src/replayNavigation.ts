import { normalizeUrl } from "@silly-rabbit/engine";
import type { SessionRecordingStep } from "@silly-rabbit/shared";
import type { Frame, Page } from "playwright";

const NAVIGATION_CAUSE_WINDOW_MS = 5000;
const NAVIGATING_ACTIONS: ReadonlySet<SessionRecordingStep["action"]> = new Set(["click", "press", "check", "select"]);

interface NavigationCause {
  step: SessionRecordingStep;
  visitedUrls: string[];
}

const causeByPage = new WeakMap<Page, NavigationCause>();

export function trackNavigationCause(page: Page, step: SessionRecordingStep): void {
  const known = causeByPage.get(page);
  if (known) {
    known.step = step;
    known.visitedUrls.length = 0;
    return;
  }
  const cause: NavigationCause = { step, visitedUrls: [] };
  causeByPage.set(page, cause);
  page.on("framenavigated", (frame: Frame) => {
    if (frame === page.mainFrame()) {
      cause.visitedUrls.push(frame.url());
    }
  });
}

export function isCausedByRecordedAction(page: Page, navigation: SessionRecordingStep): boolean {
  const cause = causeByPage.get(page);
  return (
    !navigation.direct &&
    cause !== undefined &&
    NAVIGATING_ACTIONS.has(cause.step.action) &&
    navigation.timestampOffsetMs - cause.step.timestampOffsetMs <= NAVIGATION_CAUSE_WINDOW_MS
  );
}

const REDACTED_PART = /\[REDACTED\]|%5BREDACTED%5D/i;

function matchesRecordedUrl(actualUrl: string, expectedUrl: string): boolean {
  const actual = normalizeUrl(actualUrl).split("/");
  const expected = normalizeUrl(expectedUrl).split("/");
  return actual.length === expected.length && expected.every((part, index) => REDACTED_PART.test(part) || part === actual[index]);
}

export async function hasReachedUrl(page: Page, expectedUrl: string, timeoutMs: number): Promise<boolean> {
  const isExpected = (url: string): boolean => matchesRecordedUrl(url, expectedUrl);
  if (causeByPage.get(page)?.visitedUrls.some(isExpected)) {
    return true;
  }
  return page
    .waitForURL((url) => isExpected(url.href), { timeout: timeoutMs, waitUntil: "commit" })
    .then(() => true)
    .catch(() => false);
}
