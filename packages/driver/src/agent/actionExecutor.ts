import { describeAction, type ActionOutcome } from "@silly-rabbit/engine";
import { SafetyViolation, type ActionDescriptor, type AgentAction, type AgentActionKind } from "@silly-rabbit/shared";
import type { Locator, Page } from "playwright";
import { readFocusedGuardLabels, readLocatorGuardLabel, readPointGuardLabels } from "./guardLabels.js";
import { AgentActionError, resolveTarget } from "./semanticLocator.js";

const PERMITTED_KEY_PATTERN = /^(?:[A-Za-z0-9]|Enter|Tab|Escape|Backspace|Delete|Space|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right))$/;
const GUARDED_CONTROL_ROLE = "button";
const POST_ACTION_SETTLE_TIMEOUT_MS = 3000;

export interface ActionContext {
  page: Page;
  baseUrl: string;
  actionTimeoutMs: number;
  visionAvailable: boolean;
  allowedKinds: ReadonlySet<AgentActionKind>;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
}

async function guardLocator(context: ActionContext, descriptor: ActionDescriptor, locator: Locator): Promise<void> {
  await context.onBeforeAction?.(descriptor);
  const label = await readLocatorGuardLabel(locator, "own");
  if (label.length > 0 && label !== descriptor.accessibleName) {
    await context.onBeforeAction?.({ role: descriptor.role, accessibleName: label });
  }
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
  await guardLabels(context, await readPointGuardLabels(context.page, x, y));
  await context.page.mouse.click(x, y);
}

async function navigateWithinOrigin(context: ActionContext, path: string): Promise<void> {
  const base = new URL(context.baseUrl);
  const destination = new URL(path, base);
  if (destination.origin !== base.origin) {
    throw new AgentActionError(`navigation to ${destination.origin} is outside the target origin`);
  }
  await context.onBeforeNavigate?.(destination.toString());
  await context.page.goto(destination.toString(), { waitUntil: "load", timeout: context.actionTimeoutMs * 4 });
}

async function performAction(context: ActionContext, action: AgentAction): Promise<void> {
  const { page, actionTimeoutMs } = context;
  switch (action.kind) {
    case "click": {
      const locator = await resolveTarget(page, action.target, actionTimeoutMs);
      const role = action.target.by === "role" ? (action.target.role ?? GUARDED_CONTROL_ROLE) : GUARDED_CONTROL_ROLE;
      await guardLocator(context, { role, accessibleName: action.target.value }, locator);
      await locator.click({ timeout: actionTimeoutMs });
      return;
    }
    case "fill": {
      const locator = await resolveTarget(page, action.target, actionTimeoutMs);
      await locator.fill(action.text, { timeout: actionTimeoutMs });
      return;
    }
    case "select": {
      const locator = await resolveTarget(page, action.target, actionTimeoutMs);
      await locator.selectOption({ label: action.option }, { timeout: actionTimeoutMs });
      return;
    }
    case "press": {
      if (!PERMITTED_KEY_PATTERN.test(action.key)) {
        throw new AgentActionError(`key "${action.key}" is not permitted; use a single key without modifiers`);
      }
      if (action.key === "Enter" || action.key === "Space") {
        await guardLabels(context, await readFocusedGuardLabels(page, action.key === "Enter" ? "focusedEnter" : "focusedSpace"));
      }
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

function describeFailure(error: unknown): { status: "failed" | "blocked"; detail: string } {
  if (error instanceof SafetyViolation) {
    return { status: "blocked", detail: `blocked by safety policy: ${error.message}` };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { status: "failed", detail: message.split("\n")[0] ?? message };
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
    if (!context.allowedKinds.has(action.kind)) {
      outcomes.push({
        index,
        kind: action.kind,
        description,
        status: "blocked",
        detail: `${action.kind} actions are not permitted for this scenario`,
      });
      halted = true;
      continue;
    }
    const urlBefore = context.page.url();
    try {
      await performAction(context, action);
      await context.page.waitForLoadState("domcontentloaded", { timeout: POST_ACTION_SETTLE_TIMEOUT_MS }).catch(() => undefined);
      const navigated = context.page.url() !== urlBefore;
      outcomes.push({
        index,
        kind: action.kind,
        description,
        status: "ok",
        ...(navigated ? { detail: "navigation occurred; remaining actions skipped" } : {}),
      });
      halted = navigated;
    } catch (error) {
      outcomes.push({ index, kind: action.kind, description, ...describeFailure(error) });
      halted = true;
    }
  }
  return outcomes;
}
