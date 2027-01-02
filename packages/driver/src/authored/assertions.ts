import { expect } from "@playwright/test";
import type { ActionStep } from "@silly-rabbit/format";
import type { Page } from "playwright";
import { AuthoredTestError } from "./errors.js";
import { buildLocator, describeAssertionRole } from "./locators.js";
import type { AiAssertionVerifier, ResolvedLocator } from "./types.js";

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

function describeTextOrRole(target: string | { role: string; name: string }): ResolvedLocator {
  return typeof target === "string"
    ? { strategy: "text", name: target, exact: true, visibleOnly: true }
    : describeAssertionRole(target.role, target.name);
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

export async function runAssertion(context: AssertionContext, assertion: Assertion, evidence: StepEvidence): Promise<void> {
  const retrying = expect.configure({ timeout: context.timeoutMs });
  const { page } = context;
  if ("url" in assertion) {
    evidence.url = new URL(assertion.url, context.baseUrl).href;
    await retrying(page).toHaveURL(evidence.url);
  } else if ("visible" in assertion) {
    evidence.locator = describeTextOrRole(assertion.visible);
    await retrying(buildLocator(page, evidence.locator).first()).toBeVisible();
  } else if ("notVisible" in assertion) {
    evidence.locator = describeTextOrRole(assertion.notVisible);
    await retrying(buildLocator(page, evidence.locator).first()).toBeHidden();
  } else if ("count" in assertion) {
    evidence.locator = describeAssertionRole(assertion.count.role, assertion.count.name);
    await retrying(buildLocator(page, evidence.locator)).toHaveCount(assertion.count.n);
  } else {
    await verifyWithAi(context, assertion.ai);
  }
}
