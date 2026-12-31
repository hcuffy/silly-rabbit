import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachCapture, captureObservation } from "../capture.js";
import { settlePage } from "../settlePage.js";

const BASE_URL = "http://late.local";
const TIMER_DELAY_MS = 1500;

function renderLater(html: string): string {
  return `setTimeout(() => { document.querySelector("main, body > div").innerHTML = ${JSON.stringify(html)}; }, ${TIMER_DELAY_MS});`;
}

function document_(main: string, script = ""): string {
  return `<html><head><meta charset="utf-8"><title>Shop</title></head><body>
<nav><a href="/orders">Orders</a><a href="/loading">Loading</a></nav>
<main>${main}</main>
<script>${script}</script>
</body></html>`;
}

function routerPage(onClick: string): string {
  return document_(
    "<h1>Home</h1>",
    `document.querySelector("a").addEventListener("click", (event) => {
      event.preventDefault();
      history.pushState({}, "", "/orders");
      ${onClick}
    });`,
  );
}

describe("settlePage with late client rendering (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function open(body: string): Promise<Page> {
    const page = await browser.newPage();
    await page.route(`${BASE_URL}/**`, (route) => route.fulfill({ contentType: "text/html", body }));
    await page.goto(BASE_URL);
    return page;
  }

  async function capture(page: Page) {
    const handle = attachCapture(page);
    await settlePage(page);
    return captureObservation(page, handle);
  }

  it("waits for a route that renders after a silent timer instead of capturing the previous page", async () => {
    const page = await open(routerPage(renderLater("<h1>Order list</h1>")));
    await settlePage(page);
    await page.getByRole("link", { name: "Orders" }).click();

    const observation = await capture(page);

    expect(observation.ariaSnapshot).toContain('heading "Order list"');
    expect(observation.ariaSnapshot).not.toContain('heading "Home"');
    expect(observation.renderPending).toBeUndefined();
    await page.close();
  }, 30_000);

  it("is not fooled by a toast that appears before the new route renders", async () => {
    const toast = `document.body.insertAdjacentHTML("beforeend", "<div role='status'>Opening orders</div>");`;
    const page = await open(
      routerPage(toast + renderLater("<h1>Order list</h1>"))
        .replace("<main>", "<div>")
        .replace("</main>", "</div>"),
    );
    await settlePage(page);
    await page.getByRole("link", { name: "Orders" }).click();

    const observation = await capture(page);

    expect(observation.ariaSnapshot).toContain('heading "Order list"');
    await page.close();
  }, 30_000);

  it.each([
    ["an empty app shell", ""],
    ["loading text with an ellipsis", "<h1>Orders</h1><p>Loading orders…</p>"],
    ["a lone loading word", "<p>Loading</p>"],
    ["a busy region", '<div aria-busy="true"><h1>Orders</h1></div>'],
    ["an indeterminate progress bar", '<h1>Orders</h1><div role="progressbar" style="width:10px;height:10px"></div>'],
    ["a skeleton block", '<h1>Orders</h1><div class="Skeleton-row" style="width:10px;height:10px"></div>'],
    ["a suffixed skeleton class", '<h1>Orders</h1><div class="card-skeleton" style="width:10px;height:10px"></div>'],
    ["a component library skeleton", '<h1>Orders</h1><span class="MuiSkeleton-root" style="display:block;width:10px;height:10px"></span>'],
  ])(
    "waits past %s",
    async (_label, placeholder) => {
      const page = await open(document_(placeholder, renderLater("<h1>Order list</h1>")));

      const observation = await capture(page);

      expect(observation.ariaSnapshot).toContain('heading "Order list"');
      expect(observation.renderPending).toBeUndefined();
      await page.close();
    },
    30_000,
  );

  it.each([
    ["a route that never renders", routerPage(""), true],
    ["a placeholder that never resolves", document_("<p>Loading…</p>"), false],
    ["a blank document", "<html><body></body></html>", false],
  ])(
    "marks %s as pending after a bounded wait",
    async (_label, body, needsClick) => {
      const page = await open(body);
      await settlePage(page);
      if (needsClick) {
        await page.getByRole("link", { name: "Orders" }).click();
      }
      const startedAt = performance.now();

      const observation = await capture(page);

      expect(observation.renderPending).toBe(true);
      expect(performance.now() - startedAt).toBeLessThan(15_000);
      await page.close();
    },
    60_000,
  );

  it("sees content that only exists inside a shadow root", async () => {
    const page = await open(
      `<html><body><div id="host"></div><script>
        document.querySelector("#host").attachShadow({ mode: "open" }).innerHTML = "<h1>Inside</h1>";
      </script></body></html>`,
    );

    const observation = await capture(page);

    expect(observation.renderPending).toBeUndefined();
    await page.close();
  }, 30_000);

  it("does not treat a full navigation to identical content as the previous page", async () => {
    const page = await open(document_("<h1>Same</h1>"));
    await settlePage(page);
    await page.goto(`${BASE_URL}/copy`);

    const observation = await capture(page);

    expect(observation.renderPending).toBeUndefined();
    await page.close();
  }, 30_000);

  it.each([
    ["a portaled dialog", `document.body.insertAdjacentHTML("beforeend", "<div role='dialog' aria-modal='true'><h2>New order</h2></div>");`],
    [
      "a native modal dialog",
      `document.body.insertAdjacentHTML("beforeend", "<dialog><h2>New order</h2></dialog>"); document.querySelector("dialog").showModal();`,
    ],
  ])(
    "treats a route that only opens %s as rendered",
    async (_label, openDialog) => {
      const page = await open(routerPage(openDialog));
      await settlePage(page);
      await page.getByRole("link", { name: "Orders" }).click();
      const startedAt = performance.now();

      const observation = await capture(page);

      expect(observation.renderPending).toBeUndefined();
      expect(observation.ariaSnapshot).toContain('heading "New order"');
      expect(performance.now() - startedAt).toBeLessThan(4_000);
      await page.close();
    },
    30_000,
  );

  it.each([
    ["a class that denies a skeleton", '<h1>Orders</h1><div class="no-skeleton" style="width:10px;height:10px"></div>'],
    ["a word that merely contains skeleton", '<h1>Orders</h1><div class="exoskeletons" style="width:10px;height:10px"></div>'],
    ["a skeleton wrapper that now holds content", '<div class="skeleton-wrapper"><h1>Orders</h1></div>'],
  ])(
    "does not keep waiting for %s",
    async (_label, finished) => {
      const page = await open(document_(finished));
      const startedAt = performance.now();

      const observation = await capture(page);

      expect(observation.renderPending).toBeUndefined();
      expect(performance.now() - startedAt).toBeLessThan(4_000);
      await page.close();
    },
    30_000,
  );

  it("does not treat an anchor change or a link named Loading as unfinished rendering", async () => {
    const page = await open(document_("<h1>Docs</h1><a href='#details'>Details</a>"));
    await settlePage(page);
    await page.getByRole("link", { name: "Details" }).click();
    const startedAt = performance.now();

    const observation = await capture(page);

    expect(observation.renderPending).toBeUndefined();
    expect(performance.now() - startedAt).toBeLessThan(4_000);
    await page.close();
  }, 30_000);
});
