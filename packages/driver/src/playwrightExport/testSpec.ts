import type { ActionStep } from "@silly-rabbit/format";
import type { Assertion } from "../authored/assertions.js";
import { AuthoredTestError } from "../authored/errors.js";
import { modifiersOf } from "../authored/modifiers.js";
import type { ExecutedTest, ExecutedTestStep, TargetModifiers } from "../authored/types.js";
import { environmentValue, literal, renderSpec } from "./code.js";
import { noFailuresLines, watchFailureLines } from "./failureGuards.js";
import { locatorCode, scopeCode } from "./locatorCode.js";
import { createUrlWriter, type UrlWriter } from "./urls.js";

interface AssertionLineRequest {
  assertion: Assertion;
  modifiers: TargetModifiers;
  writeUrl: UrlWriter;
}

const STATE_MATCHERS = { checked: "toBeChecked()", unchecked: "not.toBeChecked()", disabled: "toBeDisabled()", enabled: "toBeEnabled()" };
const CONTROL_VALUE_READER =
  '(element) => (element instanceof HTMLSelectElement ? Array.from(element.selectedOptions, (option) => option.label).join(", ") : ' +
  '"value" in element ? String(element.value) : (element.textContent ?? "").trim())';

function requireScopeLine(modifiers: TargetModifiers, line: string): string {
  const scope = scopeCode(modifiers);
  return scope === undefined ? line : `await expect(${scope}).toBeVisible();\n  ${line}`;
}

function assertionLine(step: ExecutedTestStep, request: AssertionLineRequest): string {
  const { assertion, modifiers, writeUrl } = request;
  if ("url" in assertion) {
    return `await expect(page).toHaveURL(${writeUrl(assertion.url)});`;
  }
  if ("visible" in assertion) {
    return `await expect(${locatorCode(step, { target: assertion.visible, modifiers })}.first()).toBeVisible();`;
  }
  if ("notVisible" in assertion) {
    const target = locatorCode(step, { target: assertion.notVisible, modifiers });
    return requireScopeLine(modifiers, `await expect(${target}.first()).toBeHidden();`);
  }
  if ("count" in assertion) {
    const line = `await expect(${locatorCode(step, { target: assertion.count, modifiers })}).toHaveCount(${assertion.count.n});`;
    return assertion.count.n === 0 ? requireScopeLine(modifiers, line) : line;
  }
  if ("containsText" in assertion) {
    return `await expect(${locatorCode(step, { target: assertion.containsText, modifiers })}.first()).toBeVisible();`;
  }
  if ("value" in assertion) {
    const target = locatorCode(step, { target: assertion.value.target, modifiers });
    return `await expect.poll(() => ${target}.evaluate(${CONTROL_VALUE_READER})).toBe(${literal(assertion.value.equals)});`;
  }
  if ("state" in assertion) {
    const target = locatorCode(step, { target: assertion.state.target, modifiers });
    return `await expect(${target}).${STATE_MATCHERS[assertion.state.is]};`;
  }
  if ("axe" in assertion) {
    throw new AuthoredTestError(`assert.axe cannot be exported to Playwright (step ${step.index + 1})`);
  }
  throw new AuthoredTestError(`assert.ai cannot be exported to Playwright (step ${step.index + 1}: "${assertion.ai}")`);
}

function stepLine(step: ExecutedTestStep, action: ActionStep, writeUrl: UrlWriter): string {
  const modifiers = modifiersOf(action);
  const locate = (target: string): string => locatorCode(step, { target, modifiers });
  if ("navigate" in action) {
    return `await page.goto(${writeUrl(action.navigate)});`;
  }
  if ("click" in action) {
    return `await ${locate(action.click)}.click();`;
  }
  if ("hover" in action) {
    return `await ${locate(action.hover)}.hover();`;
  }
  if ("type" in action) {
    return `await ${locate(action.type.target)}.fill(${literal(action.type.value)});`;
  }
  if ("select" in action) {
    return `await ${locate(action.select.target)}.selectOption({ label: ${literal(action.select.option)} });`;
  }
  if ("press" in action) {
    const { key, target } = typeof action.press === "string" ? { key: action.press, target: undefined } : action.press;
    const receiver = target === undefined ? "page.keyboard" : locate(target);
    return `await ${receiver}.press(${literal(key)});`;
  }
  if ("wait" in action) {
    return `await page.waitForTimeout(${action.wait});`;
  }
  return assertionLine(step, { assertion: action.assert, modifiers, writeUrl });
}

export function exportTestToPlaywrightSpec(executed: ExecutedTest): string {
  if (executed.status === "failed") {
    const reason = executed.steps.find((step) => step.status === "failed")?.error ?? executed.error ?? "unknown failure";
    throw new AuthoredTestError(`cannot export "${executed.name}" because it did not pass: ${reason}`);
  }
  const { baseUrl, nameTemplate, urlTemplate, steps } = executed;
  if (baseUrl === undefined || nameTemplate === undefined) {
    throw new AuthoredTestError(`cannot export "${executed.name}" because its env templates could not be preserved`);
  }
  const { baseOrigin, writeUrl } = createUrlWriter(baseUrl, urlTemplate);
  const body = steps.map((step) => {
    const template = step.origin.section === "url" ? { navigate: urlTemplate ?? baseUrl } : step.template;
    if (!template) {
      throw new AuthoredTestError(`step ${step.index + 1} of "${executed.name}" has no env template to export`);
    }
    return stepLine(step, template, writeUrl);
  });
  const use = executed.authProfile === undefined ? undefined : `test.use({ storageState: ${environmentValue("STORAGE_STATE")} });`;
  const { allowHttpStatuses: allowedStatuses, allowPageErrors: allowedPageErrors } = executed;
  const guarded = [...watchFailureLines({ minimumStatus: 400, allowedStatuses, allowedPageErrors }), ...body, ...noFailuresLines()];
  return renderSpec({ title: nameTemplate, baseOrigin, fixtures: ["page"], body: guarded, use });
}
