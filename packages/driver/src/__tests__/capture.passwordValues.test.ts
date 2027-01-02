import { deriveFingerprint } from "@silly-rabbit/engine";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { attachCapture, captureObservation } from "../capture.js";

describe("captureObservation password values", () => {
  it.each(["hunter2-plain", 'p"w: \\ 1', "7"])("never lets %s leave capture", async (password) => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const handle = attachCapture(page);
      await page.setContent('<h1>Step 1</h1><label>Unlock <input type="password"></label><input type="password" aria-label="Zugang: A">');
      for (const field of await page.locator("input").all()) {
        await field.fill(password);
      }

      const { ariaSnapshot } = await captureObservation(page, handle);
      const { textSnapshot } = deriveFingerprint(ariaSnapshot);

      expect(ariaSnapshot).toContain('heading "Step 1" [level=1]');
      expect(textSnapshot.match(/- text "\[redacted\]"/g)).toHaveLength(2);
      if (password.length > 1) {
        expect(ariaSnapshot).not.toContain(password.slice(0, 2));
      }
    } finally {
      await browser.close();
    }
  });
});
