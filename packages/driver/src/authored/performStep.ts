import type { ActionStep } from "@silly-rabbit/format";
import type { Locator } from "playwright";
import { assertAllowedUrl, assertNotDestructive, assertNotProductionUrl, SafetyViolation } from "@silly-rabbit/shared";
import { readOptionDestinations, toNavigationAction } from "../agent/guardDestinations.js";
import { isActivationKey } from "../agent/keyboardGuard.js";
import { runAssertion, type AssertionContext, type AssertionRequest, type StepEvidence } from "./assertions.js";
import { assertActivationIsSafe, assertClickIsSafe, assertKeyIsPermitted, assertKeyPressIsSafe, assertOptionIsSafe } from "./guards.js";
import { resolveTarget, type ResolvedTarget, type TargetKind } from "./locators.js";
import { modifiersOf } from "./modifiers.js";
import type { TargetModifiers } from "./types.js";

export interface StepContext extends AssertionContext {
  navigationTimeoutMs: number;
  allowedHosts: readonly string[];
  productionUrlPatterns: readonly RegExp[];
  allowDestructive?: boolean;
}

interface TargetRequest {
  kind: TargetKind;
  name: string;
  modifiers: TargetModifiers;
}

function assertDestinationIsAllowed(context: StepContext, url: string): void {
  assertAllowedUrl(url, context.allowedHosts);
  assertNotProductionUrl(url, context.productionUrlPatterns);
}

async function assertFrameIsAllowed(context: StepContext, locator: Locator): Promise<void> {
  const element = await locator.elementHandle({ timeout: context.timeoutMs });
  const url = (await element?.ownerFrame())?.url() ?? "";
  await element?.dispose();
  if (/^https?:/.test(url)) {
    assertDestinationIsAllowed(context, url);
  }
}

async function assertAssertionFrameIsAllowed(context: StepContext, frame: string | undefined): Promise<void> {
  if (frame === undefined) {
    return;
  }
  const body = context.page.frameLocator(frame).locator("body");
  if ((await body.count()) > 0) {
    await assertFrameIsAllowed(context, body);
  }
}

async function assertInAllowedFrame(context: StepContext, request: AssertionRequest, evidence: StepEvidence): Promise<void> {
  const { frame } = request.modifiers;
  await assertAssertionFrameIsAllowed(context, frame);
  try {
    await runAssertion(context, request, evidence);
  } finally {
    await assertAssertionFrameIsAllowed(context, frame);
  }
}

async function locate(context: StepContext, request: TargetRequest, evidence: StepEvidence): Promise<ResolvedTarget> {
  const target = await resolveTarget(context.page, { ...request, timeoutMs: context.timeoutMs });
  evidence.locator = target.descriptor;
  if (request.modifiers.frame !== undefined) {
    await assertFrameIsAllowed(context, target.locator);
  }
  return target;
}

async function guardDestructive(isAllowed: boolean, guard: () => void | Promise<void>): Promise<void> {
  if (isAllowed) {
    return;
  }
  try {
    await guard();
  } catch (error) {
    if (error instanceof SafetyViolation && error.guard === "DESTRUCTIVE_ACTION") {
      throw new SafetyViolation(error.guard, `${error.message}. Set allowDestructive: true on this step or test to permit it`);
    }
    throw error;
  }
}

async function assertSelectIsSafe(locator: Locator, option: string): Promise<void> {
  assertOptionIsSafe(option);
  for (const destination of await readOptionDestinations(locator, option)) {
    assertNotDestructive(toNavigationAction(destination));
  }
}

async function navigate(context: StepContext, path: string, evidence: StepEvidence): Promise<void> {
  const destination = new URL(path, context.baseUrl).href;
  evidence.url = destination;
  assertDestinationIsAllowed(context, destination);
  await guardDestructive(context.allowDestructive ?? false, () => assertNotDestructive(toNavigationAction(destination)));
  await context.page.goto(destination, { waitUntil: "load", timeout: context.navigationTimeoutMs });
}

async function press(context: StepContext, step: Extract<ActionStep, { press: unknown }>, evidence: StepEvidence): Promise<void> {
  const { key, target } = typeof step.press === "string" ? { key: step.press, target: undefined } : step.press;
  const isAllowed = step.allowDestructive ?? context.allowDestructive ?? false;
  assertKeyIsPermitted(key);
  if (target !== undefined) {
    const { locator } = await locate(context, { kind: "press", name: target, modifiers: modifiersOf(step) }, evidence);
    if (isActivationKey(key)) {
      await guardDestructive(isAllowed, () => assertActivationIsSafe(locator, target));
    }
    await locator.focus({ timeout: context.timeoutMs });
  }
  await guardDestructive(isAllowed, () => assertKeyPressIsSafe(context.page, key));
  await context.page.keyboard.press(key);
}

export async function performStep(context: StepContext, step: ActionStep, evidence: StepEvidence): Promise<void> {
  const options = { timeout: context.timeoutMs };
  const modifiers = modifiersOf(step);
  if ("navigate" in step) {
    await navigate(context, step.navigate, evidence);
  } else if ("click" in step) {
    const { locator } = await locate(context, { kind: "click", name: step.click, modifiers }, evidence);
    await guardDestructive(step.allowDestructive ?? context.allowDestructive ?? false, () => assertClickIsSafe(locator, step.click));
    await locator.click(options);
  } else if ("hover" in step) {
    const { locator } = await locate(context, { kind: "click", name: step.hover, modifiers }, evidence);
    await locator.hover(options);
  } else if ("type" in step) {
    const { locator } = await locate(context, { kind: "type", name: step.type.target, modifiers }, evidence);
    await locator.fill(step.type.value, options);
  } else if ("select" in step) {
    const { locator } = await locate(context, { kind: "select", name: step.select.target, modifiers }, evidence);
    await guardDestructive(context.allowDestructive ?? false, () => assertSelectIsSafe(locator, step.select.option));
    await locator.selectOption({ label: step.select.option }, options);
  } else if ("press" in step) {
    await press(context, step, evidence);
  } else if ("wait" in step) {
    await context.page.waitForTimeout(step.wait);
  } else {
    await assertInAllowedFrame(context, { assertion: step.assert, modifiers }, evidence);
  }
}
