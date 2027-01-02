import { REDACTED_PASSWORD_VALUE } from "@silly-rabbit/shared";
import type { Locator } from "playwright";
import { buildStepFailureFinding, describeStepSelector, describeUnguardable } from "./replayFindings.js";
import { guardReplayElement, pressRecordedKey } from "./replayKeyPress.js";
import { REPLAY_TARGET_TIMEOUT_MS, resolveReplayLocator } from "./replayLocator.js";
import { hasReachedUrl, isCausedByRecordedAction, trackNavigationCause } from "./replayNavigation.js";
import { uploadPlaceholderFiles } from "./replayUpload.js";
import type { SessionReplayStepInput, SessionReplayStepResult } from "./sessionReplayExecutor.js";

async function applyElementAction(locator: Locator, input: SessionReplayStepInput): Promise<void> {
  const { step } = input;
  if (step.action === "click") {
    await locator.click();
  } else if (step.action === "check") {
    await locator.setChecked(step.value === "true");
  } else if (step.action === "select") {
    const values = step.values ?? [];
    for (const value of values) {
      await input.onBeforeAction?.({ role: "option", accessibleName: value });
    }
    await locator.selectOption(values);
  } else if (step.action === "press") {
    await pressRecordedKey(locator, step.value, input.onBeforeAction);
  }
}

export async function performStepAction(input: SessionReplayStepInput): Promise<SessionReplayStepResult | undefined> {
  const { page, step } = input;

  if (step.action === "navigate") {
    if (!step.value) {
      return { status: "drift", findings: [buildStepFailureFinding(input, "recorded navigate step has no URL")] };
    }
    if (isCausedByRecordedAction(page, step)) {
      const timeoutMs = input.targetTimeoutMs ?? REPLAY_TARGET_TIMEOUT_MS;
      if (await hasReachedUrl(page, step.value, timeoutMs)) {
        return undefined;
      }
      const reason = `the recorded action did not navigate to ${step.value}, page is at ${page.url()}`;
      return { status: "drift", findings: [buildStepFailureFinding(input, reason)] };
    }
    await input.onBeforeNavigate?.(step.value);
    await input.onBeforeAction?.({ role: "navigation", accessibleName: "", targetUrl: step.value });
    await page.goto(step.value);
    return undefined;
  }

  if (step.action === "fill" && step.value === REDACTED_PASSWORD_VALUE) {
    return { status: "skipped", findings: [] };
  }

  trackNavigationCause(page, step);

  if (step.action === "press" && step.value === "Escape") {
    await page.keyboard.press("Escape");
    return undefined;
  }

  const locator = await resolveReplayLocator(page, step, input.targetTimeoutMs);
  if (!locator) {
    return { status: "drift", findings: [buildStepFailureFinding(input, "recorded step has no usable selector information")] };
  }

  const count = await locator.count();
  if (count === 0) {
    return { status: "drift", findings: [buildStepFailureFinding(input, `selector no longer resolves (${describeStepSelector(step)})`)] };
  }
  if (count > 1) {
    return {
      status: "drift",
      findings: [buildStepFailureFinding(input, `selector resolves ambiguously, ${count} matches (${describeStepSelector(step)})`)],
    };
  }

  if (step.action === "upload") {
    await uploadPlaceholderFiles(locator, step);
    return undefined;
  }
  if (step.action === "fill") {
    if (step.value !== undefined) {
      await locator.fill(step.value);
    }
    return undefined;
  }
  if (step.selectorStrategy !== "role" || !step.role || !step.accessibleName) {
    return { status: "drift", findings: [buildStepFailureFinding(input, describeUnguardable(step))] };
  }
  await guardReplayElement(locator, { role: step.role, accessibleName: step.accessibleName }, input.onBeforeAction);
  await applyElementAction(locator, input);

  return undefined;
}
