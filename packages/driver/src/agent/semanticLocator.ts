import type { AgentTarget } from "@silly-rabbit/shared";
import type { Locator, Page } from "playwright";
import { exactName } from "../exactLocator.js";

export const SUPPORTED_TARGET_ROLES = [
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
  "heading",
  "listitem",
  "row",
  "cell",
  "img",
] as const;

type SupportedRole = (typeof SUPPORTED_TARGET_ROLES)[number];

export class AgentActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentActionError";
  }
}

function isSupportedRole(role: string): role is SupportedRole {
  return (SUPPORTED_TARGET_ROLES as readonly string[]).includes(role);
}

function buildLocator(page: Page, target: AgentTarget): Locator {
  switch (target.by) {
    case "role": {
      if (!target.role || !isSupportedRole(target.role)) {
        throw new AgentActionError(`a role target needs one of: ${SUPPORTED_TARGET_ROLES.join(", ")}`);
      }
      return page.getByRole(target.role, { name: exactName(target.value) });
    }
    case "label":
      return page.getByLabel(exactName(target.value));
    case "placeholder":
      return page.getByPlaceholder(exactName(target.value));
    case "text":
      return page.getByText(exactName(target.value));
  }
}

export async function resolveTarget(page: Page, target: AgentTarget, timeoutMs: number): Promise<Locator> {
  const locator = buildLocator(page, target).filter({ visible: true });
  await locator
    .first()
    .waitFor({ state: "visible", timeout: timeoutMs })
    .catch(() => {
      throw new AgentActionError(`no visible element matched ${target.by} "${target.value}"`);
    });
  const matchCount = await locator.count();
  if (target.nth === undefined) {
    if (matchCount > 1) {
      throw new AgentActionError(`${matchCount} elements matched ${target.by} "${target.value}"; set nth to choose one`);
    }
    return locator;
  }
  if (target.nth >= matchCount) {
    throw new AgentActionError(`nth ${target.nth} is out of range; ${matchCount} element(s) matched`);
  }
  return locator.nth(target.nth);
}
