import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachCapture, captureObservation } from "../capture.js";
import { readRenderedState } from "../renderReadiness.js";
import { settlePage } from "../settlePage.js";

const BASE_URL = "http://panel.local";
const TIMER_DELAY_MS = 1500;
const SIDEBAR = "<aside><a href='/help'>Help</a></aside>";

function later(script: string): string {
  return `setTimeout(() => { ${script} }, ${TIMER_DELAY_MS});`;
}

function addToBody(html: string): string {
  return `document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(html)});`;
}

function renderMain(html: string): string {
  return `document.querySelector("main").innerHTML = ${JSON.stringify(html)};`;
}

function routerPage(onClick: string, extra = ""): string {
  return `<html><head><meta charset="utf-8"><title>Shop</title></head><body>
<nav><a href="/orders">Orders</a></nav>
<main><h1>Home</h1></main>
${extra}
<script>
document.querySelector("a").addEventListener("click", (event) => {
  event.preventDefault();
  history.pushState({}, "", "/orders");
  ${onClick}
});
</script>
</body></html>`;
}

describe("settlePage with side panels outside main (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function navigate(body: string, beforeClick = "") {
    const page: Page = await browser.newPage();
    await page.route(`${BASE_URL}/**`, (route) => route.fulfill({ contentType: "text/html", body }));
    await page.goto(BASE_URL);
    await settlePage(page);
    await page.evaluate(beforeClick);
    await page.getByRole("link", { name: "Orders" }).click();
    const startedAt = performance.now();
    const handle = attachCapture(page);
    await settlePage(page);
    const observation = await captureObservation(page, handle);
    return { page, observation, elapsed: performance.now() - startedAt };
  }

  it.each([
    ["an aside", "<aside><h2>Order 7</h2></aside>"],
    ["a complementary region", "<div role='complementary'><h2>Order 7</h2></div>"],
  ])(
    "treats a route that only opens %s as rendered",
    async (_label, panel) => {
      const { page, observation, elapsed } = await navigate(routerPage(addToBody(panel), SIDEBAR));

      expect(observation.renderPending).toBeUndefined();
      expect(observation.ariaSnapshot).toContain('heading "Order 7"');
      expect(elapsed).toBeLessThan(4_000);
      await page.close();
    },
    30_000,
  );

  it.each([
    ["stays unchanged", ""],
    ["is mounted again", `document.querySelector("aside").outerHTML = ${JSON.stringify(SIDEBAR)};`],
    ["changes its text in place", `document.querySelector("aside a").textContent = "Order help";`],
  ])(
    "still waits for late main content when a permanent sidebar %s",
    async (_label, touchSidebar) => {
      const { page, observation } = await navigate(routerPage(touchSidebar + later(renderMain("<h1>Order list</h1>")), SIDEBAR));

      expect(observation.ariaSnapshot).toContain('heading "Order list"');
      expect(observation.renderPending).toBeUndefined();
      await page.close();
    },
    30_000,
  );

  const filledSidebar = `document.querySelector("aside").innerHTML = "<a href='/help'>Help</a>";`;
  const loadingSidebar = "<aside><div role='status'>Loading…</div></aside>";

  it.each([
    { change: "fills after the previous page settled", sidebar: loadingSidebar, beforeClick: filledSidebar, onClick: "" },
    { change: "fills on the click", sidebar: loadingSidebar, beforeClick: "", onClick: filledSidebar },
    { change: "is mounted after the previous page settled", sidebar: "", beforeClick: addToBody(SIDEBAR), onClick: "" },
    {
      change: "is remounted with changed text",
      sidebar: SIDEBAR,
      beforeClick: "",
      onClick: `document.querySelector("aside").outerHTML = "<aside><b>Orders</b></aside>";`,
    },
  ])(
    "does not capture the old main when a permanent sidebar $change",
    async ({ sidebar, beforeClick, onClick }) => {
      const { page, observation } = await navigate(routerPage(onClick + later(renderMain("<h1>Order list</h1>")), sidebar), beforeClick);

      expect(observation.ariaSnapshot).toContain('heading "Order list"');
      expect(observation.renderPending).toBeUndefined();
      await page.close();
    },
    30_000,
  );

  it.each([
    ["removing", `document.querySelector("aside").remove();`],
    ["hiding", `document.querySelector("aside").hidden = true;`],
  ])(
    "treats a route that closes a panel by %s it as rendered",
    async (_label, close) => {
      const back = `addEventListener("popstate", () => { ${close} });`;
      const { page } = await navigate(routerPage(addToBody("<aside><h2>Order 7</h2></aside>") + back));
      await settlePage(page);
      const handle = attachCapture(page);
      const startedAt = performance.now();
      await page.goBack();
      await settlePage(page);
      const observation = await captureObservation(page, handle);

      expect(observation.renderPending).toBeUndefined();
      expect(observation.ariaSnapshot).not.toContain('heading "Order 7"');
      expect(performance.now() - startedAt).toBeLessThan(4_000);
      await page.close();
    },
    30_000,
  );

  const openOrder = addToBody("<aside id='order'><h2>Order 7</h2></aside>");
  const removeOrder = `document.querySelector("#order").remove();`;

  async function leaveOpenPanel(leave: string, sidebar = "") {
    const { page } = await navigate(routerPage(openOrder, sidebar));
    const handle = attachCapture(page);
    await page.evaluate(leave);
    await settlePage(page);
    return { page, observation: await captureObservation(page, handle) };
  }

  it.each([
    { close: "removed", script: removeOrder, sidebar: "" },
    { close: "hidden", script: `document.querySelector("#order").hidden = true;`, sidebar: "" },
    { close: "removed beside a permanent sidebar", script: removeOrder, sidebar: SIDEBAR },
  ])(
    "waits for the new main when another route has the open panel $close",
    async ({ script, sidebar }) => {
      const leave = `history.pushState({}, "", "/customers"); ${script} ${later(renderMain("<h1>Customers</h1>"))}`;
      const { page, observation } = await leaveOpenPanel(leave, sidebar);

      expect(observation.ariaSnapshot).toContain('heading "Customers"');
      expect(observation.renderPending).toBeUndefined();
      await page.close();
    },
    30_000,
  );

  it.each([
    { change: "swaps the opened panel for another", script: removeOrder + addToBody("<aside><p>Tips</p></aside>"), sidebar: "" },
    { change: "removes only a permanent sidebar", script: `document.querySelector("aside:not(#order)").remove();`, sidebar: SIDEBAR },
  ])(
    "waits for the new main when returning $change",
    async ({ script, sidebar }) => {
      const leave = `history.pushState({}, "", "/"); ${script} ${later(renderMain("<h1>Fresh home</h1>"))}`;
      const { page, observation } = await leaveOpenPanel(leave, sidebar);

      expect(observation.ariaSnapshot).toContain('heading "Fresh home"');
      await page.close();
    },
    30_000,
  );

  it("treats closing panels opened over several routes as rendered on the route they came from", async () => {
    const { page } = await navigate(routerPage(openOrder));
    await page.evaluate(`history.pushState({}, "", "/orders/notes"); ${addToBody("<aside id='notes'><h2>Notes</h2></aside>")}`);
    await settlePage(page);
    const handle = attachCapture(page);
    await page.evaluate(`history.pushState({}, "", "/"); ${removeOrder} document.querySelector("#notes").remove();`);
    await settlePage(page);

    const observation = await captureObservation(page, handle);

    expect(observation.renderPending).toBeUndefined();
    await page.close();
  }, 30_000);

  it.each([
    ["display none", "style='display:none'", `document.querySelector("aside").style.display = "";`],
    ["visibility hidden", "style='visibility:hidden'", `document.querySelector("aside").style.visibility = "";`],
    ["the hidden attribute", "hidden", `document.querySelector("aside").hidden = false;`],
  ])(
    "treats revealing a panel with %s as opening it",
    async (_label, hidden, reveal) => {
      const { page, observation } = await navigate(routerPage(reveal, `<aside ${hidden}><button>Close</button></aside>`));

      expect(observation.renderPending).toBeUndefined();
      await page.close();
    },
    30_000,
  );

  it.each([
    ["empty", ""],
    ["still loading", "<p>Loading…</p>"],
  ])(
    "does not let a sidebar make a main that is %s count as rendered",
    async (_label, main) => {
      const { page, observation } = await navigate(routerPage(renderMain(main) + addToBody(SIDEBAR)));

      expect(observation.renderPending).toBe(true);
      await page.close();
    },
    30_000,
  );

  it("does not wait for loading text in a permanent panel once the route has rendered", async () => {
    const { page, observation, elapsed } = await navigate(routerPage(renderMain("<h1>Order list</h1>"), "<aside>Loading…</aside>"));

    expect(observation.renderPending).toBeUndefined();
    expect(elapsed).toBeLessThan(4_000);
    await page.close();
  }, 30_000);

  it("waits for an opened panel to finish loading", async () => {
    const fill = later(`document.querySelector("aside").innerHTML = "<h2>Order 7</h2>";`);
    const { page, observation } = await navigate(routerPage(addToBody("<aside><p>Loading…</p></aside>") + fill));

    expect(observation.ariaSnapshot).toContain('heading "Order 7"');
    expect(observation.renderPending).toBeUndefined();
    await page.close();
  }, 30_000);

  it.each([
    ["display none", "<aside style='display:none'><h2>Order 7</h2></aside>"],
    ["visibility hidden", "<aside style='visibility:hidden'><h2>Order 7</h2></aside>"],
    ["the hidden attribute", "<aside hidden><h2>Order 7</h2></aside>"],
  ])(
    "ignores a panel with %s",
    async (_label, panel) => {
      const { page, observation } = await navigate(routerPage(addToBody(panel)));

      expect(observation.renderPending).toBe(true);
      await page.close();
    },
    30_000,
  );

  it.each([
    ["an aside in an aside", "<aside><h2>Order 7</h2><aside><p>Notes</p></aside></aside>"],
    [
      "a complementary region in a complementary region",
      "<div role='complementary'><h2>Order 7</h2><div role='complementary'><p>Notes</p></div></div>",
    ],
  ])(
    "counts %s once",
    async (_label, panel) => {
      const page = await browser.newPage();
      await page.setContent("<main><h1>Home</h1></main>");
      await page.evaluate((html) => document.body.insertAdjacentHTML("beforeend", html), panel);

      const state = await readRenderedState(page);

      expect(state?.panels.map((found) => found.content)).toEqual(["Order 7\nNotes"]);
      await page.close();
    },
    30_000,
  );
});
