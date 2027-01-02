import { AGENT_ACTION_KINDS, assertNotDestructive, type AgentAction, type AgentActionKind } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { executeActionBatch, type ActionContext } from "../../agent/actionExecutor.js";

const ORIGIN = "http://fixture.test";
const mark = "document.body.setAttribute('data-changed','yes')";

const PAGE = `
<label><input id="checkbox" type="checkbox" onchange="${mark}">Delete account</label>
<div id="switch" role="switch" tabindex="0" aria-checked="false" onkeydown="${mark}">Purge cache</div>
<select aria-label="Bulk action" onchange="${mark}"><option>Choose</option><option>Delete account</option></select>
<select aria-label="Keyboard action" id="keyboard" onchange="${mark}"><option>Choose</option><option>Destroy workspace</option></select>
<a href="/items/5/delete" onclick="${mark};return false">X</a>
<form action="/account/destroy" onsubmit="${mark};return false"><button>Go</button></form>
<form action="/safe" onsubmit="${mark};return false"><button formaction="/orders/7/refund">Next</button></form>
<form action="/safe" onsubmit="${mark};return false"><input aria-label="Amount"><button formaction="/wallet/transfer">Apply</button></form>
<a href="/reports" onclick="${mark};return false">Reports</a>
`;

describe("agent actions cannot bypass the destructive guard", () => {
  let browser: Browser;
  let page: Page;
  let navigations: string[];

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    page = await browser.newPage();
    navigations = [];
    await page.route(`${ORIGIN}/**`, async (route) => {
      navigations.push(new URL(route.request().url()).pathname);
      await route.fulfill({ contentType: "text/html", body: `<!doctype html><html><body>${PAGE}</body></html>` });
    });
    await page.goto(`${ORIGIN}/`);
    navigations = [];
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

  async function expectBlocked(action: AgentAction): Promise<void> {
    const [outcome] = await executeActionBatch(context(), [action]);
    expect(outcome).toMatchObject({ status: "blocked", guard: "DESTRUCTIVE_ACTION" });
    expect(await page.locator("body").getAttribute("data-changed")).toBeNull();
    expect(navigations).toEqual([]);
  }

  it.each([
    ["#checkbox", "Space"],
    ["#switch", "Enter"],
    ["#switch", "Space"],
    ["#keyboard", "ArrowDown"],
  ])("blocks %s activated with %s", async (selector, key) => {
    await page.locator(selector).focus();
    await expectBlocked({ kind: "press", key });
  });

  it("blocks a destructive select option", async () => {
    await expectBlocked({ kind: "select", target: { by: "label", value: "Bulk action" }, option: "Delete account" });
  });

  it("blocks a direct navigation to a destructive url", async () => {
    await expectBlocked({ kind: "navigate", path: "/items/5/delete" });
  });

  it.each([
    ["link", "X"],
    ["button", "Go"],
    ["button", "Next"],
  ])("blocks the %s %j that leads to a destructive url", async (role, value) => {
    await expectBlocked({ kind: "click", target: { by: "role", role, value } });
  });

  it("blocks Enter in a field whose default submitter posts to a destructive url", async () => {
    await page.getByLabel("Amount").focus();
    await expectBlocked({ kind: "press", key: "Enter" });
  });

  it("does not treat a key press on the unfocused page as activating its first link", async () => {
    const [outcome] = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
    expect(outcome?.status).toBe("ok");
  });

  it("still follows a safe link", async () => {
    const [outcome] = await executeActionBatch(context(), [{ kind: "click", target: { by: "role", role: "link", value: "Reports" } }]);
    expect(outcome?.status).toBe("ok");
    expect(await page.locator("body").getAttribute("data-changed")).toBe("yes");
  });
});
