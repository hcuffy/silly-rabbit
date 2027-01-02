import { expect } from "@playwright/test";
import axe from "axe-core";
import type { Locator, Page } from "playwright";
import { settlePage } from "../settlePage.js";
import type { Assertion, AssertionContext, StepEvidence } from "./assertions.js";
import { AuthoredTestError } from "./errors.js";
import { resolveTarget } from "./locators.js";
import type { TargetModifiers } from "./types.js";

type ValueExpectation = Extract<Assertion, { value: unknown }>["value"];
type StateExpectation = Extract<Assertion, { state: unknown }>["state"];
type AxeExpectation = Extract<Assertion, { axe: unknown }>["axe"];

interface TargetedAssertion {
  target: string;
  modifiers: TargetModifiers;
}

const IMPACT_ORDER = ["minor", "moderate", "serious", "critical"];
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

async function resolveAssertionTarget(context: AssertionContext, request: TargetedAssertion, evidence: StepEvidence): Promise<Locator> {
  const { target, modifiers } = request;
  const resolved = await resolveTarget(context.page, { kind: "assert", name: target, timeoutMs: context.timeoutMs, modifiers });
  evidence.locator = resolved.descriptor;
  return resolved.locator;
}

export function readControlValue(locator: Locator): Promise<string> {
  return locator.evaluate((element) => {
    if (element instanceof HTMLSelectElement) {
      return Array.from(element.selectedOptions, (option) => option.label).join(", ");
    }
    return "value" in element ? String(element.value) : (element.textContent ?? "").trim();
  });
}

export async function runValueAssertion(
  context: AssertionContext,
  request: ValueExpectation & TargetedAssertion,
  evidence: StepEvidence,
): Promise<void> {
  const locator = await resolveAssertionTarget(context, request, evidence);
  await expect.poll(() => readControlValue(locator), { timeout: context.timeoutMs }).toBe(request.equals);
}

export async function runStateAssertion(
  context: AssertionContext,
  request: StateExpectation & TargetedAssertion,
  evidence: StepEvidence,
): Promise<void> {
  const locator = await resolveAssertionTarget(context, request, evidence);
  const retrying = expect.configure({ timeout: context.timeoutMs });
  const checks = {
    checked: () => retrying(locator).toBeChecked(),
    unchecked: () => retrying(locator).not.toBeChecked(),
    disabled: () => retrying(locator).toBeDisabled(),
    enabled: () => retrying(locator).toBeEnabled(),
  };
  await checks[request.is]();
}

export async function runAxeAssertion(page: Page, expectation: AxeExpectation): Promise<void> {
  const { minImpact = "minor", disableRules = [] } = expectation;
  await settlePage(page);
  await page.evaluate(axe.source);
  const violations = await page.evaluate(
    async ({ tags, disabled }) => {
      const scanner = (window as unknown as { axe: typeof axe }).axe;
      const rules = Object.fromEntries(disabled.map((rule) => [rule, { enabled: false }]));
      const result = await scanner.run(document, { runOnly: { type: "tag", values: tags }, rules });
      return result.violations.map(({ id, impact, nodes }) => ({ id, impact: impact ?? "minor", count: nodes.length }));
    },
    { tags: WCAG_TAGS, disabled: disableRules },
  );
  const failing = violations.filter((violation) => IMPACT_ORDER.indexOf(violation.impact) >= IMPACT_ORDER.indexOf(minImpact));
  if (failing.length > 0) {
    const summary = failing.map(({ id, impact, count }) => `${id} (${impact}, ${count} element(s))`).join(", ");
    throw new AuthoredTestError(`accessibility violations\nActual: ${summary}`);
  }
}
