import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAgentSession } from "../agent/agentSession.js";
import { attachCapture, captureObservation } from "../capture.js";
import { settlePage } from "../settlePage.js";

const BASE_URL = "http://spa.local";
const CHUNK_DELAY_MS = 1500;

const SPA_PAGE = `<html><head><title>Installation</title></head><body>
<a href="/writing-tests">Writing tests</a>
<main><h1>Installation</h1></main>
<script>
  document.querySelector("a").addEventListener("click", (event) => {
    event.preventDefault();
    history.pushState({}, "", "/writing-tests");
    const chunk = document.createElement("script");
    chunk.src = "/chunk.js";
    document.head.appendChild(chunk);
  });
</script>
</body></html>`;

const ROUTE_CHUNK = `document.querySelector("main").innerHTML = "<h1>Writing tests</h1>"; document.title = "Writing tests";`;

const FETCH_DELAY_MS = 400;
const RENDER_DELAY_MS = 250;

const DATA_PAGE = `<html><head><title>Docs</title></head><body>
<a href="/writing-tests">Writing tests</a>
<main><h1>Installation</h1></main>
<script>
  document.querySelector("a").addEventListener("click", async (event) => {
    event.preventDefault();
    history.pushState({}, "", "/writing-tests");
    const heading = await (await fetch("/data")).text();
    setTimeout(() => { document.querySelector("main").innerHTML = "<h1>" + heading + "</h1>"; }, ${RENDER_DELAY_MS});
  });
</script>
</body></html>`;

async function openSpa(browser: Browser): Promise<Page> {
  const page = await browser.newPage();
  await page.route(`${BASE_URL}/**`, async (route) => {
    if (!route.request().url().endsWith("/chunk.js")) {
      await route.fulfill({ contentType: "text/html", body: SPA_PAGE });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, CHUNK_DELAY_MS));
    await route.fulfill({ contentType: "text/javascript", body: ROUTE_CHUNK });
  });
  return page;
}

describe("client-side route changes after load and networkidle", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("records the new route's tree, title and url in agent mode", async () => {
    const page = await openSpa(browser);
    const session = createAgentSession({ page, capture: attachCapture(page), baseUrl: BASE_URL });
    await page.goto(BASE_URL);
    await settlePage(page);

    await session.executeBatch([{ kind: "click", target: { by: "role", role: "link", value: "Writing tests" } }]);
    const observation = await session.recordObservation();

    expect(observation.url).toBe(`${BASE_URL}/writing-tests`);
    expect(observation.documentTitle).toBe("Writing tests");
    expect(observation.ariaSnapshot).toContain('heading "Writing tests"');
    expect(observation.ariaSnapshot).not.toContain('heading "Installation"');
    await page.close();
  }, 30_000);

  it("recaptures when the title shifts mid-capture", async () => {
    const page = await openSpa(browser);
    const handle = attachCapture(page);
    await page.goto(BASE_URL);
    const takeScreenshot = page.screenshot.bind(page);
    let shifted = false;
    page.screenshot = async (options) => {
      if (!shifted) {
        shifted = true;
        await page.evaluate(ROUTE_CHUNK);
      }
      return takeScreenshot(options);
    };

    const observation = await captureObservation(page, handle);

    expect(observation.documentTitle).toBe("Writing tests");
    expect(observation.ariaSnapshot).toContain('heading "Writing tests"');
    await page.close();
  }, 30_000);

  it("waits for the render that follows a route's data fetch when the title is unchanged", async () => {
    const page = await browser.newPage();
    await page.route(`${BASE_URL}/**`, async (route) => {
      if (!route.request().url().endsWith("/data")) {
        await route.fulfill({ contentType: "text/html", body: DATA_PAGE });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, FETCH_DELAY_MS));
      await route.fulfill({ contentType: "text/plain", body: "Writing tests" });
    });
    const handle = attachCapture(page);
    await page.goto(BASE_URL);
    await settlePage(page);

    await page.getByRole("link", { name: "Writing tests" }).click();
    await settlePage(page);
    const observation = await captureObservation(page, handle);

    expect(observation.ariaSnapshot).toContain('heading "Writing tests"');
    expect(observation.ariaSnapshot).not.toContain('heading "Installation"');
    await page.close();
  }, 30_000);
});
