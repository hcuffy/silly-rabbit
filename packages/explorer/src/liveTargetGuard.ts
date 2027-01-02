import type { ActionDescriptor } from "@silly-rabbit/driver";
import type { Locator } from "playwright";

function collectLiveNames(element: Element): string[] {
  const attribute = (node: Element, name: string): string => node.getAttribute(name) ?? "";
  const root = element.getRootNode() as Document | ShadowRoot;
  const labelledBy = attribute(element, "aria-labelledby")
    .split(/\s+/)
    .map((id) => root.getElementById(id)?.textContent ?? "")
    .join(" ");
  const isFormField = element.matches("input, select, textarea");
  const isInputButton = element.matches("input[type='button'], input[type='submit'], input[type='reset']");
  const visibleText = isFormField ? "" : ((element as HTMLElement).innerText ?? element.textContent ?? "");
  const names = [
    labelledBy,
    attribute(element, "aria-label"),
    attribute(element, "title"),
    attribute(element, "alt"),
    ...Array.from(element.querySelectorAll("img[alt], [aria-label]"), (node) => attribute(node, "aria-label") || attribute(node, "alt")),
    ...Array.from(element.querySelectorAll("[title]"), (node) => attribute(node, "title")),
    ...Array.from(element.querySelectorAll("title"), (node) => node.textContent ?? ""),
    ...Array.from((element as HTMLInputElement).labels ?? [], (label) => (label as HTMLElement).innerText),
    isInputButton ? (element as HTMLInputElement).value : "",
    visibleText,
  ];
  const readable = names.map((name) => name.replace(/\s+/g, " ").trim()).filter((name) => /[\p{L}\p{N}]/u.test(name));
  return [...new Set(readable)];
}

export async function guardLiveElement(
  locator: Locator,
  action: ActionDescriptor,
  onBeforeAction: ((action: ActionDescriptor) => Promise<void> | void) | undefined,
): Promise<void> {
  if (!onBeforeAction) {
    return;
  }
  const liveNames = await locator.evaluate(collectLiveNames);
  for (const accessibleName of liveNames.filter((name) => name !== action.accessibleName)) {
    await onBeforeAction({ ...action, accessibleName });
  }
}
