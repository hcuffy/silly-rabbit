import type { ActionStep } from "@silly-rabbit/format";
import type { Assertion } from "../authored/assertions.js";
import { AuthoredTestError } from "../authored/errors.js";
import type { ExecutedTest, ExecutedTestStep } from "../authored/types.js";
import { literal, renderSpec } from "./code.js";
import { createUrlWriter, type UrlWriter } from "./urls.js";

const BUILDER_BY_STRATEGY = { label: "getByLabel", placeholder: "getByPlaceholder", text: "getByText" } as const;

interface NamedTarget {
  name: string;
  role?: string;
}

function locatorCode(step: ExecutedTestStep, target: NamedTarget | string): string {
  if (!step.locator) {
    throw new AuthoredTestError(`step ${step.index + 1} (${step.kind}) has no resolved locator to export`);
  }
  const { strategy, role, exact, visibleOnly } = step.locator;
  const { name, role: writtenRole = role } = typeof target === "string" ? { name: target } : target;
  const base =
    strategy === "role"
      ? `page.getByRole(${literal(writtenRole ?? "")}, { name: ${literal(name)}, exact: ${exact} })`
      : `page.${BUILDER_BY_STRATEGY[strategy]}(${literal(name)}, { exact: ${exact} })`;
  return visibleOnly ? `${base}.filter({ visible: true })` : base;
}

function assertionLine(step: ExecutedTestStep, assertion: Assertion, writeUrl: UrlWriter): string {
  if ("url" in assertion) {
    return `await expect(page).toHaveURL(${writeUrl(assertion.url)});`;
  }
  if ("visible" in assertion) {
    return `await expect(${locatorCode(step, assertion.visible)}.first()).toBeVisible();`;
  }
  if ("notVisible" in assertion) {
    return `await expect(${locatorCode(step, assertion.notVisible)}.first()).toBeHidden();`;
  }
  if ("count" in assertion) {
    return `await expect(${locatorCode(step, assertion.count)}).toHaveCount(${assertion.count.n});`;
  }
  throw new AuthoredTestError(`assert.ai cannot be exported to Playwright (step ${step.index + 1}: "${assertion.ai}")`);
}

function stepLine(step: ExecutedTestStep, action: ActionStep, writeUrl: UrlWriter): string {
  if ("navigate" in action) {
    return `await page.goto(${writeUrl(action.navigate)});`;
  }
  if ("click" in action) {
    return `await ${locatorCode(step, action.click)}.click();`;
  }
  if ("hover" in action) {
    return `await ${locatorCode(step, action.hover)}.hover();`;
  }
  if ("type" in action) {
    return `await ${locatorCode(step, action.type.target)}.fill(${literal(action.type.value)});`;
  }
  if ("select" in action) {
    return `await ${locatorCode(step, action.select.target)}.selectOption({ label: ${literal(action.select.option)} });`;
  }
  if ("press" in action) {
    const { key, target } = typeof action.press === "string" ? { key: action.press, target: undefined } : action.press;
    const receiver = target === undefined ? "page.keyboard" : locatorCode(step, target);
    return `await ${receiver}.press(${literal(key)});`;
  }
  if ("wait" in action) {
    return `await page.waitForTimeout(${action.wait});`;
  }
  return assertionLine(step, action.assert, writeUrl);
}

export function exportTestToPlaywrightSpec(executed: ExecutedTest): string {
  if (executed.status !== "passed") {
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
  return renderSpec({ title: nameTemplate, baseOrigin, fixtures: ["page"], body });
}
