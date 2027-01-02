import type { CapturedObservation } from "@silly-rabbit/engine";
import type { AllowedActions } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAgentSession, type DriverAgentSession } from "../../agent/agentSession.js";
import { attachCapture } from "../../capture.js";
import { FIXTURE_BASE_URL, installAgentFixture } from "./agentFixtureSite.js";

describe("agent session (real chromium): script-verified end states", () => {
  let browser: Browser;
  let page: Page;
  let session: DriverAgentSession;
  let recorded: Array<{ observation: CapturedObservation; index: number }>;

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
    recorded = [];
    session = createAgentSession({
      page,
      capture: attachCapture(page),
      baseUrl: FIXTURE_BASE_URL,
      actionTimeoutMs: 2000,
      onObservation: (observation, index) => {
        recorded.push({ observation, index });
      },
    });
    await page.goto(FIXTURE_BASE_URL);
  });

  it("reports a url and content transition after a successful batch, then verifies the declared end state from the real page", async () => {
    const result = await session.executeBatch([
      { kind: "fill", target: { by: "label", value: "Email" }, text: "person@example.test" },
      { kind: "click", target: { by: "role", role: "button", value: "Sign in" } },
    ]);

    expect(result.outcomes.map((outcome) => outcome.status)).toEqual(["ok", "ok"]);
    expect(result.transition.urlChanged).toBe(true);
    expect(result.transition.ariaChanged).toBe(true);
    expect(result.transition.urlAfter).toContain("/dashboard");
    expect(result.transition.newConsoleErrors).toEqual([]);
    expect(result.transition.newHttpErrors).toEqual([]);

    const verification = await session.verifyEndState({ urlContains: "/dashboard", textVisible: "Welcome back" });
    expect(verification).toEqual({ verified: true, notes: [] });
  });

  it("does not trust a goal claim the page contradicts", async () => {
    const verification = await session.verifyEndState({ urlContains: "/dashboard", textVisible: "Welcome back" });
    expect(verification.verified).toBe(false);
    expect(verification.notes.join(" ")).toContain('expected the url to contain "/dashboard"');
    expect(verification.notes.join(" ")).toContain('"Welcome back" to be visible');
  });

  it("does not verify a word that only appears inside a longer message", async () => {
    await page.setContent("<h1>Checkout</h1><p>Order could not be placed</p>");
    const verification = await session.verifyEndState({ textVisible: "Order" });
    expect(verification.verified).toBe(false);
  });

  it("cannot verify a claim that declares no checkable end state", async () => {
    const verification = await session.verifyEndState(undefined);
    expect(verification.verified).toBe(false);
    expect(verification.notes[0]).toMatch(/no checkable end state/);
  });

  it("captures HTTP responses with status >= 400 triggered by a batch", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    const result = await session.executeBatch([{ kind: "click", target: { by: "role", role: "button", value: "Load data" } }]);

    expect(result.transition.newHttpErrors).toHaveLength(1);
    expect(result.transition.newHttpErrors[0]).toMatchObject({ status: 500 });
    expect(result.transition.ariaChanged).toBe(false);
  });

  it("captures console errors raised by a batch and refuses to verify while they stand", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    const result = await session.executeBatch([{ kind: "click", target: { by: "role", role: "button", value: "Run widget" } }]);

    expect(result.transition.newConsoleErrors).toContain("widget exploded");
    const verification = await session.verifyEndState({ textVisible: "Welcome back" });
    expect(verification.verified).toBe(false);
    expect(verification.notes.join(" ")).toMatch(/console\/page error/);
  });

  it("records one engine observation per call and notifies the observer with a running index", async () => {
    await session.recordObservation();
    await session.executeBatch([{ kind: "navigate", path: "/list" }]);
    const second = await session.recordObservation();

    expect(recorded.map((entry) => entry.index)).toEqual([0, 1]);
    expect(second.url).toBe(`${FIXTURE_BASE_URL}/list`);
    expect(session.observations()).toHaveLength(2);
    expect(second.ariaSnapshot).toContain("Items");
  });

  it("observes with a screenshot only on request and lets that observation enable coordinate clicks", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    const plain = await session.observe({ includeScreenshot: false });
    expect(plain.screenshotBase64).toBeUndefined();

    const withVision = await session.observe({ includeScreenshot: true });
    expect(withVision.screenshotBase64).toBeDefined();
    const box = await page.getByRole("button", { name: "Run widget" }).boundingBox();
    const result = await session.executeBatch([
      { kind: "click_at", x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) },
    ]);
    expect(result.outcomes[0]?.status).toBe("ok");
  });

  it("refuses coordinate clicks again once a later observation drops the screenshot", async () => {
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    await session.observe({ includeScreenshot: true });
    await session.observe({ includeScreenshot: false });
    const box = await page.getByRole("button", { name: "Run widget" }).boundingBox();
    const result = await session.executeBatch([
      { kind: "click_at", x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) },
    ]);
    expect(result.outcomes[0]?.status).toBe("failed");
    expect(result.outcomes[0]?.detail).toMatch(/screenshot/);
  });
});

describe("agent session (real chromium): scenario allowlist reporting", () => {
  let browser: Browser;
  let page: Page;
  let recorded: Array<{ index: number; blocked: Array<{ kind: string; description: string; reason: string }> }>;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function sessionWith(allowedActions: AllowedActions): Promise<DriverAgentSession> {
    const context = await browser.newContext();
    await installAgentFixture(context);
    page = await context.newPage();
    recorded = [];
    const session = createAgentSession({
      page,
      capture: attachCapture(page),
      baseUrl: FIXTURE_BASE_URL,
      actionTimeoutMs: 2000,
      allowedActions,
      onObservation: (_observation, index, observationContext) => {
        recorded.push({ index, blocked: observationContext.blockedActions });
      },
    });
    await page.goto(`${FIXTURE_BASE_URL}/dashboard`);
    return session;
  }

  it("attaches blocked actions to the next recorded observation and clears them afterwards", async () => {
    const session = await sessionWith({ targets: [{ role: "button", name: "Load data" }] });
    const batch = await session.executeBatch([{ kind: "click", target: { by: "role", role: "button", value: "Run widget" } }]);

    expect(batch.outcomes[0]).toMatchObject({ status: "blocked", guard: "SCENARIO_ALLOWLIST" });
    await session.recordObservation();
    await session.recordObservation();

    expect(recorded[0]?.blocked).toHaveLength(1);
    expect(recorded[0]?.blocked[0]?.kind).toBe("click");
    expect(recorded[0]?.blocked[0]?.description).toContain("Run widget");
    expect(recorded[0]?.blocked[0]?.reason).toContain("outside this scenario's allowed targets");
    expect(recorded[1]?.blocked).toEqual([]);
  });

  it("removes action kinds outside the allowlist from what the session lets through", async () => {
    const session = await sessionWith({ kinds: ["click"] });
    const batch = await session.executeBatch([{ kind: "navigate", path: "/list" }]);
    expect(batch.outcomes[0]).toMatchObject({ status: "blocked", guard: "SCENARIO_ALLOWLIST" });
    expect(page.url()).toBe(`${FIXTURE_BASE_URL}/dashboard`);
  });

  it("reports destructive-guard blocks in the same blocked list without tagging them as scenario blocks", async () => {
    const session = await sessionWith({ kinds: ["click"] });
    await session.executeBatch([{ kind: "click", target: { by: "role", role: "button", value: "Delete account" } }]);
    await session.recordObservation();
    expect(recorded[0]?.blocked).toHaveLength(0);
  });
});
