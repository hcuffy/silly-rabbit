// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "styles.css"), "utf-8");
const tooltip = "A browser login saved on this machine, for testing pages behind a sign-in. Only its name is shown.";
const fixture = `<style>${css}</style>
<div style="display: flex; justify-content: flex-end">
  <span class="field-hint" tabindex="0" data-tooltip="${tooltip}">?</span>
</div>`;

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ chromiumSandbox: process.env.CHROMIUM_SANDBOX_DISABLED !== "true" });
});

afterAll(async () => {
  await browser.close();
});

async function horizontalOverflow(width: number, focusHint: boolean): Promise<number> {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.setContent(fixture);
  if (focusHint) {
    await page.keyboard.press("Tab");
  }
  const overflow = await page.evaluate<number>("document.documentElement.scrollWidth - window.innerWidth");
  await page.close();
  return overflow;
}

describe("field hint tooltip overflow", () => {
  it.each([375, 640, 1280])("adds no horizontal overflow while hidden at %ipx", async (width) => {
    expect(await horizontalOverflow(width, false)).toBe(0);
  });

  it.each([375, 640])("stays inside the viewport when focused at %ipx", async (width) => {
    expect(await horizontalOverflow(width, true)).toBe(0);
  });
});
