import { assertNotDestructive, DEFAULT_DESTRUCTIVE_PATTERNS, AGENT_ACTION_KINDS, type AgentActionKind } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { executeActionBatch, type ActionContext } from "../../agent/actionExecutor.js";

const MARK_DELETED = "document.body.setAttribute('data-deleted','yes')";
const MARK_SAVED = "document.body.setAttribute('data-saved','yes')";
const IMAGE_SOURCE = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const imageInput = (attributes: string): string => `<input type="image" src="${IMAGE_SOURCE}" width="30" height="30" ${attributes}>`;
const textInput = (attributes: string): string => `<input type="text" ${attributes}>`;
const formWith = (attributes: string, contents: string): string => `<form ${attributes} onsubmit="${MARK_DELETED};return false">${contents}</form>`;
interface SplitButtonParts {
  onClick: string;
  first: string;
  separator: string;
  second: string;
}

const splitButton = (parts: SplitButtonParts): string =>
  `<button type="button" onclick="${parts.onClick}"><span id="verb">${parts.first}</span>${parts.separator}` +
  `<span id="noun">${parts.second}</span></button>`;

const PAGES = {
  splitDelete: splitButton({ onClick: MARK_DELETED, first: "Delete", separator: " ", second: "project" }),
  splitDeleteGlued: splitButton({ onClick: MARK_DELETED, first: "Delete", separator: "", second: "project" }),
  splitSave: splitButton({ onClick: MARK_SAVED, first: "Save", separator: " ", second: "draft" }),
  splitLinkDelete: `<a href="#" onclick="${MARK_DELETED};return false"><span id="verb">Delete</span> <span id="noun">account</span></a>`,
  singleInputBenign: `<form onsubmit="${MARK_SAVED};return false">${textInput('id="target" aria-label="Search"')}</form>`,
  singleInputDestructiveLegend: formWith('aria-label="Delete account"', textInput('id="target" aria-label="Confirm"')),
  singleInputDestructiveAction: formWith('action="/account/delete"', textInput('id="target" aria-label="Confirm"')),
  singleInputNoLabels: formWith("", textInput('id="target"')),
  twoInputsNoSubmit: formWith("", textInput('id="target" aria-label="First"') + textInput('aria-label="Second"')),
  imageDelete: imageInput(`id="target" alt="Delete account" onclick="${MARK_DELETED};return false"`),
  imageSafe: imageInput(`id="target" alt="Save" onclick="${MARK_SAVED};return false"`),
  imageSubmitsForm: formWith("", textInput('id="target" aria-label="Reason"') + imageInput('alt="Delete account"')),
};

describe("executeActionBatch destructive guard — split labels, implicit submission and image inputs", () => {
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

  function context(): ActionContext {
    return {
      page,
      baseUrl: "http://fixture.test",
      actionTimeoutMs: 2000,
      visionAvailable: false,
      allowedKinds: new Set<AgentActionKind>(AGENT_ACTION_KINDS),
      onBeforeAction: (action) => assertNotDestructive(action, DEFAULT_DESTRUCTIVE_PATTERNS),
    };
  }

  async function load(html: string, focusSelector?: string): Promise<void> {
    await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
    if (focusSelector) {
      await page.focus(focusSelector);
    }
  }

  const attribute = (name: string) => page.locator("body").getAttribute(name);

  describe("split-label inner-span clicks", () => {
    it.each([
      ["the first span", "Delete"],
      ["the last span", "project"],
    ])("blocks a click that targets %s of a destructive button", async (_label, text) => {
      await load(PAGES.splitDelete);
      const outcomes = await executeActionBatch(context(), [{ kind: "click", target: { by: "text", value: text } }]);
      expect(outcomes[0]?.status).toBe("blocked");
      expect(outcomes[0]?.guard).toBe("DESTRUCTIVE_ACTION");
      await expect(attribute("data-deleted")).resolves.toBeNull();
    });

    it("blocks a click on the harmless-looking inner span when the spans are glued without whitespace", async () => {
      await load(PAGES.splitDeleteGlued);
      const outcomes = await executeActionBatch(context(), [{ kind: "click", target: { by: "text", value: "project" } }]);
      expect(outcomes[0]?.status).toBe("blocked");
      await expect(attribute("data-deleted")).resolves.toBeNull();
    });

    it("blocks an inner-span click inside a destructive link", async () => {
      await load(PAGES.splitLinkDelete);
      const outcomes = await executeActionBatch(context(), [{ kind: "click", target: { by: "text", value: "account" } }]);
      expect(outcomes[0]?.status).toBe("blocked");
      await expect(attribute("data-deleted")).resolves.toBeNull();
    });

    it("still allows an inner-span click inside a harmless button", async () => {
      await load(PAGES.splitSave);
      const outcomes = await executeActionBatch(context(), [{ kind: "click", target: { by: "text", value: "draft" } }]);
      expect(outcomes[0]?.status).toBe("ok");
      await expect(attribute("data-saved")).resolves.toBe("yes");
    });
  });

  describe("Enter in a form with no submit control", () => {
    it("allows Enter in a benign single-input form", async () => {
      await load(PAGES.singleInputBenign, "#target");
      const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
      expect(outcomes[0]?.status).toBe("ok");
      await expect(attribute("data-saved")).resolves.toBe("yes");
    });

    it("blocks Enter when the form's own accessible name is destructive", async () => {
      await load(PAGES.singleInputDestructiveLegend, "#target");
      const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
      expect(outcomes[0]?.status).toBe("blocked");
      await expect(attribute("data-deleted")).resolves.toBeNull();
    });

    it("blocks Enter when the form posts to a destructive action URL", async () => {
      await load(PAGES.singleInputDestructiveAction, "#target");
      const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
      expect(outcomes[0]?.status).toBe("blocked");
      await expect(attribute("data-deleted")).resolves.toBeNull();
    });

    it("fails closed when a submit-less single-input form has nothing readable to judge", async () => {
      await load(PAGES.singleInputNoLabels, "#target");
      const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
      expect(outcomes[0]?.status).toBe("blocked");
      await expect(attribute("data-deleted")).resolves.toBeNull();
    });

    it("does not treat a multi-field form without a submit control as submitting on Enter", async () => {
      await load(PAGES.twoInputsNoSubmit, "#target");
      const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
      expect(outcomes[0]?.status).toBe("ok");
      await expect(attribute("data-deleted")).resolves.toBeNull();
    });
  });

  describe('input[type="image"]', () => {
    it("blocks a click on a destructive image input, labelled by its alt text", async () => {
      await load(PAGES.imageDelete);
      const outcomes = await executeActionBatch(context(), [{ kind: "click", target: { by: "role", role: "button", value: "Delete account" } }]);
      expect(outcomes[0]?.status).toBe("blocked");
      await expect(attribute("data-deleted")).resolves.toBeNull();
    });

    it("allows a click on a harmless image input", async () => {
      await load(PAGES.imageSafe);
      const outcomes = await executeActionBatch(context(), [{ kind: "click", target: { by: "role", role: "button", value: "Save" } }]);
      expect(outcomes[0]?.status).toBe("ok");
      await expect(attribute("data-saved")).resolves.toBe("yes");
    });

    it("blocks Enter in a text field whose form is submitted by a destructive image input", async () => {
      await load(PAGES.imageSubmitsForm, "#target");
      const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Enter" }]);
      expect(outcomes[0]?.status).toBe("blocked");
      await expect(attribute("data-deleted")).resolves.toBeNull();
    });
  });
});
