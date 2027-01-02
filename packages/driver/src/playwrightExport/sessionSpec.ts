import { REDACTED_PASSWORD_VALUE, redactUrlCredentials, SENSITIVE_FIELD_PATTERN } from "@silly-rabbit/shared";
import { environmentValue, literal, renderSpec, urlExpression, urlMatcherExpression } from "./code.js";
import { noErrorStateLine, noFailuresLines, reportsErrorState, watchFailureLines } from "./failureGuards.js";
import { createOutcomeWriter } from "./outcomeAssertions.js";
import { disambiguatedTiers } from "./recordedTiers.js";
import type { ExportableSession, ExportableSessionStep } from "./types.js";

const PASSWORD_VARIABLE = "TEST_PASSWORD";
const NAVIGATION_CAUSE_WINDOW_MS = 5000;
const NAVIGATING_ACTIONS: ReadonlySet<ExportableSessionStep["action"]> = new Set(["click", "press", "check", "select"]);

function pageName(step: ExportableSessionStep): string {
  return step.pageIndex ? `popup${step.pageIndex}` : "page";
}

function scopeName(step: ExportableSessionStep): string {
  return (step.frameSelectors ?? []).reduce((scope, selector) => `${scope}.frameLocator(${literal(selector)})`, pageName(step));
}

function redactSensitiveStep(step: ExportableSessionStep): ExportableSessionStep {
  const isSensitive = step.action === "fill" && SENSITIVE_FIELD_PATTERN.test(step.accessibleName ?? step.cssSelector ?? "");
  return isSensitive ? { ...step, value: REDACTED_PASSWORD_VALUE } : step;
}

const PRIVATE_USE_AREA_PATTERN = /[\uE000-\uF8FF]/g;

interface Target {
  setup: string[];
  expression: string;
}

function targetFor(step: ExportableSessionStep, index: number): Target {
  const page = scopeName(step);
  const { selectorStrategy, role, accessibleName, cssSelector } = step;
  if (selectorStrategy === "role" && role && accessibleName) {
    const name = literal(accessibleName);
    if (step.value === REDACTED_PASSWORD_VALUE) {
      return { setup: [], expression: `${page}.getByLabel(${name}, { exact: true }).or(${page}.getByPlaceholder(${name}, { exact: true }))` };
    }
    const byRole = `${page}.getByRole(${literal(role)}`;
    const text = literal(accessibleName.replace(PRIVATE_USE_AREA_PATTERN, "").trim());
    const tiers = [
      ...disambiguatedTiers({ scope: page, step, options: `{ name: ${name}, exact: true }` }),
      `${byRole}, { name: ${name} })`,
      `${byRole}).filter({ hasText: ${text} })`,
    ];
    const expression = `target${index + 1}`;
    return { setup: [`const ${expression} = await findRecorded(${tiers.join(", ")});`], expression };
  }
  if (!cssSelector) {
    throw new Error(`recorded ${step.action} step has no usable selector`);
  }
  return { setup: [], expression: `${page}.locator(${literal(cssSelector)})` };
}

function uploadCall(step: ExportableSessionStep): string {
  const files = (step.values ?? []).map((name, index) => {
    const mimeType = step.mimeTypes?.[index] || "application/octet-stream";
    return `{ name: ${literal(name)}, mimeType: ${literal(mimeType)}, buffer: Buffer.from("") }`;
  });
  return `setInputFiles([${files.join(", ")}])`;
}

function actionCall(step: ExportableSessionStep): string {
  if (step.action === "upload") {
    return uploadCall(step);
  }
  if (step.action === "fill") {
    const value = step.value === REDACTED_PASSWORD_VALUE ? environmentValue(PASSWORD_VARIABLE) : literal(step.value ?? "");
    return `fill(${value})`;
  }
  if (step.action === "check") {
    return `setChecked(${step.value === "true"})`;
  }
  if (step.action === "select") {
    const options = (step.values ?? []).map((label) => `{ label: ${literal(label)} }`).join(", ");
    return `selectOption([${options}])`;
  }
  if (step.action === "press") {
    return `press(${literal(step.value ?? "Enter")})`;
  }
  return "click()";
}

function actionLines(step: ExportableSessionStep, index: number): string[] {
  const { setup, expression } = targetFor(step, index);
  return [...setup, `await ${expression}.${actionCall(step)};`];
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
  if (navigation.direct || !isCausedByAction(navigation, cause)) {
    return [`await ${page}.goto(${url});`];
  }
  const next = steps[index + 1];
  const isIntermediateRedirect = next?.action === "navigate" && next.pageIndex === navigation.pageIndex && isCausedByAction(next, cause);
  const isRedacted = /(?:\[|%5B)REDACTED/i.test(navigation.value ?? "");
  return isIntermediateRedirect || isRedacted
    ? []
    : [`await expect(${page}).toHaveURL(${urlMatcherExpression(navigation.value ?? "", baseOrigin)});`];
}

export interface SessionBody {
  baseOrigin: string;
  fixtures: string[];
  body: string[];
}

export function sessionBody(session: ExportableSession, options: { assertOutcomes: boolean }): SessionBody {
  const steps = session.steps.map(redactSensitiveStep);
  const targetUrl = redactUrlCredentials(session.targetBaseUrl);
  const baseOrigin = new URL(targetUrl).origin;
  const popupIndexes = new Set(steps.flatMap((step) => step.pageIndex ?? []));
  const body = popupIndexes.size > 0 ? ["const pages = [page];", 'context.on("page", (opened) => pages.push(opened));'] : [];
  const recordedTexts = steps.flatMap((step) => [...(step.outcome?.headings ?? []), ...(step.outcome?.texts ?? [])]);
  const errorStateLines = options.assertOutcomes && !reportsErrorState(recordedTexts) ? [noErrorStateLine()] : [];
  if (options.assertOutcomes) {
    body.push(...watchFailureLines({ minimumStatus: 500 }));
  }
  body.push(`await page.goto(${urlExpression(new URL(targetUrl).href, baseOrigin)});`, ...errorStateLines);

  const declaredPopups = new Set<number>();
  const writeOutcome = createOutcomeWriter(steps.findLastIndex((step) => step.outcome !== undefined));
  for (const [index, step] of steps.entries()) {
    const { pageIndex } = step;
    if (pageIndex && !declaredPopups.has(pageIndex)) {
      declaredPopups.add(pageIndex);
      body.push(`await expect.poll(() => pages.length).toBeGreaterThan(${pageIndex});`, `const popup${pageIndex} = pages[${pageIndex}]!;`);
    }
    body.push(...(step.action === "navigate" ? navigationLine(steps, index, baseOrigin) : actionLines(step, index)));
    if (options.assertOutcomes && step.outcome) {
      const scope = scopeName({ ...step, frameSelectors: step.outcome.frameSelectors });
      body.push(...writeOutcome({ outcome: step.outcome, scope, index }));
    }
  }

  if (options.assertOutcomes) {
    body.push(...noFailuresLines(), ...errorStateLines);
  }

  return { baseOrigin, fixtures: popupIndexes.size > 0 ? ["page", "context"] : ["page"], body };
}

export function exportSessionToPlaywrightSpec(session: ExportableSession): string {
  const title = `recorded session on ${new URL(redactUrlCredentials(session.targetBaseUrl)).host}`;
  return renderSpec({ title, ...sessionBody(session, { assertOutcomes: true }) });
}
