import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { settlePage } from "../settlePage.js";

const BASE_URL = "http://polling.local";
const POLLING_PAGE = "<html><body><h1>Live</h1><script>setInterval(() => fetch('/poll'), 100)</script></body></html>";

describe("pages that never go network idle", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("settlePage returns instead of throwing", async () => {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: POLLING_PAGE }));
    await page.goto(BASE_URL);

    await expect(settlePage(page)).resolves.toBeUndefined();
    await page.close();
  }, 20_000);

  it("explore keeps other observations when one route fails", async () => {
    const observations = await explore({
      charter: "smoke check",
      mode: "smoke",
      routes: { include: ["/broken", "/ok"], exclude: [] },
      baseUrl: BASE_URL,
      browser,
      installRoutes: async (context) => {
        await context.route("**/*", (route) =>
          route.request().url().endsWith("/broken") ? route.abort() : route.fulfill({ contentType: "text/html", body: POLLING_PAGE }),
        );
      },
    });

    expect(observations.map((observation) => observation.url)).toContain(`${BASE_URL}/ok`);
    const failed = observations.find((observation) => observation.url === `${BASE_URL}/broken`);
    expect(failed?.consoleErrors?.[0]).toMatch(/route failed to load/);
    expect(failed?.loadFailed).toBe(true);
  }, 30_000);
});
