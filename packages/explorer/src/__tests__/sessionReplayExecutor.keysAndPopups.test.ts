import type { AnthropicLike } from "@silly-rabbit/engine";
import { assertNotDestructive, type SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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

  it.each([
    { label: "a child image alt", button: `<button><img alt="Delete account" width="20" height="20"></button>` },
    { label: "a child svg aria-label", button: `<button><svg role="img" aria-label="Delete account" width="20" height="20"></svg></button>` },
    { label: "no name at all", button: `<button></button>` },
  ])("refuses an Enter whose default submit button has $label", async ({ button }) => {
    const page = await browser.newPage();
    await page.setContent(`<form onsubmit="document.title = 'submitted'; return false"><input aria-label="Query">${button}</form>`);

    const result = await executeSessionReplayStep(buildInput(page, pressEnter));

    expect(result.status).toBe("error");
    await expect(page.title()).resolves.not.toBe("submitted");
  });

  it("replays an Escape recorded with nothing focused", async () => {
    const page = await browser.newPage();
    await page.setContent(`<p>Dialog</p><script>onkeydown = (event) => (document.title = event.key);</script>`);
    const input = buildInput(page, { action: "press", value: "Escape" });

    const result = await executeSessionReplayStep({ ...input, step: { ...input.step, selectorStrategy: "css", cssSelector: "html > body" } });

    expect(result.status).toBe("executed");
    await expect(page.title()).resolves.toBe("Escape");
  });

  it.each([0, 100, 400])("reports a popup that closes itself after %i ms as executed", async (delay) => {
    const page = await browser.newPage();
    const closeLater = `onclick=&quot;setTimeout(() => window.close(), ${delay})&quot;`;
    const openPopup = `const popup = window.open(); popup.document.write('<button ${closeLater}>Allow</button>')`;
    await page.setContent(`<button onclick="${openPopup}">Open</button>`);
    await executeSessionReplayStep(buildInput(page, { action: "click", role: "button", accessibleName: "Open" }));

    const result = await executeSessionReplayStep(buildInput(page, { action: "click", role: "button", accessibleName: "Allow", pageIndex: 1 }));

    expect(result.status).toBe("executed");
    await vi.waitFor(() => expect(page.context().pages()).toHaveLength(1));
  });

  it.each([
    {
      label: "an unlabelled dialog",
      role: "dialog",
      accessibleName: "Settings Theme",
      html: `<div role="dialog" tabindex="-1"><h2>Settings</h2><p>Theme</p></div>`,
    },
    {
      label: "a dialog labelled with a destructive name",
      role: "dialog",
      accessibleName: "Delete project?",
      html: `<div role="dialog" aria-label="Delete project?" tabindex="-1">Sure?</div>`,
    },
    { label: "a Delete button", role: "button", accessibleName: "Delete", html: `<button>Delete</button>` },
  ])("replays an Escape recorded on $label", async ({ role, accessibleName, html }) => {
    const page = await browser.newPage();
    await page.setContent(`${html}<script>onkeydown = (event) => (document.title = event.key);</script>`);
    await page.getByRole(role as "button").focus();

    const result = await executeSessionReplayStep(buildInput(page, { action: "press", role, accessibleName, value: "Escape" }));

    expect(result.status).toBe("executed");
    await expect(page.title()).resolves.toBe("Escape");
  });
});
