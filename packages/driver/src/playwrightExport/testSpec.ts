import type { Assertion } from "../authored/assertions.js";
import { AuthoredTestError } from "../authored/errors.js";
import type { ExecutedTest, ExecutedTestStep, ResolvedLocator } from "../authored/types.js";
import { literal, renderSpec, urlExpression } from "./code.js";

const BUILDER_BY_STRATEGY = { label: "getByLabel", placeholder: "getByPlaceholder", text: "getByText" } as const;

function locatorCode(step: ExecutedTestStep): string {
  const descriptor: ResolvedLocator | undefined = step.locator;
  if (!descriptor) {
    throw new AuthoredTestError(`step ${step.index + 1} (${step.kind}) has no resolved locator to export`);
  }
  const { strategy, role, name, exact, visibleOnly } = descriptor;
  const base =
    strategy === "role"
      ? `page.getByRole(${literal(role ?? "")}, { name: ${literal(name ?? "")}, exact: ${exact} })`
      : `page.${BUILDER_BY_STRATEGY[strategy]}(${literal(name ?? "")}, { exact: ${exact} })`;
  return visibleOnly ? `${base}.filter({ visible: true })` : base;
}

function assertionLine(step: ExecutedTestStep, assertion: Assertion, baseOrigin: string): string {
  if ("url" in assertion) {
    return `await expect(page).toHaveURL(${urlExpression(step.url ?? "", baseOrigin)});`;
  }
  if ("visible" in assertion) {
    return `await expect(${locatorCode(step)}.first()).toBeVisible();`;
  }
  if ("notVisible" in assertion) {
    return `await expect(${locatorCode(step)}.first()).toBeHidden();`;
  }
  if ("count" in assertion) {
    return `await expect(${locatorCode(step)}).toHaveCount(${assertion.count.n});`;
  }
  throw new AuthoredTestError(`assert.ai cannot be exported to Playwright (step ${step.index + 1}: "${assertion.ai}")`);
}

function stepLine(step: ExecutedTestStep, baseOrigin: string): string {
  const { action } = step;
  if ("navigate" in action) {
    return `await page.goto(${urlExpression(step.url ?? action.navigate, baseOrigin)});`;
  }
  if ("click" in action) {
    return `await ${locatorCode(step)}.click();`;
  }
  if ("hover" in action) {
    return `await ${locatorCode(step)}.hover();`;
  }
  if ("type" in action) {
    return `await ${locatorCode(step)}.fill(${literal(action.type.value)});`;
  }
  if ("select" in action) {
    return `await ${locatorCode(step)}.selectOption({ label: ${literal(action.select.option)} });`;
  }
  if ("press" in action) {
    if (typeof action.press === "string") {
      return `await page.keyboard.press(${literal(action.press)});`;
    }
    const target = action.press.target === undefined ? "page.keyboard" : locatorCode(step);
    return `await ${target}.press(${literal(action.press.key)});`;
  }
  if ("wait" in action) {
    return `await page.waitForTimeout(${action.wait});`;
  }
  return assertionLine(step, action.assert, baseOrigin);
}

export function exportTestToPlaywrightSpec(executed: ExecutedTest): string {
  if (executed.status !== "passed") {
    const reason = executed.steps.find((step) => step.status === "failed")?.error ?? executed.error ?? "unknown failure";
    throw new AuthoredTestError(`cannot export "${executed.name}" because it did not pass: ${reason}`);
  }
  const baseOrigin = new URL(executed.startUrl).origin;
  const body = executed.steps.map((step) => stepLine(step, baseOrigin));
  return renderSpec({ title: executed.name, baseOrigin, fixtures: ["page"], body });
}
