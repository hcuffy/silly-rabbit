import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachCapture, captureObservation } from "../capture.js";
import { settlePage } from "../settlePage.js";
import { addToBody, BASE_URL, later, navigate, renderMain, routerPage, SIDEBAR } from "./sidePanelPages.js";

describe("settlePage when a side panel closes (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it.each([
    ["removing", `document.querySelector("aside").remove();`],
    ["hiding", `document.querySelector("aside").hidden = true;`],
  ])(
    "treats a route that closes a panel by %s it as rendered",
    async (_label, close) => {
      const back = `addEventListener("popstate", () => { ${close} });`;
      const { page } = await navigate(browser, routerPage(addToBody("<aside><h2>Order 7</h2></aside>") + back));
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
    const { page } = await navigate(browser, routerPage(openOrder, sidebar));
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

  it("treats a panel closed just before going back as rendered", async () => {
    const { page } = await navigate(browser, routerPage(openOrder));
    const handle = attachCapture(page);
    const startedAt = performance.now();
    await page.evaluate(`${removeOrder} history.back();`);
    await settlePage(page);
    const observation = await captureObservation(page, handle);

    expect(page.url()).toBe(`${BASE_URL}/`);
    expect(observation.renderPending).toBeUndefined();
    expect(observation.ariaSnapshot).not.toContain('heading "Order 7"');
    expect(performance.now() - startedAt).toBeLessThan(4_000);
    await page.close();
  }, 30_000);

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
    const { page } = await navigate(browser, routerPage(openOrder));
    await page.evaluate(`history.pushState({}, "", "/orders/notes"); ${addToBody("<aside id='notes'><h2>Notes</h2></aside>")}`);
    await settlePage(page);
    const handle = attachCapture(page);
    await page.evaluate(`history.pushState({}, "", "/"); ${removeOrder} document.querySelector("#notes").remove();`);
    await settlePage(page);

    const observation = await captureObservation(page, handle);

    expect(observation.renderPending).toBeUndefined();
    await page.close();
  }, 30_000);
});
