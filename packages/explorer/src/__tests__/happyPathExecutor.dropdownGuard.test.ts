import type { SectionElement } from "@silly-rabbit/shared";
import { assertNotDestructive, SafetyViolation } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fillElement } from "../happyPathExecutor.js";

const DROPDOWN_ELEMENT: SectionElement = { kind: "dropdown", accessibleName: "Reason", role: "combobox" };

const DROPDOWN_PAGE = `
  <html><body>
    <button role="combobox" aria-label="Reason" aria-expanded="false" onclick="document.getElementById('menu').hidden = false">Pick one</button>
    <div id="menu" role="listbox" hidden>
      <div role="option" onclick="document.title = 'Löschen selected'">Löschen</div>
      <div role="option" onclick="document.title = 'Rename selected'">Rename</div>
    </div>
  </body></html>
`;

describe("fillElement — dropdown option clicks go through the safety guard, real chromium", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("asks the guard about the option (role option, value as accessible name) before clicking it", async () => {
    await page.setContent(DROPDOWN_PAGE);
    const onBeforeAction = vi.fn();

    await fillElement(page, DROPDOWN_ELEMENT, { value: "Rename", onBeforeAction });

    expect(onBeforeAction).toHaveBeenCalledWith({ role: "option", accessibleName: "Rename" });
    expect(await page.title()).toBe("Rename selected");
  });

  it("a destructive option is refused by the real guard and never clicked", async () => {
    await page.setContent(DROPDOWN_PAGE);

    await expect(
      fillElement(page, DROPDOWN_ELEMENT, { value: "Löschen", onBeforeAction: (action) => assertNotDestructive(action) }),
    ).rejects.toBeInstanceOf(SafetyViolation);

    expect(await page.title()).not.toBe("Löschen selected");
  });
});
