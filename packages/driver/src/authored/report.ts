import type { ExecutedTest } from "./types.js";

const XML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const XML_FORBIDDEN = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

function escapeXml(text: string): string {
  return text.replaceAll(XML_FORBIDDEN, "").replaceAll(/[&<>"']/g, (character) => XML_ENTITIES[character] ?? character);
}

export function describeTestFailure(result: ExecutedTest): string[] {
  const step = result.steps.find((entry) => entry.status === "failed");
  if (!step?.failure) {
    return [result.error ?? "unknown failure"];
  }
  const { target, expected, actual } = step.failure;
  return [`step ${step.index + 1} (${step.kind}) failed`, `  target:   ${target}`, `  expected: ${expected}`, `  actual:   ${actual}`];
}

export function describeResult(result: ExecutedTest): string[] {
  const warnings = (result.warnings ?? []).map((warning) => `WARNING ${result.name}: ${warning}`);
  return [...describeOutcome(result), ...warnings];
}

function describeOutcome(result: ExecutedTest): string[] {
  if (result.status === "passed") {
    return [];
  }
  const artifacts = (result.artifacts ?? []).map((path) => `  artifact: ${path}`);
  if (result.status === "flaky") {
    const attempts = (result.failedAttempts ?? []).map((entry) => `  attempt ${entry.attempt}: ${entry.error.split("\n")[0]}`);
    return [`FLAKY ${result.name} (passed on attempt ${result.attempts})`, ...attempts, ...artifacts];
  }
  return [`FAILED ${result.name} (${result.file})`, ...describeTestFailure(result), ...artifacts];
}

function seconds(milliseconds: number): string {
  return (milliseconds / 1000).toFixed(3);
}

function testCase(result: ExecutedTest): string {
  const attributes = `name="${escapeXml(result.name)}" classname="${escapeXml(result.file)}" time="${seconds(result.durationMs ?? 0)}"`;
  const artifacts = (result.artifacts ?? []).map((path) => `[[ATTACHMENT|${path}]]`);
  const children: string[] = [];
  if (result.status === "failed") {
    const lines = describeTestFailure(result);
    const detail = [...lines, ...(result.steps.find((step) => step.status === "failed")?.error ?? "").split("\n"), ...artifacts];
    children.push(`<failure message="${escapeXml(lines.join(" | "))}">${escapeXml(detail.join("\n"))}</failure>`);
  }
  if (result.status === "flaky") {
    children.push('<properties><property name="flaky" value="true"/></properties>');
    for (const entry of result.failedAttempts ?? []) {
      children.push(`<flakyFailure message="${escapeXml(entry.error)}" type="flaky"/>`);
    }
  }
  if (artifacts.length > 0) {
    children.push(`<system-out>${escapeXml(artifacts.join("\n"))}</system-out>`);
  }
  return `    <testcase ${attributes}>${children.join("")}</testcase>`;
}

export function buildJUnitReport(results: ExecutedTest[]): string {
  const failures = results.filter((result) => result.status === "failed").length;
  const time = seconds(results.reduce((total, result) => total + (result.durationMs ?? 0), 0));
  const totals = `tests="${results.length}" failures="${failures}" errors="0" time="${time}"`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites ${totals}>`,
    `  <testsuite name="silly-rabbit" ${totals}>`,
    ...results.map(testCase),
    "  </testsuite>",
    "</testsuites>",
    "",
  ].join("\n");
}
