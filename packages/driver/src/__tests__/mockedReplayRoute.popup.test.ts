import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { installMockedReplayRoute } from "../mockedReplayRoute.js";

const FIXTURE_URL = "https://mocked-replay.local/";

describe("installMockedReplayRoute — popup windows, real chromium", () => {
  it("serves a popup's fetch from the recording instead of the live backend", async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    let liveApiHits = 0;
    await page.context().route(`${FIXTURE_URL}**`, (route) => {
      if (route.request().url().endsWith("/api/data")) {
        liveApiHits++;
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ source: "live" }) });
      }
      return route.fulfill({ contentType: "text/html", body: "<html><body>ok</body></html>" });
    });
    const bodyPath = join(await mkdtemp(join(tmpdir(), "silly-rabbit-popup-replay-")), "data.json");
    await writeFile(bodyPath, JSON.stringify({ source: "recorded" }));
    await installMockedReplayRoute(page, [{ url: `${FIXTURE_URL}api/data`, method: "GET", status: 200, bodyPath, timestampOffsetMs: 0 }]);
    await page.goto(FIXTURE_URL);

    const popupOpened = page.waitForEvent("popup");
    await page.evaluate(() => void window.open("/popup"));
    const popup = await popupOpened;
    await popup.waitForURL("**/popup");
    const body = await popup.evaluate(async (): Promise<unknown> => (await fetch("/api/data")).json());

    expect(body).toEqual({ source: "recorded" });
    expect(liveApiHits).toBe(0);
    await browser.close();
  });
});
