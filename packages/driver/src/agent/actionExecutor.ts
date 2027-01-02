import { describeAction, type ActionOutcome } from "@silly-rabbit/engine";
import {
  isActionKindAllowed,
  SafetyViolation,
  type ActionDescriptor,
  type AgentAction,
  type AgentActionKind,
  type AllowedActions,
} from "@silly-rabbit/shared";
import type { Locator, Page } from "playwright";
import { readFocusedGuardTarget, readLocatorGuardTarget, readPointGuardTarget, type GuardTarget } from "./guardLabels.js";
import { readLocatorDestinations, readOptionDestinations, toNavigationAction } from "./guardDestinations.js";
import { isActivationKey, isValueChangingKey, readVerifiableFocus } from "./keyboardGuard.js";
import { EXCLUDED_ROUTE_DETAIL, leaveExcludedRoute } from "./excludedRoute.js";
import { assertScenarioTargets, isTargetAllowlistActive } from "./scenarioGuard.js";
import { AgentActionError, resolveTarget } from "./semanticLocator.js";

export const PERMITTED_KEY_PATTERN = /^(?:[A-Za-z0-9]|Enter|Tab|Escape|Backspace|Delete|Space|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right))$/;
const GUARDED_CONTROL_ROLE = "button";
const POST_ACTION_SETTLE_TIMEOUT_MS = 3000;

type ActionResult = Pick<ActionOutcome, "status" | "detail" | "guard">;

export interface ActionContext {
  page: Page;
  baseUrl: string;
  actionTimeoutMs: number;
  visionAvailable: boolean;
  allowedKinds: ReadonlySet<AgentActionKind>;
  allowedActions?: AllowedActions;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
  takeExcludedVisit?: () => boolean;
}

async function guardLocator(context: ActionContext, descriptor: ActionDescriptor, locator: Locator): Promise<void> {
  await context.onBeforeAction?.(descriptor);
  const target = await readLocatorGuardTarget(locator, "element");
  const readLabels = [...new Set([...target.labels, target.name])].filter((label) => label.length > 0);
  for (const label of readLabels.length > 0 ? readLabels : [""]) {
    if (label !== descriptor.accessibleName) {
      await context.onBeforeAction?.({ role: descriptor.role, accessibleName: label });
    }
  }
  await guardDestinations(context, await readLocatorDestinations(locator));
  assertScenarioTargets(context.allowedActions, [target]);
}

async function guardDestinations(context: ActionContext, destinations: readonly string[]): Promise<void> {
  for (const destination of destinations) {
    await context.onBeforeAction?.(toNavigationAction(destination));
  }
}

async function guardSelection(context: ActionContext, option: string, locator: Locator): Promise<void> {
  await guardScenarioOnly(context, locator);
  await context.onBeforeAction?.({ role: "option", accessibleName: option });
  await guardDestinations(context, [...(await readOptionDestinations(locator, option)), ...(await readLocatorDestinations(locator))]);
}

async function guardScenarioOnly(context: ActionContext, locator: Locator): Promise<void> {
  if (isTargetAllowlistActive(context.allowedActions)) {
    assertScenarioTargets(context.allowedActions, [await readLocatorGuardTarget(locator, "element")]);
  }
}

async function guardActiveDescendant(context: ActionContext, locator: Locator): Promise<void> {
  const target = await readLocatorGuardTarget(locator, "element");
  await guardLabels(context, [...new Set([...target.labels, target.name])]);
  await guardDestinations(context, await readLocatorDestinations(locator));
}

async function guardKeyPress(context: ActionContext, key: string): Promise<void> {
  const activatesControl = isActivationKey(key);
  const affectsControl = activatesControl || isValueChangingKey(key);
  const focus = affectsControl ? await readVerifiableFocus(context.page) : {};
  const target = await readFocusedGuardTarget(context.page, activatesControl ? (key === "Enter" ? "focusedEnter" : "focusedSpace") : "focusedKey");
  if (affectsControl) {
    await guardLabels(context, target?.labels ?? []);
  }
  await guardDestinations(context, target?.destinations ?? []);
  if (activatesControl && focus.activeDescendant) {
    await guardActiveDescendant(context, focus.activeDescendant);
  }
  assertScenarioTargets(context.allowedActions, target ? [target, ...target.effectTargets] : undefined);
}

async function guardLabels(context: ActionContext, labels: readonly string[]): Promise<void> {
  for (const label of labels) {
    await context.onBeforeAction?.({ role: GUARDED_CONTROL_ROLE, accessibleName: label });
  }
}

async function clickAtCoordinates(context: ActionContext, x: number, y: number): Promise<void> {
  if (!context.visionAvailable) {
    throw new AgentActionError("coordinate clicks are only allowed on a turn whose observation included a screenshot");
  }
  const viewport = context.page.viewportSize();
  if (viewport && (x >= viewport.width || y >= viewport.height)) {
    throw new AgentActionError(`(${x}, ${y}) is outside the ${viewport.width}x${viewport.height} viewport`);
  }
  const target: GuardTarget | undefined = await readPointGuardTarget(context.page, x, y);
  await guardLabels(context, target?.labels ?? [""]);
  await guardDestinations(context, target?.destinations ?? []);
  assertScenarioTargets(context.allowedActions, target ? [target] : undefined);
  await context.page.mouse.click(x, y);
}

async function navigateWithinOrigin(context: ActionContext, path: string): Promise<void> {
  const base = new URL(context.baseUrl);
  const destination = new URL(path, base);
  if (destination.origin !== base.origin) {
    throw new AgentActionError(`navigation to ${destination.origin} is outside the target origin`);
  }
  await context.onBeforeNavigate?.(destination.toString());
  await guardDestinations(context, [destination.toString()]);
  await context.page.goto(destination.toString(), { waitUntil: "load", timeout: context.actionTimeoutMs * 4 });
}

async function performAction(context: ActionContext, action: AgentAction): Promise<void> {
  const { page, actionTimeoutMs } = context;
  switch (action.kind) {
    case "click": {
      const locator = await resolveTarget(page, action.target, actionTimeoutMs);
      await guardLocator(context, { role: GUARDED_CONTROL_ROLE, accessibleName: action.target.value }, locator);
      await locator.click({ timeout: actionTimeoutMs });
      return;
    }
    case "fill": {
      const locator = await resolveTarget(page, action.target, actionTimeoutMs);
      await guardScenarioOnly(context, locator);
      await locator.fill(action.text, { timeout: actionTimeoutMs });
      return;
    }
    case "select": {
      const locator = await resolveTarget(page, action.target, actionTimeoutMs);
      await guardSelection(context, action.option, locator);
      await locator.selectOption({ label: action.option }, { timeout: actionTimeoutMs });
      return;
    }
    case "press": {
      if (!PERMITTED_KEY_PATTERN.test(action.key)) {
        throw new AgentActionError(`key "${action.key}" is not permitted; use a single key without modifiers`);
      }
      await guardKeyPress(context, action.key);
      await page.keyboard.press(action.key);
      return;
    }
    case "navigate":
      await navigateWithinOrigin(context, action.path);
      return;
    case "wait":
      await page.waitForTimeout(action.milliseconds);
      return;
    case "click_at":
      await clickAtCoordinates(context, action.x, action.y);
      return;
  }
}

function describeFailure(error: unknown): ActionResult {
  if (error instanceof SafetyViolation) {
    return { status: "blocked", detail: `blocked by safety policy: ${error.message}`, guard: error.guard };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { status: "failed", detail: message.split("\n")[0] ?? message };
}

async function attemptAction(context: ActionContext, action: AgentAction): Promise<ActionResult> {
  try {
    await performAction(context, action);
    await context.page.waitForLoadState("domcontentloaded", { timeout: POST_ACTION_SETTLE_TIMEOUT_MS }).catch(() => undefined);
    return { status: "ok" };
  } catch (error) {
    return describeFailure(error);
  }
}

export async function executeActionBatch(context: ActionContext, actions: readonly AgentAction[]): Promise<ActionOutcome[]> {
  const outcomes: ActionOutcome[] = [];
  let halted = false;
  for (const [index, action] of actions.entries()) {
    const description = describeAction(action);
    if (halted) {
      outcomes.push({ index, kind: action.kind, description, status: "skipped" });
      continue;
    }
    if (!context.allowedKinds.has(action.kind) || !isActionKindAllowed(context.allowedActions, action.kind)) {
      outcomes.push({
        index,
        kind: action.kind,
        description,
        status: "blocked",
        detail: `${action.kind} actions are not permitted for this scenario`,
        guard: "SCENARIO_ALLOWLIST",
      });
      halted = true;
      continue;
    }
    const urlBefore = context.page.url();
    const attempted = await attemptAction(context, action);
    const excluded = await leaveExcludedRoute(context.page, urlBefore, context.takeExcludedVisit);
    const result: ActionResult = excluded ? { status: "blocked", detail: EXCLUDED_ROUTE_DETAIL } : attempted;
    const navigated = result.status === "ok" && context.page.url() !== urlBefore;
    outcomes.push({
      index,
      kind: action.kind,
      description,
      ...result,
      ...(navigated ? { detail: "navigation occurred; remaining actions skipped" } : {}),
    });
    halted = navigated || result.status !== "ok";
  }
  return outcomes;
}
