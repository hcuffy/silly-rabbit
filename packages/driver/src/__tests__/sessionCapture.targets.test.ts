import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { attachSessionCapture, type SessionCaptureHandle } from "../sessionCapture.js";

const FIXTURE_URL = "https://fixture.local/";

describe("attachSessionCapture — target resolution, keys and popups, real chromium", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function record(html: string, popupHtml = ""): Promise<{ page: Page; capture: SessionCaptureHandle }> {
    const page = await browser.newPage();
    await page
      .context()
      .route(`${FIXTURE_URL}**`, (route) =>
        route.fulfill({ contentType: "text/html", body: route.request().url().includes("/popup") ? popupHtml : html }),
      );
    const capture = await attachSessionCapture(page, new Date(), new URL(FIXTURE_URL).origin);
    await page.goto(FIXTURE_URL);
    return { page, capture };
  }

  async function expectSteps(capture: SessionCaptureHandle, expected: object[]): Promise<void> {
    await vi.waitFor(() => expect(capture.getSteps()).toHaveLength(expected.length));
    expect(capture.getSteps()).toMatchObject(expected);
  }

  const roleStep = (action: string, role: string, accessibleName: string) => ({ action, selectorStrategy: "role", role, accessibleName });

  it.each([
    {
      label: "an icon",
      html: `<button><span class="icon" aria-hidden="true">★</span><span>Save draft</span></button>`,
      role: "button" as const,
      accessibleName: "Save draft",
    },
    {
      label: "an svg",
      html: `<button title="Refresh"><svg class="icon" width="20" height="20"><rect width="20" height="20"/></svg></button>`,
      role: "button" as const,
      accessibleName: "Refresh",
    },
    {
      label: "an image",
      html: `<a href="#home"><img class="icon" alt="Home" width="20" height="20"></a>`,
      role: "link" as const,
      accessibleName: "Home",
    },
    {
      label: "a menu item child",
      html: `<div role="menuitem"><b class="icon">Rename</b></div>`,
      role: "menuitem" as const,
      accessibleName: "Rename",
    },
  ])("resolves a click on $label to the nearest interactive ancestor", async ({ html, role, accessibleName }) => {
    const { page, capture } = await record(html);

    await page.locator(".icon").click();

    await vi.waitFor(() => expect(capture.getSteps()[0]).toMatchObject(roleStep("click", role, accessibleName)));
    await expect(page.getByRole(role, { name: accessibleName }).count()).resolves.toBe(1);
  });

  it.each([
    [`<input type="submit" value="Log in">`, "Log in"],
    [`<input type="submit">`, "Submit"],
    [`<button type="submit"><span>Create account</span></button>`, "Create account"],
  ])("records %s with a role locator", async (html, accessibleName) => {
    const { page, capture } = await record(`<form onsubmit="return false">${html}</form>`);

    await page.getByRole("button", { name: accessibleName }).click();

    await expectSteps(capture, [roleStep("click", "button", accessibleName)]);
  });

  it("records Enter on a field once, without the implicit submit button click", async () => {
    const { page, capture } = await record(`<form onsubmit="return false"><input type="search" aria-label="Query"><button>Search</button></form>`);

    await page.getByRole("searchbox").fill("boots");
    await page.getByRole("searchbox").press("Enter");
    await page.getByRole("button").click();

    await expectSteps(capture, [
      roleStep("fill", "searchbox", "Query"),
      { ...roleStep("press", "searchbox", "Query"), value: "Enter" },
      roleStep("click", "button", "Search"),
    ]);
  });

  it("records Enter on a button as the click it triggers", async () => {
    const { page, capture } = await record(`<button type="button">Apply</button>`);

    await page.getByRole("button").press("Enter");

    await expectSteps(capture, [roleStep("click", "button", "Apply")]);
  });

  it("captures actions inside a popup window with its page index", async () => {
    const { page, capture } = await record(`<button onclick="window.open('/popup')">Open help</button>`, `<input aria-label="Topic">`);

    const popupOpened = page.waitForEvent("popup");
    await page.getByRole("button").click();
    const popup = await popupOpened;
    await popup.getByRole("textbox").fill("billing");
    await popup.getByRole("textbox").press("Enter");

    await expectSteps(capture, [
      roleStep("click", "button", "Open help"),
      { ...roleStep("fill", "textbox", "Topic"), pageIndex: 1 },
      { ...roleStep("press", "textbox", "Topic"), pageIndex: 1 },
    ]);
  });

  it("keeps capturing once per action after the popup navigates again", async () => {
    const { page, capture } = await record(
      `<button onclick="window.open('/popup')">Open help</button>`,
      `<a href="/popup?page=2">More</a><input aria-label="Topic">`,
    );
    const popupOpened = page.waitForEvent("popup");
    await page.getByRole("button").click();
    const popup = await popupOpened;

    await popup.getByRole("link").click();
    await popup.waitForURL("**/popup?page=2");
    await popup.getByRole("textbox").fill("billing");
    await popup.getByRole("link").click();

    await vi.waitFor(() =>
      expect(capture.getSteps().map((step) => step.action)).toEqual(["click", "click", "navigate", "fill", "click", "navigate"]),
    );
  });

  it("does not record Enter on an element that has no accessible name", async () => {
    const { page, capture } = await record(`<div contenteditable="true" id="notes"></div><button>Done</button>`);

    await page.locator("#notes").press("Enter");
    await page.getByRole("button").click();

    await expectSteps(capture, [roleStep("click", "button", "Done")]);
  });

  it("records Escape with nothing focused", async () => {
    const { page, capture } = await record(`<p>Dialog</p>`);

    await page.keyboard.press("Escape");

    await expectSteps(capture, [{ action: "press", selectorStrategy: "css", value: "Escape" }]);
  });
});
