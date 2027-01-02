import { ID_PATTERNS, normalizeUrl, ROUTE_FRAGMENT, TIME_PATTERNS, VOLATILE_VALUE_PATTERNS } from "@silly-rabbit/engine";
import { redactUrlCredentials, type SessionRecordingStep } from "@silly-rabbit/shared";
import type { Frame, Page } from "playwright";

const NAVIGATION_CAUSE_WINDOW_MS = 5000;
const NAVIGATING_ACTIONS: ReadonlySet<SessionRecordingStep["action"]> = new Set(["click", "press", "check", "select"]);

interface NavigationCause {
  step: SessionRecordingStep;
  previousUrl: string;
  visitedUrls: string[];
}

const causeByPage = new WeakMap<Page, NavigationCause>();

export function trackNavigationCause(page: Page, step: SessionRecordingStep): void {
  const known = causeByPage.get(page);
  if (known) {
    known.step = step;
    known.previousUrl = page.url();
    known.visitedUrls.length = 0;
    return;
  }
  const cause: NavigationCause = { step, previousUrl: page.url(), visitedUrls: [] };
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
const LONG_RECORD_NUMBER = /\b\d{5,}\b/g;
const VOLATILE_PATTERNS = [...TIME_PATTERNS, ...ID_PATTERNS, ...VOLATILE_VALUE_PATTERNS, LONG_RECORD_NUMBER];

function maskVolatile(value: string): string {
  return VOLATILE_PATTERNS.reduce((masked, pattern) => masked.replace(pattern, "<VOLATILE>"), value);
}

function queryAndFragmentParts(rawUrl: string): string[] {
  const url = new URL(rawUrl);
  const isRoute = ROUTE_FRAGMENT.test(url.hash);
  const [routePath = "", routeQuery = ""] = url.hash.split("?");
  const parameters = [...url.searchParams, ...new URLSearchParams(isRoute ? routeQuery : "")];
  const fragment = isRoute ? "" : maskVolatile(routePath);
  return [fragment, ...parameters.flatMap(([name, value]) => [name, REDACTED_PART.test(value) ? value : maskVolatile(value)])];
}

function comparableParts(rawUrl: string): string[] {
  return [...normalizeUrl(rawUrl).split("/"), ...queryAndFragmentParts(rawUrl)];
}

function matchesRecordedUrl(actualUrl: string, expectedUrl: string): boolean {
  const actual = comparableParts(actualUrl);
  const expected = comparableParts(expectedUrl);
  return actual.length === expected.length && expected.every((part, index) => REDACTED_PART.test(part) || part === actual[index]);
}

export async function hasReachedUrl(page: Page, expectedUrl: string, timeoutMs: number): Promise<boolean> {
  const cause = causeByPage.get(page);
  const previousUrl = cause?.previousUrl;
  const isSameAsBefore = (url: string): boolean => url === previousUrl;
  const mustChange = previousUrl !== undefined && redactUrlCredentials(previousUrl) !== new URL(expectedUrl).href;
  const isExpected = (url: string): boolean => matchesRecordedUrl(url, expectedUrl) && !(mustChange && isSameAsBefore(url));
  if (cause?.visitedUrls.some(isExpected)) {
    return true;
  }
  return page
    .waitForURL((url) => isExpected(url.href), { timeout: timeoutMs, waitUntil: "commit" })
    .then(() => true)
    .catch(() => false);
}
