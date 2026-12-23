import type { JSHandle, Locator, Page } from "playwright";

const MAX_GUARDED_LABEL_CHARACTERS = 200;

export type GuardLabelMode = "own" | "ownOrAncestor" | "focusedSpace" | "focusedEnter";

function collectGuardLabelsInPage(element: Element, mode: GuardLabelMode): string[] {
  const buttonLike =
    'button, a[href], summary, input[type="submit"], input[type="button"], input[type="image"], input[type="reset"], ' +
    '[role="button"], [role="link"], [role="menuitem"]';
  const submitControls = 'button[type="submit"], button:not([type]), input[type="submit"]';

  const labelOf = (target: Element): string => {
    const candidates = [
      target.getAttribute("aria-label"),
      target instanceof HTMLInputElement ? target.value : null,
      target.textContent,
      target.getAttribute("title"),
    ];
    const distinct = new Set(candidates.map((candidate) => (candidate ?? "").trim()).filter((candidate) => candidate.length > 0));
    return [...distinct].join(" ");
  };

  if (mode === "own") {
    return [labelOf(element)];
  }
  if (mode === "ownOrAncestor") {
    const own = labelOf(element);
    const ancestor = own.length === 0 ? element.closest("button,a,[role],input") : null;
    return [ancestor ? labelOf(ancestor) : own];
  }
  if (element.matches(buttonLike)) {
    return [labelOf(element)];
  }
  const form = element instanceof HTMLTextAreaElement ? null : (element as Partial<HTMLInputElement>).form;
  if (mode === "focusedEnter" && form) {
    return Array.from(form.elements)
      .filter((control) => control.matches(submitControls))
      .map((control) => labelOf(control));
  }
  return [];
}

function truncate(labels: string[]): string[] {
  return labels.map((label) => label.slice(0, MAX_GUARDED_LABEL_CHARACTERS));
}

export async function readLocatorGuardLabel(locator: Locator, mode: GuardLabelMode): Promise<string> {
  const labels = await locator.evaluate(collectGuardLabelsInPage, mode);
  return truncate(labels)[0] ?? "";
}

async function readHandleGuardLabels(handle: JSHandle, mode: GuardLabelMode): Promise<string[]> {
  const element = handle.asElement();
  if (!element) {
    return [];
  }
  return truncate(await element.evaluate(collectGuardLabelsInPage, mode));
}

export async function readFocusedGuardLabels(page: Page, mode: "focusedSpace" | "focusedEnter"): Promise<string[]> {
  const handle = await page.evaluateHandle(() => document.activeElement);
  return readHandleGuardLabels(handle, mode);
}

export async function readPointGuardLabels(page: Page, x: number, y: number): Promise<string[]> {
  const handle = await page.evaluateHandle(([pointX, pointY]) => document.elementFromPoint(pointX ?? 0, pointY ?? 0), [x, y]);
  const labels = await readHandleGuardLabels(handle, "ownOrAncestor");
  return labels.length > 0 ? labels : [""];
}
