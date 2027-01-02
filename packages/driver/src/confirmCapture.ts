import { deriveScreenId, isFullyRendered, type CapturedObservation } from "@silly-rabbit/engine";
import type { Page } from "playwright";
import { mergeEventSignals } from "./mergeSignals.js";
import { settlePage } from "./settlePage.js";

export const CONFIRMATION_DELAY_MS = 1_000;

export type SuspectCheck = (observation: CapturedObservation) => boolean | Promise<boolean>;

export interface ConfirmCaptureInput {
  page: Page;
  capture: () => Promise<CapturedObservation>;
  isSuspect?: SuspectCheck;
  canReload?: boolean;
}

async function reloaded(page: Page): Promise<boolean> {
  return page.reload().then(
    () => true,
    () => false,
  );
}

function movedAway(earlier: CapturedObservation, later: CapturedObservation): boolean {
  const before = deriveScreenId(earlier);
  const after = deriveScreenId(later);
  return before.screenId !== after.screenId && (isFullyRendered(earlier) || before.normalizedUrl !== after.normalizedUrl);
}

function returnedToPage(earlier: CapturedObservation, later: CapturedObservation): boolean {
  const before = deriveScreenId(earlier);
  return before.screenId !== before.pageId && deriveScreenId(later).screenId === before.pageId && isFullyRendered(later);
}

export async function captureConfirmed(input: ConfirmCaptureInput): Promise<CapturedObservation> {
  const { page, capture, isSuspect = () => false, canReload = false } = input;
  let observation = await capture();
  if (!(await isSuspect(observation))) {
    return observation;
  }

  for (const shouldReload of [false, canReload]) {
    await page.waitForTimeout(CONFIRMATION_DELAY_MS);
    if (shouldReload && !(await reloaded(page))) {
      break;
    }
    await settlePage(page);
    const recapture = await capture();
    if (returnedToPage(observation, recapture) && !(await isSuspect(recapture))) {
      return { ...recapture, ...mergeEventSignals(observation, recapture), flaky: true };
    }
    if (movedAway(observation, recapture)) {
      return { ...observation, ...mergeEventSignals(observation, recapture, observation) };
    }
    observation = { ...recapture, ...mergeEventSignals(observation, recapture) };
    if (!(await isSuspect(observation))) {
      return { ...observation, flaky: true };
    }
  }
  return observation;
}

export interface RetryOnceInput<Result> {
  page: Page;
  attempt: () => Promise<Result>;
  isFinal: (error: unknown) => boolean;
}

export async function retryOnce<Result>(input: RetryOnceInput<Result>): Promise<{ result: Result; recovered: boolean }> {
  const { page, attempt, isFinal } = input;
  try {
    return { result: await attempt(), recovered: false };
  } catch (error) {
    if (isFinal(error) || page.isClosed()) {
      throw error;
    }
    await page.waitForTimeout(CONFIRMATION_DELAY_MS);
    return { result: await attempt(), recovered: true };
  }
}
