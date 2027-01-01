import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRenderedState } from "../renderReadiness.js";
import { addToBody, later, navigate, renderMain, routerPage, SIDEBAR } from "./sidePanelPages.js";

describe("settlePage with side panels outside main (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it.each([
    ["an aside", "<aside><h2>Order 7</h2></aside>"],
    ["a complementary region", "<div role='complementary'><h2>Order 7</h2></div>"],
  ])(
    "treats a route that only opens %s as rendered",
    async (_label, panel) => {
      const { page, observation, elapsed } = await navigate(browser, routerPage(addToBody(panel), SIDEBAR));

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
      const { page, observation } = await navigate(browser, routerPage(touchSidebar + later(renderMain("<h1>Order list</h1>")), SIDEBAR));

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
      const { page, observation } = await navigate(browser, routerPage(onClick + later(renderMain("<h1>Order list</h1>")), sidebar), beforeClick);

      expect(observation.ariaSnapshot).toContain('heading "Order list"');
      expect(observation.renderPending).toBeUndefined();
      await page.close();
    },
    30_000,
  );

  it.each([
    ["display none", "style='display:none'", `document.querySelector("aside").style.display = "";`],
    ["visibility hidden", "style='visibility:hidden'", `document.querySelector("aside").style.visibility = "";`],
    ["the hidden attribute", "hidden", `document.querySelector("aside").hidden = false;`],
  ])(
    "treats revealing a panel with %s as opening it",
    async (_label, hidden, reveal) => {
      const { page, observation } = await navigate(browser, routerPage(reveal, `<aside ${hidden}><button>Close</button></aside>`));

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
      const { page, observation } = await navigate(browser, routerPage(renderMain(main) + addToBody(SIDEBAR)));

      expect(observation.renderPending).toBe(true);
      await page.close();
    },
    30_000,
  );

  it("does not wait for loading text in a permanent panel once the route has rendered", async () => {
    const { page, observation, elapsed } = await navigate(browser, routerPage(renderMain("<h1>Order list</h1>"), "<aside>Loading…</aside>"));

    expect(observation.renderPending).toBeUndefined();
    expect(elapsed).toBeLessThan(4_000);
    await page.close();
  }, 30_000);

  it("waits for an opened panel to finish loading", async () => {
    const fill = later(`document.querySelector("aside").innerHTML = "<h2>Order 7</h2>";`);
    const { page, observation } = await navigate(browser, routerPage(addToBody("<aside><p>Loading…</p></aside>") + fill));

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
      const { page, observation } = await navigate(browser, routerPage(addToBody(panel)));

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
