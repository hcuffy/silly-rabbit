import type { ActionDescriptor } from "@silly-rabbit/driver";
import type { Locator } from "playwright";

async function readImplicitSubmitAction(locator: Locator): Promise<ActionDescriptor | undefined> {
  const accessibleName = await locator.evaluate((element) => {
    const form = element instanceof HTMLInputElement || element instanceof HTMLSelectElement ? element.form : null;
    const submitter = Array.from(document.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input")).find(
      (control) => control.form === form && (control.type === "submit" || control.type === "image"),
    );
    if (!form || !submitter) {
      return undefined;
    }
    const labelledBy = submitter.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
    return [
      ...labelledBy.map((id) => document.getElementById(id)?.textContent),
      submitter.getAttribute("aria-label"),
      submitter.textContent,
      submitter.value,
      submitter.getAttribute("title"),
      submitter.getAttribute("alt"),
    ]
      .filter(Boolean)
      .join(" ")
      .trim();
  });
  return accessibleName ? { role: "button", accessibleName } : undefined;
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
