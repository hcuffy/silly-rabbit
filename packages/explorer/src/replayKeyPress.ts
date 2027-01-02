import { readLocatorDestinations, type ActionDescriptor } from "@silly-rabbit/driver";
import type { Locator } from "playwright";
import { guardLiveElement } from "./liveTargetGuard.js";

async function readImplicitSubmitAction(locator: Locator): Promise<ActionDescriptor | undefined> {
  const submit = await locator.evaluate((element) => {
    const form = element instanceof HTMLInputElement || element instanceof HTMLSelectElement ? element.form : null;
    if (!form) {
      return undefined;
    }
    const root = form.getRootNode() as Document | ShadowRoot;
    const submitter = Array.from(root.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input")).find(
      (control) => control.form === form && (control.type === "submit" || control.type === "image"),
    );
    if (!submitter) {
      return undefined;
    }
    const namedElements = [submitter, ...submitter.querySelectorAll("*")];
    const labelledByIds = namedElements.flatMap((node) => node.getAttribute("aria-labelledby")?.split(/\s+/) ?? []);
    const action = submitter.getAttribute("formaction") ?? form.getAttribute("action");
    const name = [
      ...labelledByIds.map((id) => root.getElementById(id)?.textContent),
      ...Array.from(submitter.labels ?? [], (label) => label.textContent),
      ...namedElements.flatMap((node) => [node.getAttribute("aria-label"), node.getAttribute("alt"), node.getAttribute("title")]),
      submitter.textContent,
      submitter.value,
    ]
      .map((part) => part?.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(" ");
    return { name, targetUrl: action ? new URL(action, element.ownerDocument.baseURI).href : undefined };
  });
  if (submit?.name === "") {
    throw new Error("Enter would submit through a button with no accessible name to check against the destructive-action guard");
  }
  return submit === undefined ? undefined : { role: "button", accessibleName: submit.name, targetUrl: submit.targetUrl };
}

export async function pressRecordedKey(
  locator: Locator,
  recordedKey: string | undefined,
  onBeforeAction: ((action: ActionDescriptor) => Promise<void> | void) | undefined,
): Promise<void> {
  const key = recordedKey === "Escape" ? "Escape" : "Enter";
  const submitAction = key === "Enter" ? await readImplicitSubmitAction(locator) : undefined;
  if (submitAction) {
    await onBeforeAction?.(submitAction);
  }
  await locator.press(key);
}

export async function guardReplayElement(
  locator: Locator,
  action: ActionDescriptor,
  onBeforeAction: ((action: ActionDescriptor) => Promise<void> | void) | undefined,
): Promise<void> {
  await onBeforeAction?.(action);
  await guardLiveElement(locator, action, onBeforeAction);
  for (const targetUrl of await readLocatorDestinations(locator)) {
    await onBeforeAction?.({ ...action, targetUrl });
  }
}
