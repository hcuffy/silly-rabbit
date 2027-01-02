import { expect } from "@playwright/test";
import type { ActionStep } from "@silly-rabbit/format";
import type { Page } from "playwright";
import { describeActualState } from "./actualState.js";
import { runAxeAssertion, runStateAssertion, runValueAssertion } from "./elementAssertions.js";
import { AuthoredTestError } from "./errors.js";
import { buildLocator, buildScopeLocator, describeAssertionRole } from "./locators.js";
import type { AiAssertionVerifier, ResolvedLocator, TargetModifiers } from "./types.js";

export type Assertion = Extract<ActionStep, { assert: unknown }>["assert"];

export interface AssertionContext {
  page: Page;
  baseUrl: string;
  timeoutMs: number;
  aiVerifier?: AiAssertionVerifier;
}

export interface StepEvidence {
  locator?: ResolvedLocator;
  url?: string;
}

function describeText(text: string, exact: boolean): ResolvedLocator {
  return { strategy: "text", name: text, exact, visibleOnly: true };
}

function describeTextOrRole(target: string | { role: string; name: string }, exact = true): ResolvedLocator {
  return typeof target === "string" ? describeText(target, exact) : describeAssertionRole(target.role, target.name);
}

async function verifyWithAi(context: AssertionContext, assertion: string): Promise<void> {
  if (!context.aiVerifier) {
    throw new AuthoredTestError("assert.ai needs an AI verifier and none is configured");
  }
  const { page } = context;
  const verdict = await context.aiVerifier({ assertion, url: page.url(), ariaSnapshot: await page.ariaSnapshot() });
  if (verdict.passed !== true) {
    throw new AuthoredTestError(`AI assertion "${assertion}" failed: ${verdict.reason}`);
  }
}

export interface AssertionRequest {
  assertion: Assertion;
  modifiers: TargetModifiers;
}

async function checkAssertion(context: AssertionContext, request: AssertionRequest, evidence: StepEvidence): Promise<void> {
  const { assertion, modifiers } = request;
  const retrying = expect.configure({ timeout: context.timeoutMs });
  const { page } = context;
  const locate = (descriptor: ResolvedLocator) => {
    evidence.locator = { ...descriptor, ...modifiers };
    return buildLocator(page, evidence.locator);
  };
  const requireScope = async (): Promise<void> => {
    const scope = buildScopeLocator(page, modifiers);
    if (scope) {
      await retrying(scope, "the within/frame container is not visible").toBeVisible();
    }
  };
  if ("url" in assertion) {
    evidence.url = new URL(assertion.url, context.baseUrl).href;
    await retrying(page).toHaveURL(evidence.url);
  } else if ("visible" in assertion) {
    await retrying(locate(describeTextOrRole(assertion.visible)).first()).toBeVisible();
  } else if ("notVisible" in assertion) {
    const target = locate(describeTextOrRole(assertion.notVisible, false)).first();
    await requireScope();
    await retrying(target).toBeHidden();
  } else if ("count" in assertion) {
    const target = locate(describeAssertionRole(assertion.count.role, assertion.count.name));
    if (assertion.count.n === 0) {
      await requireScope();
    }
    await retrying(target).toHaveCount(assertion.count.n);
  } else if ("containsText" in assertion) {
    await retrying(locate(describeText(assertion.containsText, false)).first()).toBeVisible();
  } else if ("value" in assertion) {
    await runValueAssertion(context, { ...assertion.value, modifiers }, evidence);
  } else if ("state" in assertion) {
    await runStateAssertion(context, { ...assertion.state, modifiers }, evidence);
  } else if ("axe" in assertion) {
    await runAxeAssertion(page, assertion.axe);
  } else {
    await verifyWithAi(context, assertion.ai);
  }
}

export async function runAssertion(context: AssertionContext, request: AssertionRequest, evidence: StepEvidence): Promise<void> {
  try {
    await checkAssertion(context, request, evidence);
  } catch (error) {
    const actual = await describeActualState(context.page, request.assertion, evidence).catch(() => undefined);
    if (actual === undefined || !(error instanceof Error)) {
      throw error;
    }
    throw new AuthoredTestError(`${error.message}\nActual: ${actual}`);
  }
}
