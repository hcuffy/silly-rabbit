import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAgentSession, type DriverAgentSession } from "../../agent/agentSession.js";
import { attachCapture } from "../../capture.js";

describe("end state text (real chromium)", () => {
  let browser: Browser;
  let page: Page;
  let session: DriverAgentSession;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
    session = createAgentSession({ page, capture: attachCapture(page), baseUrl: "http://t" });
  });

  afterAll(async () => {
    await browser.close();
  });

  async function verifies(html: string, textVisible: string): Promise<boolean> {
    await page.setContent(html);
    return (await session.verifyEndState({ textVisible })).verified;
  }

  it.each([
    ["<p>Order <strong>could not</strong> be placed</p>", "Order"],
    ['<p>Order <a href="/x">42</a> failed</p>', "Order"],
    ["<p><strong>Order</strong> could not be placed</p>", "Order"],
    ["<p><strong>Order</strong> <em>failed</em></p>", "Order"],
    ["<h1>Order <em>not</em> placed</h1>", "Order"],
  ])("does not treat a fragment of %s as a whole text", async (html, textVisible) => {
    expect(await verifies(html, textVisible)).toBe(false);
  });

  it.each([
    ['<label>Name <input value="Apollo"></label>', "Apollo"],
    ['<table><tr><td><input value="Apollo"></td></tr></table>', "Apollo"],
    ['<h2><input value="Apollo"> draft</h2>', "Apollo draft"],
    ["<label>Status <select><option>New</option><option>Shipped</option></select></label>", "Shipped"],
    ["<select multiple><option>Shipped</option></select>", "Shipped"],
    ['<input placeholder="Order confirmed">', "Order confirmed"],
    ['<div contenteditable="true">Apollo</div><button>Save</button>', "Apollo"],
    ["<div><textarea>Apollo</textarea></div>", "Apollo"],
  ])("does not count what the agent can type or has not chosen in %s", async (html, textVisible) => {
    expect(await verifies(html, textVisible)).toBe(false);
  });

  it("does not verify a field that was filled but never submitted", async () => {
    await page.setContent('<label>Project name <input></label><button type="button">Create</button>');
    await page.getByLabel("Project name").fill("Apollo");
    expect((await session.verifyEndState({ textVisible: "Apollo" })).verified).toBe(false);
  });

  it.each([
    ["<p>Order <strong>could not</strong> be placed</p>", "Order could not be placed"],
    ['<p>Order <a href="/x">42</a> failed</p>', "Order 42 failed"],
    ['<p>Order <a href="/x">42</a> failed</p>', "42"],
    ["<div>Order confirmed</div><button>Close</button>", "Order confirmed"],
    ['<div style="display:flex"><span>Saved</span><button>Undo</button></div>', "Saved"],
    ["<table><tr><td>Apollo</td></tr></table>", "Apollo"],
  ])("verifies a whole visible text in %s", async (html, textVisible) => {
    expect(await verifies(html, textVisible)).toBe(true);
  });
});
