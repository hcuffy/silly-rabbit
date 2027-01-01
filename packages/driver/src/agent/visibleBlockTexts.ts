import type { Page } from "playwright";

const USER_INPUT =
  "input, textarea, select, option, [contenteditable]:not([contenteditable='false']), " +
  "[role='textbox'], [role='searchbox'], [role='combobox'], [role='spinbutton'], [role='option']:not([aria-selected='true'])";

export async function readVisibleBlockTexts(page: Page): Promise<string[]> {
  return page.evaluate((userInput) => {
    return [...document.body.querySelectorAll<HTMLElement>("*")]
      .filter((element) => {
        const display = getComputedStyle(element).display;
        return (
          !display.startsWith("inline") &&
          display !== "contents" &&
          element.checkVisibility({ visibilityProperty: true }) &&
          !element.closest("[aria-hidden='true']") &&
          !element.closest(userInput) &&
          !element.querySelector("textarea, select, [contenteditable]:not([contenteditable='false'])")
        );
      })
      .map((element) => element.innerText);
  }, USER_INPUT);
}
