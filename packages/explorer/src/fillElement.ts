import { exactName, type ActionDescriptor } from "@silly-rabbit/driver";
import type { SectionElement } from "@silly-rabbit/shared";
import type { Locator, Page } from "playwright";
import type { PlaywrightRole } from "./happyPathExecutor.js";

export interface FillRequest {
  value: string;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
}

export function locateByName(page: Page, role: PlaywrightRole, name: string): Locator {
  return page.getByRole(role, { name: exactName(name) }).filter({ visible: true });
}

export async function fillElement(page: Page, element: SectionElement, request: FillRequest): Promise<void> {
  const { value, onBeforeAction } = request;
  if (element.kind === "dropdown") {
    await onBeforeAction?.({ role: element.role, accessibleName: element.accessibleName });
    await locateByName(page, element.role as PlaywrightRole, element.accessibleName).click();
    await onBeforeAction?.({ role: "option", accessibleName: value });
    await locateByName(page, "option", value).click();
    return;
  }
  await locateByName(page, element.role as PlaywrightRole, element.accessibleName).fill(value);
}
