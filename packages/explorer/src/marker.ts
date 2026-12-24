import { randomBytes } from "node:crypto";
import type { ResearchInventory } from "@silly-rabbit/shared";
import type { Page } from "playwright";

const EXCLUDED_FIELD_NAME_PATTERN = /password|passwort|kennwort|token|auth|route|url|e-?mail|\btel|phone|plz|zip|postal|search|such/i;

export function generateMarker(): string {
  return `silly-rabbit-test-${randomBytes(4).toString("hex")}`;
}

export function selectFreeTextFields(inputValues: Record<string, string>, research: ResearchInventory): string[] {
  return Object.keys(inputValues).filter((fieldName) => {
    if (EXCLUDED_FIELD_NAME_PATTERN.test(fieldName)) {
      return false;
    }
    const element = research.elements.find((candidate) => candidate.accessibleName === fieldName);
    return element?.kind === "input" && element.role === "textbox";
  });
}

export async function acceptsFreeText(page: Page, fieldName: string, value: string): Promise<boolean> {
  const field = page.getByRole("textbox", { name: fieldName });
  if ((await field.count()) !== 1) {
    return false;
  }
  return field.evaluate((element, length) => {
    const maxLength = element.getAttribute("maxlength");
    const inputMode = element.getAttribute("inputmode");
    const isTextControl = element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && element.type === "text");
    return (
      (isTextControl || (element as HTMLElement).isContentEditable) &&
      !element.hasAttribute("pattern") &&
      (inputMode === null || inputMode === "text") &&
      (maxLength === null || Number(maxLength) >= length)
    );
  }, value.length);
}

export function injectMarker(inputValues: Record<string, string>, fieldName: string, marker: string): Record<string, string> {
  const existingValue = inputValues[fieldName] ?? "";
  return { ...inputValues, [fieldName]: `${marker} ${existingValue}`.trim() };
}
