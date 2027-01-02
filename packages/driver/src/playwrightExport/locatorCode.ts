import { AuthoredTestError } from "../authored/errors.js";
import type { ExecutedTestStep, TargetModifiers } from "../authored/types.js";
import { literal } from "./code.js";

const BUILDER_BY_STRATEGY = { label: "getByLabel", placeholder: "getByPlaceholder", text: "getByText" } as const;

interface NamedTarget {
  name: string;
  role?: string;
}

export interface LocatorCodeRequest {
  target: NamedTarget | string;
  modifiers: TargetModifiers;
}

function exactTextCode(container: string, text: string): string {
  const value = literal(text);
  const exactText = `page.getByText(${value}, { exact: true }).or(page.locator(ownTextSelector(${value})))`;
  return `${container}.filter({ has: ${exactText} }).or(${container}.and(${exactText}))`;
}

function rootCode(modifiers: TargetModifiers): string {
  const { frame, within } = modifiers;
  const base = frame === undefined ? "page" : `page.frameLocator(${literal(frame)})`;
  if (!within) {
    return base;
  }
  const { role, name, text, selector } = within;
  const named = name === undefined ? "" : `, { name: ${literal(name)}, exact: true }`;
  const container = selector === undefined ? `${base}.getByRole(${literal(role ?? "")}${named})` : `${base}.locator(${literal(selector)})`;
  const filtered = text === undefined ? container : exactTextCode(container, text);
  return `${filtered}.filter({ visible: true })`;
}

export function scopeCode(modifiers: TargetModifiers): string | undefined {
  if (modifiers.within) {
    return `${rootCode(modifiers)}.first()`;
  }
  return modifiers.frame === undefined ? undefined : `${rootCode(modifiers)}.locator("body")`;
}

export function locatorCode(step: ExecutedTestStep, request: LocatorCodeRequest): string {
  if (!step.locator) {
    throw new AuthoredTestError(`step ${step.index + 1} (${step.kind}) has no resolved locator to export`);
  }
  const { target, modifiers } = request;
  const { strategy, role, otherRoles = [], exact, visibleOnly } = step.locator;
  const { name, role: writtenRole = role } = typeof target === "string" ? { name: target } : target;
  const root = rootCode(modifiers);
  const byRole = (entry: string): string => `${root}.getByRole(${literal(entry)}, { name: ${literal(name)}, exact: ${exact} })`;
  const matched =
    strategy === "role"
      ? otherRoles.reduce((combined, entry) => `${combined}.or(${byRole(entry)})`, byRole(writtenRole ?? ""))
      : `${root}.${BUILDER_BY_STRATEGY[strategy]}(${literal(name)}, { exact: ${exact} })`;
  const visible = visibleOnly ? `${matched}.filter({ visible: true })` : matched;
  return modifiers.nth === undefined ? visible : `${visible}.nth(${modifiers.nth})`;
}
