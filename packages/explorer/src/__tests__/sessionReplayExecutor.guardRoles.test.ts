import type { AnthropicLike } from "@silly-rabbit/engine";
import { assertNotDestructive, type SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeSessionReplayStep, type SessionReplayStepInput } from "../sessionReplayExecutor.js";

const throwingJudgeClient = (): AnthropicLike => ({
  messages: {
    create: () => {
      throw new Error("judge should not be called in this test");
    },
  },
});

function buildInput(page: Page, step: SessionRecordingStep): SessionReplayStepInput {
  return {
    page,
    step,
    runId: "run-1",
    charter: "session-replay: guard roles",
    judge: { clientFactory: throwingJudgeClient },
    getBaseline: () => Promise.resolve(undefined),
    getExistingFinding: () => Promise.resolve(undefined),
    onBeforeAction: (action) => assertNotDestructive(action),
  };
}

function clickStep(role: string, accessibleName: string): SessionRecordingStep {
  return { action: "click", selectorStrategy: "role", role, accessibleName, timestampOffsetMs: 0 };
}

const CLICK_MARKER = "onclick=\"document.title = 'clicked'\"";

const DESTRUCTIVE_CONTROLS: { role: string; accessibleName: string; html: string }[] = [
  { role: "menuitem", accessibleName: "Löschen", html: `<div role="menu"><div role="menuitem" ${CLICK_MARKER}>Löschen</div></div>` },
  { role: "option", accessibleName: "Konto schließen", html: `<div role="listbox"><div role="option" ${CLICK_MARKER}>Konto schließen</div></div>` },
  { role: "tab", accessibleName: "Delete account", html: `<div role="tablist"><div role="tab" ${CLICK_MARKER}>Delete account</div></div>` },
  { role: "switch", accessibleName: "Archive project", html: `<div role="switch" aria-checked="false" ${CLICK_MARKER}>Archive project</div>` },
  { role: "checkbox", accessibleName: "Stornieren", html: `<div role="checkbox" aria-checked="false" ${CLICK_MARKER}>Stornieren</div>` },
  { role: "listitem", accessibleName: "Remove everything", html: `<ul><li ${CLICK_MARKER}>Remove everything</li></ul>` },
  { role: "button", accessibleName: "🗑", html: `<button type="button" aria-label="🗑" ${CLICK_MARKER}></button>` },
];

describe("executeSessionReplayStep — destructive guard enforced on every interactive role, real chromium", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it.each(DESTRUCTIVE_CONTROLS)("refuses to replay a recorded $role click named $accessibleName", async ({ role, accessibleName, html }) => {
    const page = await browser.newPage();
    await page.setContent(`<html><body>${html}</body></html>`);

    const result = await executeSessionReplayStep(buildInput(page, clickStep(role, accessibleName)));

    expect(result.status).toBe("error");
    expect(result.findings[0]?.reasoning).toMatch(/destructive pattern|no readable accessible name/);
    expect(await page.title()).not.toBe("clicked");
    await page.close();
  });

  it("still replays a safe menuitem click", async () => {
    const page = await browser.newPage();
    await page.setContent(`<html><body><div role="menu"><div role="menuitem" ${CLICK_MARKER}>Edit profile</div></div></body></html>`);

    const result = await executeSessionReplayStep(buildInput(page, clickStep("menuitem", "Edit profile")));

    expect(result.status).toBe("executed");
    expect(await page.title()).toBe("clicked");
    await page.close();
  });
});
