import { assertNotDestructive, DEFAULT_DESTRUCTIVE_PATTERNS, type AgentAction, type AgentActionKind, AGENT_ACTION_KINDS } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { executeActionBatch, type ActionContext } from "../../agent/actionExecutor.js";
import { FIXTURE_BASE_URL, installAgentFixture } from "./agentFixtureSite.js";

describe("executeActionBatch (real chromium, semantic locators only)", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    const context = await browser.newContext();
    await installAgentFixture(context);
    page = await context.newPage();
    await page.goto(FIXTURE_BASE_URL);
  });

  function context(overrides: Partial<ActionContext> = {}): ActionContext {
    return {
      page,
      baseUrl: FIXTURE_BASE_URL,
      actionTimeoutMs: 2000,
      visionAvailable: false,
      allowedKinds: new Set<AgentActionKind>(AGENT_ACTION_KINDS),
      onBeforeAction: (action) => assertNotDestructive(action, DEFAULT_DESTRUCTIVE_PATTERNS),
      ...overrides,
    };
  }

  const SIGN_IN_BATCH: AgentAction[] = [
    { kind: "fill", target: { by: "label", value: "Email" }, text: "person@example.test" },
    { kind: "fill", target: { by: "placeholder", value: "Your password" }, text: "hunter2-secret" },
    { kind: "click", target: { by: "role", role: "button", value: "Sign in" } },
  ];

  it("fills by label, fills by placeholder and clicks by role in one batch", async () => {
    const outcomes = await executeActionBatch(context(), SIGN_IN_BATCH);

    expect(outcomes.map((outcome) => outcome.status)).toEqual(["ok", "ok", "ok"]);
    expect(page.url()).toContain("/dashboard");
    expect(page.url()).toContain("email=person%40example.test");
    await expect(page.getByRole("heading", { name: "Welcome back" }).isVisible()).resolves.toBe(true);
  });

  it("stops the batch early on navigation and skips the remaining actions", async () => {
    const outcomes = await executeActionBatch(context(), [
      ...SIGN_IN_BATCH,
      { kind: "click", target: { by: "role", role: "button", value: "Run widget" } },
    ]);

    expect(outcomes.map((outcome) => outcome.status)).toEqual(["ok", "ok", "ok", "skipped"]);
    expect(outcomes[2]?.detail).toMatch(/navigation occurred/);
  });

  it("stops the batch on the first failing action", async () => {
    const outcomes = await executeActionBatch(context(), [
      { kind: "fill", target: { by: "label", value: "Nonexistent field" }, text: "x" },
      { kind: "click", target: { by: "role", role: "button", value: "Sign in" } },
    ]);

    expect(outcomes[0]?.status).toBe("failed");
    expect(outcomes[0]?.detail).toMatch(/no visible element matched label "Nonexistent field"/);
    expect(outcomes[1]?.status).toBe("skipped");
    expect(page.url()).toBe(`${FIXTURE_BASE_URL}/`);
  });

  it("requires nth to disambiguate repeated elements, then honours it", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/list`);
    const ambiguous = await executeActionBatch(context(), [{ kind: "click", target: { by: "role", role: "button", value: "Open" } }]);
    expect(ambiguous[0]?.status).toBe("failed");
    expect(ambiguous[0]?.detail).toMatch(/2 elements matched/);

    const chosen = await executeActionBatch(context(), [{ kind: "click", target: { by: "role", role: "button", value: "Open", nth: 1 } }]);
    expect(chosen[0]?.status).toBe("ok");
  });

  it("blocks a destructive click through the safety guard and leaves the page untouched", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    const outcomes = await executeActionBatch(context(), [{ kind: "click", target: { by: "role", role: "button", value: "Delete account" } }]);

    expect(outcomes[0]?.status).toBe("blocked");
    expect(outcomes[0]?.detail).toMatch(/blocked by safety policy/);
    await expect(page.locator("body").getAttribute("data-deleted")).resolves.toBeNull();
  });

  it("blocks a destructive element even when the agent mislabels its target", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    const outcomes = await executeActionBatch(context(), [{ kind: "click", target: { by: "text", value: "Delete account" } }]);
    expect(outcomes[0]?.status).toBe("blocked");
  });

  it("rejects actions outside the scenario's allowed kinds without executing them", async () => {
    const outcomes = await executeActionBatch(context({ allowedKinds: new Set<AgentActionKind>(["click"]) }), [
      { kind: "fill", target: { by: "label", value: "Email" }, text: "x" },
    ]);
    expect(outcomes[0]?.status).toBe("blocked");
    expect(outcomes[0]?.detail).toMatch(/not permitted for this scenario/);
    await expect(page.getByLabel("Email").inputValue()).resolves.toBe("");
  });

  it("selects an option by its visible label", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    const outcomes = await executeActionBatch(context(), [{ kind: "select", target: { by: "label", value: "Plan" }, option: "Pro" }]);
    expect(outcomes[0]?.status).toBe("ok");
    await expect(page.getByLabel("Plan").inputValue()).resolves.toBe("Pro");
  });

  it("navigates within the target origin only", async () => {
    const inside = await executeActionBatch(context(), [{ kind: "navigate", path: "/list" }]);
    expect(inside[0]?.status).toBe("ok");
    expect(page.url()).toBe(`${FIXTURE_BASE_URL}/list`);

    const guarded = await executeActionBatch(
      context({
        onBeforeNavigate: () => {
          throw new Error("navigation guard rejected");
        },
      }),
      [{ kind: "navigate", path: "/dashboard" }],
    );
    expect(guarded[0]?.status).toBe("failed");
    expect(page.url()).toBe(`${FIXTURE_BASE_URL}/list`);
  });

  it("refuses modifier key combinations", async () => {
    const outcomes = await executeActionBatch(context(), [{ kind: "press", key: "Control+w" }]);
    expect(outcomes[0]?.status).toBe("failed");
    expect(outcomes[0]?.detail).toMatch(/not permitted/);
  });

  it("only allows coordinate clicks when a screenshot was part of the observation", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    const box = await page.getByRole("button", { name: "Run widget" }).boundingBox();
    const x = Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2);
    const y = Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2);

    const withoutVision = await executeActionBatch(context({ visionAvailable: false }), [{ kind: "click_at", x, y }]);
    expect(withoutVision[0]?.status).toBe("failed");
    expect(withoutVision[0]?.detail).toMatch(/screenshot/);

    const withVision = await executeActionBatch(context({ visionAvailable: true }), [{ kind: "click_at", x, y }]);
    expect(withVision[0]?.status).toBe("ok");
  });

  it("still applies the destructive guard to coordinate clicks", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    const box = await page.getByRole("button", { name: "Delete account" }).boundingBox();
    const x = Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2);
    const y = Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2);

    const outcomes = await executeActionBatch(context({ visionAvailable: true }), [{ kind: "click_at", x, y }]);
    expect(outcomes[0]?.status).toBe("blocked");
    await expect(page.locator("body").getAttribute("data-deleted")).resolves.toBeNull();
  });
});
