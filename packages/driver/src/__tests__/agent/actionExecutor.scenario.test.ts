import {
  assertNotDestructive,
  DEFAULT_DESTRUCTIVE_PATTERNS,
  AGENT_ACTION_KINDS,
  type AgentActionKind,
  type AllowedActions,
} from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { executeActionBatch, type ActionContext } from "../../agent/actionExecutor.js";

const mark = (name: string) => `document.body.setAttribute('${name}','yes')`;

const PAGE = `
<button id="save" type="button" onclick="${mark("data-saved")}">Save changes</button>
<button id="publish" type="button" onclick="${mark("data-published")}">Publish</button>
<button id="remove" type="button" onclick="${mark("data-removed")}">Remove user</button>
<a id="docs" href="#docs" onclick="${mark("data-docs")}">Docs</a>
<input id="note" type="text" aria-label="Note">
<input id="name" type="text" aria-label="Project name">
<select id="plan" aria-label="Plan"><option>Free</option><option>Pro</option></select>
<form onsubmit="${mark("data-submitted")};return false">
  <input id="query" type="text" aria-label="Query"><button type="submit">Save query</button>
</form>
<form onsubmit="${mark("data-published-submit")};return false">
  <input id="other" type="text" aria-label="Other"><button type="submit">Export other</button>
</form>
<button id="unnamed" type="button" onclick="${mark("data-unnamed")}"></button>
`;

describe("executeActionBatch scenario allowlist", () => {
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
    await page.setContent(`<!doctype html><html><body>${PAGE}</body></html>`);
  });

  function context(allowedActions?: AllowedActions, overrides: Partial<ActionContext> = {}): ActionContext {
    return {
      page,
      baseUrl: "http://fixture.test",
      actionTimeoutMs: 2000,
      visionAvailable: false,
      allowedKinds: new Set<AgentActionKind>(AGENT_ACTION_KINDS),
      allowedActions,
      onBeforeAction: (action) => assertNotDestructive(action, DEFAULT_DESTRUCTIVE_PATTERNS),
      ...overrides,
    };
  }

  const attribute = (name: string) => page.locator("body").getAttribute(name);
  const clickButton = (value: string) => ({ kind: "click" as const, target: { by: "role" as const, role: "button", value } });

  describe("kinds", () => {
    it("blocks a kind outside the allowlist, tags it as a scenario block and skips the rest of the batch", async () => {
      const outcomes = await executeActionBatch(context({ kinds: ["click"] }), [
        { kind: "fill", target: { by: "label", value: "Note" }, text: "hello" },
        clickButton("Save changes"),
      ]);

      expect(outcomes.map((outcome) => outcome.status)).toEqual(["blocked", "skipped"]);
      expect(outcomes[0]).toMatchObject({ guard: "SCENARIO_ALLOWLIST" });
      expect(outcomes[0]?.detail).toMatch(/not permitted for this scenario/);
      await expect(page.locator("#note").inputValue()).resolves.toBe("");
    });

    it("runs a kind inside the allowlist", async () => {
      const outcomes = await executeActionBatch(context({ kinds: ["click"] }), [clickButton("Save changes")]);
      expect(outcomes[0]?.status).toBe("ok");
      await expect(attribute("data-saved")).resolves.toBe("yes");
    });

    it("still honours the structural allowedKinds set when the allowlist would otherwise permit the kind", async () => {
      const outcomes = await executeActionBatch(context({ kinds: ["click", "click_at"] }, { allowedKinds: new Set<AgentActionKind>(["click"]) }), [
        { kind: "click_at", x: 5, y: 5 },
      ]);
      expect(outcomes[0]?.status).toBe("blocked");
    });
  });

  describe("targets", () => {
    const savedOnly: AllowedActions = { targets: [{ role: "button", name: "Save*" }] };

    it("allows a click on a target that matches the role and the wildcard name", async () => {
      const outcomes = await executeActionBatch(context(savedOnly), [clickButton("Save changes")]);
      expect(outcomes[0]?.status).toBe("ok");
      await expect(attribute("data-saved")).resolves.toBe("yes");
    });

    it("blocks a click on a target outside the allowlist without clicking it", async () => {
      const outcomes = await executeActionBatch(context(savedOnly), [clickButton("Publish")]);
      expect(outcomes[0]).toMatchObject({ status: "blocked", guard: "SCENARIO_ALLOWLIST" });
      await expect(attribute("data-published")).resolves.toBeNull();
    });

    it("matches names case-insensitively and the role strictly", async () => {
      const allowed = { targets: [{ role: "link", name: "docs" }] };
      const link = await executeActionBatch(context(allowed), [{ kind: "click", target: { by: "role", role: "link", value: "Docs" } }]);
      expect(link[0]?.status).toBe("ok");
      const button = await executeActionBatch(context({ targets: [{ role: "link", name: "Save changes" }] }), [clickButton("Save changes")]);
      expect(button[0]?.status).toBe("blocked");
    });

    it("judges the element that was actually resolved, not the label the model claimed", async () => {
      const outcomes = await executeActionBatch(context(savedOnly), [{ kind: "click", target: { by: "text", value: "Publish" } }]);
      expect(outcomes[0]).toMatchObject({ status: "blocked", guard: "SCENARIO_ALLOWLIST" });
      await expect(attribute("data-published")).resolves.toBeNull();
    });

    it("applies to fill and select as well", async () => {
      const fill = await executeActionBatch(context(savedOnly), [{ kind: "fill", target: { by: "label", value: "Note" }, text: "x" }]);
      expect(fill[0]).toMatchObject({ status: "blocked", guard: "SCENARIO_ALLOWLIST" });
      await expect(page.locator("#note").inputValue()).resolves.toBe("");

      const allowedFill = await executeActionBatch(context({ targets: [{ role: "textbox", name: "Note" }] }), [
        { kind: "fill", target: { by: "label", value: "Note" }, text: "x" },
      ]);
      expect(allowedFill[0]?.status).toBe("ok");
      await expect(page.locator("#note").inputValue()).resolves.toBe("x");

      const select = await executeActionBatch(context(savedOnly), [{ kind: "select", target: { by: "label", value: "Plan" }, option: "Pro" }]);
      expect(select[0]).toMatchObject({ status: "blocked", guard: "SCENARIO_ALLOWLIST" });
      await expect(page.locator("#plan").inputValue()).resolves.toBe("Free");
    });

    it("attributes key presses to the focused element", async () => {
      await page.focus("#note");
      const typed = await executeActionBatch(context(savedOnly), [{ kind: "press", key: "a" }]);
      expect(typed[0]).toMatchObject({ status: "blocked", guard: "SCENARIO_ALLOWLIST" });
      await expect(page.locator("#note").inputValue()).resolves.toBe("");

      await page.focus("#note");
      const permitted = await executeActionBatch(context({ targets: [{ role: "textbox", name: "Note" }] }), [{ kind: "press", key: "a" }]);
      expect(permitted[0]?.status).toBe("ok");
      await expect(page.locator("#note").inputValue()).resolves.toBe("a");
    });

    it("also checks the submit control that Enter would activate", async () => {
      const allowedFieldOnly = { targets: [{ role: "textbox", name: "Query" }] };
      await page.focus("#query");
      const blocked = await executeActionBatch(context(allowedFieldOnly), [{ kind: "press", key: "Enter" }]);
      expect(blocked[0]).toMatchObject({ status: "blocked", guard: "SCENARIO_ALLOWLIST" });
      await expect(attribute("data-submitted")).resolves.toBeNull();

      await page.focus("#query");
      const allowedBoth = {
        targets: [
          { role: "textbox", name: "Query" },
          { role: "button", name: "Save query" },
        ],
      };
      const permitted = await executeActionBatch(context(allowedBoth), [{ kind: "press", key: "Enter" }]);
      expect(permitted[0]?.status).toBe("ok");
      await expect(attribute("data-submitted")).resolves.toBe("yes");
    });

    it("fails closed on a coordinate click whose element has no readable name", async () => {
      const box = await page.locator("#unnamed").boundingBox();
      const point = { x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) };
      const outcomes = await executeActionBatch(context(savedOnly, { visionAvailable: true }), [{ kind: "click_at", ...point }]);
      expect(outcomes[0]?.status).toBe("blocked");
      await expect(attribute("data-unnamed")).resolves.toBeNull();
    });

    it("applies to coordinate clicks using the element under the point", async () => {
      const box = await page.locator("#publish").boundingBox();
      const point = { x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) };
      const blocked = await executeActionBatch(context(savedOnly, { visionAvailable: true }), [{ kind: "click_at", ...point }]);
      expect(blocked[0]).toMatchObject({ status: "blocked", guard: "SCENARIO_ALLOWLIST" });
      await expect(attribute("data-published")).resolves.toBeNull();

      const permitted = await executeActionBatch(context({ targets: [{ name: "Publish" }] }, { visionAvailable: true }), [
        { kind: "click_at", ...point },
      ]);
      expect(permitted[0]?.status).toBe("ok");
      await expect(attribute("data-published")).resolves.toBe("yes");
    });
  });

  describe("interaction with the global destructive guard", () => {
    it("never lets an allowlist weaken the destructive guard", async () => {
      const outcomes = await executeActionBatch(context({ targets: [{ role: "button", name: "Remove*" }] }), [clickButton("Remove user")]);
      expect(outcomes[0]).toMatchObject({ status: "blocked", guard: "DESTRUCTIVE_ACTION" });
      await expect(attribute("data-removed")).resolves.toBeNull();
    });

    it("reports the destructive guard, not the scenario guard, when both would block", async () => {
      const outcomes = await executeActionBatch(context({ targets: [{ role: "button", name: "Save*" }] }), [clickButton("Remove user")]);
      expect(outcomes[0]?.guard).toBe("DESTRUCTIVE_ACTION");
    });

    it("leaves behaviour untouched when no allowlist is set", async () => {
      const outcomes = await executeActionBatch(context(undefined), [clickButton("Publish")]);
      expect(outcomes[0]?.status).toBe("ok");
      expect(outcomes[0]?.guard).toBeUndefined();
    });
  });
});
