import type { ActionStep } from "@silly-rabbit/format";
import { assertAllowedUrl, assertNotDestructive, assertNotProductionUrl } from "@silly-rabbit/shared";
import { readOptionDestinations, toNavigationAction } from "../agent/guardDestinations.js";
import { isActivationKey } from "../agent/keyboardGuard.js";
import { runAssertion, type AssertionContext, type StepEvidence } from "./assertions.js";
import { assertActivationIsSafe, assertClickIsSafe, assertKeyIsPermitted, assertKeyPressIsSafe, assertOptionIsSafe } from "./guards.js";
import { resolveTarget, type ResolvedTarget, type TargetKind } from "./locators.js";

export interface StepContext extends AssertionContext {
  navigationTimeoutMs: number;
  allowedHosts: readonly string[];
  productionUrlPatterns: readonly RegExp[];
}

async function locate(context: StepContext, query: { kind: TargetKind; name: string }, evidence: StepEvidence): Promise<ResolvedTarget> {
  const target = await resolveTarget(context.page, { ...query, timeoutMs: context.timeoutMs });
  evidence.locator = target.descriptor;
  return target;
}

async function navigate(context: StepContext, path: string, evidence: StepEvidence): Promise<void> {
  const destination = new URL(path, context.baseUrl).href;
  evidence.url = destination;
  assertAllowedUrl(destination, context.allowedHosts);
  assertNotProductionUrl(destination, context.productionUrlPatterns);
  assertNotDestructive(toNavigationAction(destination));
  await context.page.goto(destination, { waitUntil: "load", timeout: context.navigationTimeoutMs });
}

async function press(context: StepContext, step: Extract<ActionStep, { press: unknown }>, evidence: StepEvidence): Promise<void> {
  const { key, target } = typeof step.press === "string" ? { key: step.press, target: undefined } : step.press;
  assertKeyIsPermitted(key);
  if (target !== undefined) {
    const { locator } = await locate(context, { kind: "press", name: target }, evidence);
    if (isActivationKey(key)) {
      await assertActivationIsSafe(locator, target);
    }
    await locator.focus({ timeout: context.timeoutMs });
  }
  await assertKeyPressIsSafe(context.page, key);
  await context.page.keyboard.press(key);
}

export async function performStep(context: StepContext, step: ActionStep, evidence: StepEvidence): Promise<void> {
  const options = { timeout: context.timeoutMs };
  if ("navigate" in step) {
    await navigate(context, step.navigate, evidence);
  } else if ("click" in step) {
    const { locator } = await locate(context, { kind: "click", name: step.click }, evidence);
    await assertClickIsSafe(locator, step.click);
    await locator.click(options);
  } else if ("hover" in step) {
    const { locator } = await locate(context, { kind: "click", name: step.hover }, evidence);
    await locator.hover(options);
  } else if ("type" in step) {
    const { locator } = await locate(context, { kind: "type", name: step.type.target }, evidence);
    await locator.fill(step.type.value, options);
  } else if ("select" in step) {
    const { locator } = await locate(context, { kind: "select", name: step.select.target }, evidence);
    assertOptionIsSafe(step.select.option);
    for (const destination of await readOptionDestinations(locator, step.select.option)) {
      assertNotDestructive(toNavigationAction(destination));
    }
    await locator.selectOption({ label: step.select.option }, options);
  } else if ("press" in step) {
    await press(context, step, evidence);
  } else if ("wait" in step) {
    await context.page.waitForTimeout(step.wait);
  } else {
    await runAssertion(context, step.assert, evidence);
  }
}
