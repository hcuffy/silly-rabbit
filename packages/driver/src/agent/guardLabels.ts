import type { JSHandle, Locator, Page } from "playwright";
import { readHandleDestinations } from "./guardDestinations.js";

const MAX_GUARDED_LABEL_CHARACTERS = 200;
const UNREADABLE_LABEL = "";

export type GuardLabelMode = "element" | "focusedKey" | "focusedSpace" | "focusedEnter";

export interface GuardEffectTarget {
  role: string;
  name: string;
}

export interface GuardTarget {
  role: string;
  name: string;
  labels: string[];
  effectTargets: GuardEffectTarget[];
  destinations?: string[];
}

function collectGuardTargetInPage(element: Element, mode: GuardLabelMode): GuardTarget {
  const interactive =
    'button, a[href], summary, input[type="submit"], input[type="button"], input[type="image"], input[type="reset"], ' +
    '[role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"], ' +
    '[role="treeitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="listitem"]';
  const buttonLike =
    'button, a[href], summary, input[type="submit"], input[type="button"], input[type="image"], input[type="reset"], ' +
    '[role="button"], [role="link"], [role="menuitem"]';
  const submitControls = 'button[type="submit"], button:not([type]), input[type="submit"], input[type="image"]';
  const implicitSubmissionTypes = ["text", "search", "url", "tel", "email", "password", "date", "month", "week", "time", "datetime-local", "number"];

  const distinctText = (candidates: Array<string | null | undefined>): string => {
    const distinct = new Set(candidates.map((candidate) => (candidate ?? "").trim()).filter((candidate) => candidate.length > 0));
    return [...distinct].join(" ");
  };

  const spacedText = (target: Element): string => {
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? "").trim();
      if (text.length > 0) {
        parts.push(text);
      }
    }
    return parts.join(" ");
  };

  const isButtonInput = (target: Element): boolean =>
    target instanceof HTMLInputElement && ["submit", "button", "reset", "image"].includes(target.type.toLowerCase());

  const descendantNames = (target: Element): Array<string | null> =>
    Array.from(target.querySelectorAll("[aria-label], [alt], [title]")).flatMap((descendant) => [
      descendant.getAttribute("aria-label"),
      descendant.getAttribute("alt"),
      descendant.getAttribute("title"),
    ]);

  const labelOf = (target: Element): string =>
    distinctText([
      target.getAttribute("aria-label"),
      isButtonInput(target) ? (target as HTMLInputElement).value : null,
      target.getAttribute("alt"),
      target.textContent,
      spacedText(target),
      target.getAttribute("title"),
      ...descendantNames(target),
    ]);

  const referencedText = (target: Element): string =>
    (target.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .map((id) => (id ? (document.getElementById(id)?.textContent ?? "") : ""))
      .join(" ");

  const associatedLabels = (target: Element): string =>
    Array.from((target as Partial<HTMLInputElement>).labels ?? [])
      .map((label) => label.textContent ?? "")
      .join(" ");

  const nameOf = (target: Element): string =>
    distinctText([labelOf(target), referencedText(target), associatedLabels(target), target.getAttribute("placeholder")]);

  const roleOf = (target: Element): string => {
    const explicit = target.getAttribute("role")?.trim().split(/\s+/)[0];
    if (explicit) {
      return explicit.toLowerCase();
    }
    const tag = target.tagName.toLowerCase();
    if (tag === "a") {
      return target.hasAttribute("href") ? "link" : "generic";
    }
    if (tag === "button" || tag === "summary") {
      return "button";
    }
    if (tag === "select") {
      return "combobox";
    }
    if (tag === "textarea") {
      return "textbox";
    }
    if (tag === "option") {
      return "option";
    }
    if (tag === "li") {
      return "listitem";
    }
    if (tag !== "input") {
      return "generic";
    }
    const type = ((target as HTMLInputElement).type || "text").toLowerCase();
    const byType: Record<string, string> = {
      submit: "button",
      button: "button",
      image: "button",
      reset: "button",
      checkbox: "checkbox",
      radio: "radio",
      range: "slider",
      number: "spinbutton",
      search: "searchbox",
    };
    return byType[type] ?? "textbox";
  };

  const isFormField = (target: Element): boolean => /^(input|textarea|select)$/i.test(target.tagName) && !target.matches(buttonLike);

  const primaryOf = (target: Element): Element => (isFormField(target) ? target : (target.closest(interactive) ?? target));

  const describe = (target: Element): GuardEffectTarget => ({ role: roleOf(target), name: nameOf(target) });

  const distinctLabels = (labels: string[]): string[] => [...new Set(labels.filter((label) => label.length > 0))];

  if (mode === "element") {
    const primary = primaryOf(element);
    return { ...describe(primary), labels: distinctLabels([labelOf(element), labelOf(primary)]), effectTargets: [] };
  }

  const own = describe(element);
  const choicesOf = (target: Element): string[] => {
    if (target instanceof HTMLSelectElement) {
      return Array.from(target.options, (option) => option.label);
    }
    if (target instanceof HTMLInputElement && target.type === "radio") {
      return Array.from((target.form ?? document).querySelectorAll<HTMLInputElement>("input[type='radio']"))
        .filter((radio) => radio.name === target.name)
        .map(nameOf);
    }
    return [];
  };
  if (mode === "focusedKey") {
    return { ...own, labels: distinctLabels(choicesOf(element)), effectTargets: [] };
  }
  if (element.matches(buttonLike)) {
    return { ...own, labels: [labelOf(element)], effectTargets: [] };
  }
  const isTextEntry =
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable) ||
    (element instanceof HTMLInputElement && implicitSubmissionTypes.includes(element.type.toLowerCase()));
  const focusableControls = '[tabindex]:not(body, main, [role="main"], [role="region"], [role="dialog"])';
  const activatable = `${interactive}, input[type="checkbox"], input[type="radio"], ${focusableControls}`;
  const choices = choicesOf(element);
  const controlLabels = !isTextEntry && element.matches(activatable) ? distinctLabels([labelOf(element), nameOf(element), ...choices]) : [];
  const isUnnamedControl = !isTextEntry && element.matches(activatable) && controlLabels.length === 0;
  const ownLabels = isUnnamedControl ? [""] : controlLabels;
  const form = element instanceof HTMLTextAreaElement ? null : (element as Partial<HTMLInputElement>).form;
  if (mode !== "focusedEnter" || !form) {
    return { ...own, labels: ownLabels.length > 0 ? ownLabels : choices, effectTargets: [] };
  }

  const submitters = [
    ...Array.from(form.elements).filter((control) => control.matches(submitControls)),
    ...Array.from(document.querySelectorAll("input[type='image']")).filter((control) => (control as HTMLInputElement).form === form),
  ];
  if (submitters.length > 0) {
    return {
      ...own,
      labels: [...ownLabels, ...submitters.map((control) => labelOf(control))],
      effectTargets: submitters.map((control) => ({ role: "button", name: nameOf(control) })),
    };
  }

  const blockingFields = Array.from(form.elements).filter(
    (control) => control instanceof HTMLInputElement && implicitSubmissionTypes.includes((control.type || "text").toLowerCase()),
  );
  if (blockingFields.length > 1) {
    return { ...own, labels: ownLabels, effectTargets: [] };
  }
  const legend = form.querySelector("legend")?.textContent;
  const formLabels = distinctLabels([
    form.getAttribute("aria-label") ?? "",
    form.getAttribute("title") ?? "",
    form.getAttribute("name") ?? "",
    form.id,
    form.getAttribute("action") ?? "",
    legend ?? "",
    nameOf(element),
  ]);
  return {
    ...own,
    labels: formLabels.length > 0 ? [...ownLabels, ...formLabels] : [""],
    effectTargets: [{ role: "form", name: formLabels[0] ?? "" }],
  };
}

function truncateTarget(target: GuardTarget): GuardTarget {
  const cut = (text: string): string => text.slice(0, MAX_GUARDED_LABEL_CHARACTERS);
  return {
    role: target.role,
    name: cut(target.name),
    labels: target.labels.map(cut),
    effectTargets: target.effectTargets.map((effect) => ({ role: effect.role, name: cut(effect.name) })),
    destinations: target.destinations,
  };
}

export async function readLocatorGuardTarget(locator: Locator, mode: GuardLabelMode): Promise<GuardTarget> {
  return truncateTarget(await locator.evaluate(collectGuardTargetInPage, mode));
}

async function readHandleGuardTarget(handle: JSHandle, mode: GuardLabelMode): Promise<GuardTarget | undefined> {
  const element = handle.asElement();
  if (!element) {
    return undefined;
  }
  const target = truncateTarget(await element.evaluate(collectGuardTargetInPage, mode));
  return mode === "focusedKey" ? target : { ...target, destinations: await readHandleDestinations(handle, mode === "focusedEnter") };
}

export async function readFocusedGuardTarget(page: Page, mode: Exclude<GuardLabelMode, "element">): Promise<GuardTarget | undefined> {
  const handle = await page.evaluateHandle(() => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  });
  return readHandleGuardTarget(handle, mode);
}

export async function readPointGuardTarget(page: Page, x: number, y: number): Promise<GuardTarget | undefined> {
  const handle = await page.evaluateHandle(([pointX, pointY]) => document.elementFromPoint(pointX ?? 0, pointY ?? 0), [x, y]);
  const target = await readHandleGuardTarget(handle, "element");
  return target && target.labels.length === 0 ? { ...target, labels: [UNREADABLE_LABEL] } : target;
}
