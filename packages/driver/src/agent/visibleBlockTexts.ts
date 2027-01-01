import type { Page } from "playwright";

const USER_INPUT =
  "input, textarea, select, option, [contenteditable]:not([contenteditable='false']), " +
  "[role='textbox'], [role='searchbox'], [role='combobox'], [role='spinbutton'], [role='option']:not([aria-selected='true'])";

export async function readVisibleBlockTexts(page: Page): Promise<string[]> {
  return page.evaluate((userInput) => {
    const hasOwnText = (element: Element) =>
      [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "");
    const isSentenceFragment = (element: HTMLElement) => {
      for (let current = element; current.parentElement; current = current.parentElement) {
        if (hasOwnText(current.parentElement)) {
          return true;
        }
        if (!(current.parentElement instanceof HTMLElement) || current.parentElement.innerText.trim() !== current.innerText.trim()) {
          return false;
        }
      }
      return false;
    };
    return [...document.body.querySelectorAll("*")]
      .filter((element) => element instanceof HTMLElement)
      .filter((element) => {
        const display = getComputedStyle(element).display;
        return (
          !display.startsWith("inline") &&
          display !== "contents" &&
          element.checkVisibility({ visibilityProperty: true }) &&
          !element.closest("[aria-hidden='true']") &&
          !element.closest(userInput) &&
          !isSentenceFragment(element) &&
          !element.querySelector("textarea, select, [contenteditable]:not([contenteditable='false'])")
        );
      })
      .map((element) => element.innerText);
  }, USER_INPUT);
}
