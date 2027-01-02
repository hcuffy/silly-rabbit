import type { ActionStep } from "@silly-rabbit/format";
import { modifiersOf } from "./modifiers.js";
import type { StepFailure } from "./types.js";

type Description = Pick<StepFailure, "target" | "expected">;

function describeNamed(target: string | { role: string; name: string }): string {
  return typeof target === "string" ? `"${target}"` : `${target.role} "${target.name}"`;
}

function describeAssertion(assertion: Extract<ActionStep, { assert: unknown }>["assert"]): Description {
  if ("url" in assertion) {
    return { target: "page URL", expected: assertion.url };
  }
  if ("visible" in assertion) {
    return { target: describeNamed(assertion.visible), expected: "visible" };
  }
  if ("notVisible" in assertion) {
    return { target: describeNamed(assertion.notVisible), expected: "hidden" };
  }
  if ("count" in assertion) {
    return { target: describeNamed(assertion.count), expected: `${assertion.count.n} matching elements` };
  }
  if ("containsText" in assertion) {
    return { target: describeNamed(assertion.containsText), expected: "visible as part of the page text" };
  }
  if ("value" in assertion) {
    return { target: describeNamed(assertion.value.target), expected: `value "${assertion.value.equals}"` };
  }
  if ("state" in assertion) {
    return { target: describeNamed(assertion.state.target), expected: assertion.state.is };
  }
  if ("axe" in assertion) {
    return { target: "page", expected: "no accessibility violations" };
  }
  return { target: "page", expected: assertion.ai };
}

function describeAction(step: ActionStep): Description {
  if ("navigate" in step) {
    return { target: step.navigate, expected: "page loads" };
  }
  if ("click" in step) {
    return { target: describeNamed(step.click), expected: "one permitted element to click" };
  }
  if ("hover" in step) {
    return { target: describeNamed(step.hover), expected: "one element to hover" };
  }
  if ("type" in step) {
    return { target: describeNamed(step.type.target), expected: "one field that accepts text" };
  }
  if ("select" in step) {
    return { target: describeNamed(step.select.target), expected: `option "${step.select.option}" selected` };
  }
  if ("press" in step) {
    const { key, target } = typeof step.press === "string" ? { key: step.press, target: undefined } : step.press;
    return { target: target === undefined ? "focused element" : describeNamed(target), expected: `key ${key} pressed` };
  }
  if ("wait" in step) {
    return { target: "page", expected: `wait ${step.wait} ms` };
  }
  return describeAssertion(step.assert);
}

function describeModifiers(step: ActionStep): string {
  const { nth, within, frame } = modifiersOf(step);
  const parts = [
    within &&
      ` within ${Object.entries(within)
        .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
        .join(" ")}`,
    frame !== undefined && ` in frame ${frame}`,
    nth !== undefined && ` nth ${nth}`,
  ];
  return parts.filter(Boolean).join("");
}

function describeActual(message: string): string {
  const found = /^Actual: (.+)$/m.exec(message)?.[1];
  const received = found ?? /^\s*Received[^:\n]*:\s*(.+)$/m.exec(message)?.[1];
  return received ?? message.split("\n")[0] ?? message;
}

export function describeStepFailure(step: ActionStep, message: string): StepFailure {
  const { target, expected } = describeAction(step);
  return { target: `${target}${describeModifiers(step)}`, expected, actual: describeActual(message) };
}
