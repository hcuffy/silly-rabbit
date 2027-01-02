import type { ActionDescriptor } from "@silly-rabbit/shared";
import type { JSHandle, Locator } from "playwright";

export const NAVIGATION_ROLE = "navigation";

function collectDestinationsInPage(element: Element, submitsImplicitly: boolean): string[] {
  const resolve = (value: string | null | undefined): string[] => {
    if (value === null || value === undefined || value.trim() === "") {
      return [];
    }
    try {
      return [new URL(value.trim(), document.baseURI).href];
    } catch {
      return [value];
    }
  };
  const itemContainers = 'li, tr, [role="listitem"], [role="menuitem"], [role="tab"], [role="option"], [role="treeitem"], [role="row"]';
  const link = element.closest("a[href], area[href]") ?? (element.matches(itemContainers) ? element.querySelector("a[href]") : null);
  const control = element.closest("button, input, select") ?? element;
  const form = (control as Partial<HTMLInputElement>).form;
  const type = (control as Partial<HTMLInputElement>).type ?? "";
  const changesState = control.tagName === "SELECT" || ["submit", "image", "checkbox", "radio"].includes(type);
  const isImplicitSubmission = submitsImplicitly && control.tagName === "INPUT" && !changesState;
  const defaultSubmitter = isImplicitSubmission
    ? Array.from(form?.elements ?? []).find((candidate) => candidate.matches('button[type="submit"], button:not([type]), input[type="submit"]'))
    : undefined;
  const submitter = defaultSubmitter ?? control;
  const formDestination =
    form && (changesState || isImplicitSubmission) ? (submitter.getAttribute("formaction") ?? form.getAttribute("action")) : undefined;
  return [...resolve(link?.getAttribute("href")), ...resolve(formDestination)];
}

export async function readLocatorDestinations(locator: Locator): Promise<string[]> {
  return locator.evaluate(collectDestinationsInPage, false);
}

export async function readHandleDestinations(handle: JSHandle, submitsImplicitly: boolean): Promise<string[]> {
  const element = handle.asElement();
  return element ? element.evaluate(collectDestinationsInPage, submitsImplicitly) : [];
}

export function toNavigationAction(targetUrl: string): ActionDescriptor {
  return { role: NAVIGATION_ROLE, accessibleName: "", targetUrl };
}
