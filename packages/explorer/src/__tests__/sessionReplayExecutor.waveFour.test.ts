import type { SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { executeSessionReplayStep, type SessionReplayStepInput } from "../sessionReplayExecutor.js";

function input(page: Page, step: Omit<SessionRecordingStep, "timestampOffsetMs">): SessionReplayStepInput {
  return {
    page,
    step: { ...step, timestampOffsetMs: 0 },
    runId: "run-1",
    charter: "session-replay: wave-four",
    judge: {
      clientFactory: () => ({
        messages: {
          create: () => {
            throw new Error("judge should not be called");
          },
        },
      }),
    },
    getBaseline: () => Promise.resolve(undefined),
    getExistingFinding: () => Promise.resolve(undefined),
  };
}

describe("session replay wave 4", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
    await page.setContent(`<input type="password" id="secret" />
      <label><input type="checkbox" /> Agree</label>
      <select aria-label="Colour"><option>Red</option><option>Green</option></select>`);
  });

  afterAll(async () => {
    await browser.close();
  });

  it("skips a redacted password fill without typing the placeholder", async () => {
    const result = await executeSessionReplayStep(
      input(page, { action: "fill", selectorStrategy: "css", cssSelector: "#secret", value: "[REDACTED]" }),
    );

    expect(result).toEqual({ status: "skipped", findings: [] });
    expect(await page.locator("#secret").inputValue()).toBe("");
  });

  it("replays check and select steps", async () => {
    await executeSessionReplayStep(
      input(page, { action: "check", selectorStrategy: "role", role: "checkbox", accessibleName: "Agree", value: "true" }),
    );
    await executeSessionReplayStep(
      input(page, { action: "select", selectorStrategy: "role", role: "combobox", accessibleName: "Colour", values: ["Green"] }),
    );

    expect(await page.getByRole("checkbox").isChecked()).toBe(true);
    expect(await page.getByRole("combobox").inputValue()).toBe("Green");
  });

  it("attaches the page capture listeners once, not once per step", async () => {
    const step = { action: "check", selectorStrategy: "role", role: "checkbox", accessibleName: "Agree", value: "true" } as const;
    await executeSessionReplayStep(input(page, step));
    const subscribe = vi.spyOn(page, "on");

    await executeSessionReplayStep(input(page, step));

    expect(subscribe.mock.calls.filter(([event]) => (event as string) === "console")).toEqual([]);
  });
});
