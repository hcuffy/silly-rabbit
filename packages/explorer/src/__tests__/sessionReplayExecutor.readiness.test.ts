import type { Baseline, Finding, SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeSessionReplayStep, type SessionReplayStepInput } from "../sessionReplayExecutor.js";

const SAVE: SessionRecordingStep = { action: "click", selectorStrategy: "role", role: "button", accessibleName: "Save", timestampOffsetMs: 0 };

function input(page: Page, overrides: Partial<SessionReplayStepInput> = {}): SessionReplayStepInput {
  return {
    page,
    step: SAVE,
    runId: "run-1",
    charter: "session-replay: test-session",
    judge: {
      clientFactory: () => ({
        messages: {
          create: () => {
            throw new Error("judge should not be called in this test");
          },
        },
      }),
    },
    getBaseline: (): Promise<Baseline | undefined> => Promise.resolve(undefined),
    getExistingFinding: (): Promise<Finding | undefined> => Promise.resolve(undefined),
    ...overrides,
  };
}

describe("executeSessionReplayStep — readiness and locators (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function open(body: string): Promise<Page> {
    const page = await browser.newPage();
    await page.setContent(`<html><body>${body}</body></html>`);
    return page;
  }

  it("waits for a target that appears late", async () => {
    const page = await open(
      `<h1>Orders</h1><script>setTimeout(() => document.body.insertAdjacentHTML("beforeend", "<button>Save</button>"), 1500)</script>`,
    );

    const result = await executeSessionReplayStep(input(page));

    expect(result.status).toBe("executed");
  });

  it("clicks the exact visible target, not a longer name or a hidden twin", async () => {
    const page = await open(
      `<button style="display:none">Save</button><button>Save draft</button><button onclick="document.title = 'saved'">Save</button>`,
    );

    const result = await executeSessionReplayStep(input(page));

    expect(result.status).toBe("executed");
    expect(await page.title()).toBe("saved");
  });

  it("never learns a loading page as the baseline", async () => {
    const page = await open("<button>Save</button><p>Loading…</p>");

    const result = await executeSessionReplayStep(input(page));

    expect(result.newBaseline).toBeUndefined();
  });

  it.each([
    {
      reason: "a required marker added by CSS",
      role: "textbox",
      accessibleName: "Email",
      body: `<style>label::after { content: " *" }</style><label for="field">Email</label><input id="field">`,
    },
    {
      reason: "a multi-id aria-labelledby",
      role: "textbox",
      accessibleName: "Age",
      body: `<span id="label">Age</span><span id="unit">years</span><input aria-labelledby="label unit">`,
    },
    {
      reason: "an icon glyph inside the name",
      role: "button",
      accessibleName: "Orders \uE939 List",
      body: `<button>Orders \uE939 List</button>`,
    },
  ])("replays a recording despite $reason", async ({ role, accessibleName, body }) => {
    const page = await open(body);
    const step: SessionRecordingStep = { ...SAVE, role, accessibleName };

    const result = await executeSessionReplayStep(input(page, { step, targetTimeoutMs: 500 }));

    expect(result.status).toBe("executed");
  });

  it("reports drift when only several partial matches exist", async () => {
    const page = await open("<button>Save draft</button><button>Save and close</button>");

    const result = await executeSessionReplayStep(input(page, { targetTimeoutMs: 500 }));

    expect(result.status).toBe("drift");
  });
});
