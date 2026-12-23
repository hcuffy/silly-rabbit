import type { AgentAction } from "@silly-rabbit/shared";
import { findFirstNode, parseAriaSnapshot } from "../ariaTree.js";
import { boundPayload } from "../payloadCeiling.js";
import type { AriaObservation } from "./agentSessionTypes.js";

export const DEFAULT_ARIA_TOKEN_BUDGET = 3000;
export const CHARACTERS_PER_TOKEN = 4;

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "tab",
  "switch",
  "slider",
  "spinbutton",
]);

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARACTERS_PER_TOKEN);
}

export function isAriaAmbiguous(snapshot: string): boolean {
  if (snapshot.trim().length === 0) {
    return true;
  }
  return findFirstNode(parseAriaSnapshot(snapshot), (node) => INTERACTIVE_ROLES.has(node.role)) === undefined;
}

export function boundAriaObservation(snapshot: string, tokenBudget: number = DEFAULT_ARIA_TOKEN_BUDGET): AriaObservation {
  const bounded = boundPayload(snapshot, tokenBudget * CHARACTERS_PER_TOKEN);
  return {
    text: bounded.text,
    truncated: bounded.truncated,
    estimatedTokens: estimateTokens(bounded.text),
    ambiguous: isAriaAmbiguous(snapshot),
  };
}

export function describeAction(action: AgentAction): string {
  switch (action.kind) {
    case "click":
      return `click ${describeTarget(action.target)}`;
    case "fill":
      return `fill ${describeTarget(action.target)} (${action.text.length} characters)`;
    case "select":
      return `select "${action.option}" in ${describeTarget(action.target)}`;
    case "press":
      return `press ${action.key}`;
    case "navigate":
      return `navigate ${action.path}`;
    case "wait":
      return `wait ${action.milliseconds}ms`;
    case "click_at":
      return `click at (${action.x}, ${action.y})`;
  }
}

function describeTarget(target: Extract<AgentAction, { target: unknown }>["target"]): string {
  const prefix = target.by === "role" ? `${target.role ?? "element"}` : target.by;
  const position = target.nth === undefined ? "" : ` #${target.nth}`;
  return `${prefix} "${target.value}"${position}`;
}
