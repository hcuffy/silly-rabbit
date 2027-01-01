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

function buildInput(page: Page, step: Omit<SessionRecordingStep, "selectorStrategy" | "timestampOffsetMs">): SessionReplayStepInput {
  return {
    page,
    step: { selectorStrategy: "role", timestampOffsetMs: 0, ...step },
    runId: "run-1",
    charter: "session-replay: keys and popups",
    judge: { clientFactory: throwingJudgeClient },
    getBaseline: () => Promise.resolve(undefined),
    getExistingFinding: () => Promise.resolve(undefined),
    onBeforeAction: (action) => assertNotDestructive(action),
  };
}

const searchForm = (buttonName: string): string =>
  `<form onsubmit="document.title = 'submitted'; return false"><input aria-label="Query"><button>${buttonName}</button></form>`;

const pressEnter = { action: "press" as const, role: "textbox", accessibleName: "Query", value: "Enter" };

describe("executeSessionReplayStep — key presses and popups, real chromium", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("replays an Enter submission", async () => {
    const page = await browser.newPage();
    await page.setContent(searchForm("Search"));

    const result = await executeSessionReplayStep(buildInput(page, pressEnter));

    expect(result.status).toBe("executed");
    await expect(page.title()).resolves.toBe("submitted");
  });

  it("refuses an Enter that would submit through a destructive default button", async () => {
    const page = await browser.newPage();
    await page.setContent(searchForm("Delete account"));

    const result = await executeSessionReplayStep(buildInput(page, pressEnter));

    expect(result.status).toBe("error");
    await expect(page.title()).resolves.not.toBe("submitted");
  });

  it("runs a popup step inside the popup window", async () => {
    const page = await browser.newPage();
    await page.setContent(
      `<button onclick="const popup = window.open(); popup.document.write('<button onclick=&quot;document.title = 1&quot;>Continue</button>')">
        Open</button>`,
    );
    await executeSessionReplayStep(buildInput(page, { action: "click", role: "button", accessibleName: "Open" }));

    const result = await executeSessionReplayStep(buildInput(page, { action: "click", role: "button", accessibleName: "Continue", pageIndex: 1 }));

    expect(result.status).toBe("executed");
    await expect(page.context().pages()[1]?.title()).resolves.toBe("1");
  });
});
