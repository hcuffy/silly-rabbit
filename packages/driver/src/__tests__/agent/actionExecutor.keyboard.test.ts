import { AGENT_ACTION_KINDS, assertNotDestructive, type AgentActionKind } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { executeActionBatch, type ActionContext } from "../../agent/actionExecutor.js";

const ORIGIN = "http://fixture.test";
const mark = "document.body.setAttribute('data-changed','yes');return false";

const PAGE = `
<select aria-label="Plan"><option>Keep</option><option>Delete account</option></select>
<label><input type="radio" name="fate" checked>Keep account</label>
<label><input type="radio" name="fate">Delete account</label>
<iframe title="Frame" srcdoc="<button>Delete account</button>"></iframe>
<input role="combobox" aria-label="Actions" aria-activedescendant="choice">
<div id="choice" role="option">Delete account</div>
<form action="/safe" onsubmit="${mark}"><input type="checkbox" aria-label="Agree"><button formaction="/items/delete">Apply</button></form>
<form action="/safe" onsubmit="${mark}"><input aria-label="Amount"><input type="image" alt="Next" formaction="/items/delete"></form>
<a id="details" href="#details">Details</a>
<a id="fragment" href="#delete">Section</a>
`;

describe("agent keyboard guard", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    page = await browser.newPage();
    await page.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><body>${PAGE}</body>` }));
    await page.goto(`${ORIGIN}/checkout`);
  });

  function context(): ActionContext {
    return {
      page,
      baseUrl: ORIGIN,
      actionTimeoutMs: 2000,
      visionAvailable: false,
      allowedKinds: new Set<AgentActionKind>(AGENT_ACTION_KINDS),
      onBeforeAction: (action) => assertNotDestructive(action),
    };
  }

  async function press(key: string): Promise<string | undefined> {
    const [outcome] = await executeActionBatch(context(), [{ kind: "press", key }]);
    return outcome?.status;
  }

  it.each(["Tab", "Escape"])("allows %s on a select that offers a destructive option", async (key) => {
    await page.getByLabel("Plan").focus();
    expect(await press(key)).toBe("ok");
  });

  it.each(["Tab", "Escape"])("allows %s on a radio group with a destructive choice", async (key) => {
    await page.getByLabel("Keep account").focus();
    expect(await press(key)).toBe("ok");
  });

  it.each(["ArrowDown", "D"])("blocks %s on a select that offers a destructive option", async (key) => {
    await page.getByLabel("Plan").focus();
    expect(await press(key)).toBe("blocked");
  });

  it("blocks Enter on a button inside an iframe", async () => {
    await page.frameLocator("iframe").getByRole("button").focus();
    expect(await press("Enter")).toBe("blocked");
  });

  it("allows Tab out of an iframe", async () => {
    await page.frameLocator("iframe").getByRole("button").focus();
    expect(await press("Tab")).toBe("ok");
  });

  it("blocks Enter on a destructive active descendant", async () => {
    await page.getByRole("combobox", { name: "Actions" }).focus();
    expect(await press("Enter")).toBe("blocked");
  });

  it.each(["Agree", "Amount"])("blocks Enter in %s when the default submitter posts to a destructive url", async (label) => {
    await page.getByLabel(label).focus();
    expect(await press("Enter")).toBe("blocked");
    expect(await page.locator("body").getAttribute("data-changed")).toBeNull();
  });

  it("allows a same-page fragment link on a destructive path", async () => {
    await page.locator("#details").focus();
    expect(await press("Enter")).toBe("ok");
  });

  it("blocks a fragment that names a destructive action", async () => {
    await page.locator("#fragment").focus();
    expect(await press("Enter")).toBe("blocked");
  });
});
