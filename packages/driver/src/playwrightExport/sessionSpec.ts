import { REDACTED_PASSWORD_VALUE, redactUrlCredentials } from "@silly-rabbit/shared";
import { environmentValue, literal, renderSpec, urlExpression } from "./code.js";
import type { ExportableSession, ExportableSessionStep } from "./types.js";

const PASSWORD_VARIABLE = "TEST_PASSWORD";
const NAVIGATION_CAUSE_WINDOW_MS = 5000;
const NAVIGATING_ACTIONS: ReadonlySet<ExportableSessionStep["action"]> = new Set(["click", "press", "check", "select"]);

function pageName(step: ExportableSessionStep): string {
  return step.pageIndex ? `popup${step.pageIndex}` : "page";
}

function locatorCode(step: ExportableSessionStep): string {
  const page = pageName(step);
  const { selectorStrategy, role, accessibleName, cssSelector } = step;
  if (selectorStrategy === "role" && role && accessibleName) {
    const name = literal(accessibleName);
    if (step.value === REDACTED_PASSWORD_VALUE) {
      return `${page}.getByLabel(${name}, { exact: true }).or(${page}.getByPlaceholder(${name}, { exact: true }))`;
    }
    return `${page}.getByRole(${literal(role)}, { name: ${name}, exact: true })`;
  }
  if (!cssSelector) {
    throw new Error(`recorded ${step.action} step has no usable selector`);
  }
  return `${page}.locator(${literal(cssSelector)})`;
}

function actionLine(step: ExportableSessionStep): string {
  const target = locatorCode(step);
  if (step.action === "fill") {
    const value = step.value === REDACTED_PASSWORD_VALUE ? environmentValue(PASSWORD_VARIABLE) : literal(step.value ?? "");
    return `await ${target}.fill(${value});`;
  }
  if (step.action === "check") {
    return `await ${target}.setChecked(${step.value === "true"});`;
  }
  if (step.action === "select") {
    const options = (step.values ?? []).map((label) => `{ label: ${literal(label)} }`).join(", ");
    return `await ${target}.selectOption([${options}]);`;
  }
  if (step.action === "press") {
    return `await ${target}.press(${literal(step.value ?? "Enter")});`;
  }
  return `await ${target}.click();`;
}

function isCausedByAction(navigation: ExportableSessionStep, cause: ExportableSessionStep | undefined): boolean {
  return (
    cause !== undefined &&
    NAVIGATING_ACTIONS.has(cause.action) &&
    cause.pageIndex === navigation.pageIndex &&
    navigation.timestampOffsetMs - cause.timestampOffsetMs <= NAVIGATION_CAUSE_WINDOW_MS
  );
}

function navigationLine(steps: ExportableSessionStep[], index: number, baseOrigin: string): string[] {
  const navigation = steps[index] as ExportableSessionStep;
  const page = pageName(navigation);
  const url = urlExpression(navigation.value ?? "", baseOrigin);
  const cause = steps.slice(0, index).findLast((step) => step.action !== "navigate");
  if (!isCausedByAction(navigation, cause)) {
    return [`await ${page}.goto(${url});`];
  }
  const next = steps[index + 1];
  const isIntermediateRedirect = next?.action === "navigate" && next.pageIndex === navigation.pageIndex && isCausedByAction(next, cause);
  return isIntermediateRedirect ? [] : [`await expect(${page}).toHaveURL(${url});`];
}

export function exportSessionToPlaywrightSpec(session: ExportableSession): string {
  const { steps } = session;
  const targetUrl = redactUrlCredentials(session.targetBaseUrl);
  const baseOrigin = new URL(targetUrl).origin;
  const popupIndexes = new Set(steps.flatMap((step) => step.pageIndex ?? []));
  const body = popupIndexes.size > 0 ? ["const pages = [page];", 'context.on("page", (opened) => pages.push(opened));'] : [];
  body.push(`await page.goto(${urlExpression(new URL(targetUrl).href, baseOrigin)});`);

  const declaredPopups = new Set<number>();
  for (const [index, step] of steps.entries()) {
    const { pageIndex } = step;
    if (pageIndex && !declaredPopups.has(pageIndex)) {
      declaredPopups.add(pageIndex);
      body.push(`await expect.poll(() => pages.length).toBeGreaterThan(${pageIndex});`, `const popup${pageIndex} = pages[${pageIndex}]!;`);
    }
    body.push(...(step.action === "navigate" ? navigationLine(steps, index, baseOrigin) : [actionLine(step)]));
  }

  const fixtures = popupIndexes.size > 0 ? ["page", "context"] : ["page"];
  return renderSpec({ title: `recorded session on ${new URL(targetUrl).host}`, baseOrigin, fixtures, body });
}
