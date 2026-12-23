import { assertNotDestructive, DEFAULT_DESTRUCTIVE_PATTERNS, AGENT_ACTION_KINDS, type AgentActionKind } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { executeActionBatch, type ActionContext } from "../../agent/actionExecutor.js";

const MARK_DELETED = "document.body.setAttribute('data-deleted','yes')";
const MARK_SAVED = "document.body.setAttribute('data-saved','yes')";
const MARK_CLICKED = "document.body.setAttribute('data-clicked','yes')";
const ICON = '<svg id="icon" width="40" height="40"><rect width="40" height="40"></rect></svg>';

function formWithSubmit(submitControl: string, onSubmit: string): string {
  return `<form onsubmit="${onSubmit};return false"><input id="target" type="text" aria-label="Notes">${submitControl}</form>`;
}

function iconButton(attributes: string, onClick: string): string {
  return `<button type="button" ${attributes} onclick="${onClick}">${ICON}</button>`;
}

const PAGES = {
  deleteSubmitInput: `<input id="target" type="submit" value="Delete account" onclick="${MARK_DELETED}">`,
  deleteFormSubmit: formWithSubmit('<button type="submit">Delete account</button>', MARK_DELETED),
  deleteImplicitSubmit: formWithSubmit("<button>Delete account</button>", MARK_DELETED),
  saveFormSubmit: formWithSubmit('<button type="submit">Save</button>', MARK_SAVED),
  unnamedButton: `<button id="target" type="button" onclick="${MARK_DELETED}"></button>`,
  titledDeleteInput: `<input id="target" type="button" value="" title="Delete account" onclick="${MARK_DELETED}">`,
  unnamedSubmitInForm: formWithSubmit('<button type="submit"></button>', MARK_DELETED),
  iconInDeleteButton: iconButton('aria-label="Delete account"', MARK_DELETED),
  iconInSafeButton: iconButton('aria-label="Refresh"', MARK_CLICKED),
  iconWithoutAnyLabel: `<div onclick="${MARK_DELETED}">${ICON}</div>`,
};

describe("executeActionBatch destructive guard on keyboard and coordinate actions", () => {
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
  });

  function context(overrides: Partial<ActionContext> = {}): ActionContext {
    return {
      page,
      baseUrl: "http://fixture.test",
      actionTimeoutMs: 2000,
      visionAvailable: false,
      allowedKinds: new Set<AgentActionKind>(AGENT_ACTION_KINDS),
      onBeforeAction: (action) => assertNotDestructive(action, DEFAULT_DESTRUCTIVE_PATTERNS),
      ...overrides,
    };
  }

  async function load(html: string, focusSelector?: string): Promise<void> {
    await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
    if (focusSelector) {
      await page.focus(focusSelector);
    }
  }

  async function bodyAttribute(name: string): Promise<string | null> {
    return page.locator("body").getAttribute(name);
  }

  async function centerOf(selector: string): Promise<{ x: number; y: number }> {
    const box = await page.locator(selector).boundingBox();
    return { x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) };
  }

  it.each(["Enter", "Space"])("blocks %s on a focused submit input whose value is a destructive label", async (key) => {
    await load(PAGES.deleteSubmitInput, "#target");
    const outcomes = await executeActionBatch(context(), [{ kind: "press", key }]);
    expect(outcomes[0]?.status).toBe("blocked");
    await expect(bodyAttribute("data-deleted")).resolves.toBeNull();
  });

  it.each([PAGES.deleteFormSubmit, PAGES.deleteImplicitSubmit])(
    "blocks Enter in a text field whose form submits a destructive action",
    async (html) => {
      await load(html, "#target");
      const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
      expect(outcomes[0]?.status).toBe("blocked");
      await expect(bodyAttribute("data-deleted")).resolves.toBeNull();
    },
  );

  it("allows Enter in a text field whose form submits a harmless action", async () => {
    await load(PAGES.saveFormSubmit, "#target");
    const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
    expect(outcomes[0]?.status).toBe("ok");
    await expect(bodyAttribute("data-saved")).resolves.toBe("yes");
  });

  it("allows typing a space in a text field", async () => {
    await load(PAGES.saveFormSubmit, "#target");
    const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Space" }]);
    expect(outcomes[0]?.status).toBe("ok");
  });

  it("fails closed on Enter and Space for a focused control with no readable label", async () => {
    await load(PAGES.unnamedButton, "#target");
    const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
    expect(outcomes[0]?.status).toBe("blocked");
    expect(outcomes[0]?.detail).toMatch(/no readable accessible name/);
    await expect(bodyAttribute("data-deleted")).resolves.toBeNull();
  });

  it("fails closed when the form's submit control has no readable label", async () => {
    await load(PAGES.unnamedSubmitInForm, "#target");
    const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
    expect(outcomes[0]?.status).toBe("blocked");
    await expect(bodyAttribute("data-deleted")).resolves.toBeNull();
  });

  it("reads the title of a focused control when it has no other label", async () => {
    await load(PAGES.titledDeleteInput, "#target");
    const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
    expect(outcomes[0]?.status).toBe("blocked");
    await expect(bodyAttribute("data-deleted")).resolves.toBeNull();
  });

  it("blocks a coordinate click on an unlabelled icon inside a destructive button", async () => {
    await load(PAGES.iconInDeleteButton);
    const { x, y } = await centerOf("#icon");
    const outcomes = await executeActionBatch(context({ visionAvailable: true }), [{ kind: "click_at", x, y }]);
    expect(outcomes[0]?.status).toBe("blocked");
    await expect(bodyAttribute("data-deleted")).resolves.toBeNull();
  });

  it("falls back to the enclosing control's label for a coordinate click on an icon", async () => {
    await load(PAGES.iconInSafeButton);
    const { x, y } = await centerOf("#icon");
    const outcomes = await executeActionBatch(context({ visionAvailable: true }), [{ kind: "click_at", x, y }]);
    expect(outcomes[0]?.status).toBe("ok");
    await expect(bodyAttribute("data-clicked")).resolves.toBe("yes");
  });

  it("fails closed on a coordinate click when neither the element nor an enclosing control has a label", async () => {
    await load(PAGES.iconWithoutAnyLabel);
    const { x, y } = await centerOf("#icon");
    const outcomes = await executeActionBatch(context({ visionAvailable: true }), [{ kind: "click_at", x, y }]);
    expect(outcomes[0]?.status).toBe("blocked");
    await expect(bodyAttribute("data-deleted")).resolves.toBeNull();
  });
});
