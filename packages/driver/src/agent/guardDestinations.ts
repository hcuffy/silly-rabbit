import type { ActionDescriptor } from "@silly-rabbit/shared";
import type { JSHandle, Locator } from "playwright";

export const NAVIGATION_ROLE = "navigation";

function collectDestinationsInPage(element: Element, submitsImplicitly: boolean): string[] {
  const resolve = (value: string | null | undefined): string[] => {
    const trimmed = value?.trim() ?? "";
    if (trimmed === "") {
      return [];
    }
    try {
      return [trimmed.startsWith("#") ? new URL(`/${trimmed}`, location.href).href : new URL(trimmed, document.baseURI).href];
    } catch {
      return [trimmed];
    }
  };
  const itemContainers = 'li, tr, [role="listitem"], [role="menuitem"], [role="tab"], [role="option"], [role="treeitem"], [role="row"]';
  const link = element.closest("a[href], area[href]") ?? (element.matches(itemContainers) ? element.querySelector("a[href]") : null);
  const control = element.closest("button, input, select") ?? element;
  const form = (control as Partial<HTMLInputElement>).form;
  const type = (control as Partial<HTMLInputElement>).type ?? "";
  const changesState = control.tagName === "SELECT" || ["submit", "image", "checkbox", "radio"].includes(type);
  const implicitTypes = ["text", "search", "url", "tel", "email", "password", "date", "month", "week", "time", "datetime-local", "number"];
  const isImplicitSubmission = submitsImplicitly && control.tagName === "INPUT" && [...implicitTypes, "checkbox", "radio"].includes(type);
  const defaultSubmitter =
    isImplicitSubmission && form
      ? Array.from((form.getRootNode() as Document | ShadowRoot).querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input")).find(
          (candidate) => candidate.form === form && (candidate.type === "submit" || candidate.type === "image"),
        )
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

export function toGuardedUrl(href: string, currentUrl: string): string {
  return new URL(href.startsWith("#") ? `/${href}` : href, currentUrl).toString();
}

export async function readOptionDestinations(locator: Locator, option: string): Promise<string[]> {
  const value = await locator.evaluate(
    (element, label) => Array.from((element as HTMLSelectElement).options ?? []).find((candidate) => candidate.label === label)?.value,
    option,
  );
  return value && /^(?:\/|https?:)/i.test(value) ? [new URL(value, locator.page().url()).href] : [];
}
