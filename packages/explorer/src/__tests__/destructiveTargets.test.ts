import type { ActionDescriptor } from "@silly-rabbit/driver";
import { assertNotDestructive, type SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { visitEntry } from "../navMapCrawl.js";
import { locateSection } from "../sectionLocate.js";
import { executeSessionReplayStep, type SessionReplayStepInput } from "../sessionReplayExecutor.js";

const guard = (action: ActionDescriptor): void => assertNotDestructive(action);

function control(tag: string, label: string, attributes = ""): string {
  return `<${tag} ${attributes} onclick="document.title='${label}'">${label}</${tag}>`;
}

describe("destructive targets are never clicked, real chromium", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  function replayClick(accessibleName: string): ReturnType<typeof executeSessionReplayStep> {
    const step: SessionRecordingStep = { action: "click", selectorStrategy: "role", role: "button", accessibleName, timestampOffsetMs: 0 };
    const input: SessionReplayStepInput = {
      page,
      step,
      runId: "run-1",
      charter: "charter",
      judge: {
        clientFactory: () => {
          throw new Error("no judge");
        },
      },
      targetTimeoutMs: 300,
      getBaseline: () => Promise.resolve(undefined),
      getExistingFinding: () => Promise.resolve(undefined),
      onBeforeAction: guard,
    };
    return executeSessionReplayStep(input);
  }

  it.each([
    ["navigation crawl", () => visitEntry(page, { role: "button", label: "Workspace" }, { onBeforeAction: guard })],
    ["section location", () => locateSection(page, "workspace", { onBeforeAction: guard })],
  ])("%s picks the exact label over an earlier destructive substring match", async (_label, act) => {
    await page.setContent(control("button", "Delete workspace") + control("button", "Workspace"));

    await act();

    expect(await page.title()).toBe("Workspace");
  });

  it("navigation crawl skips a label that only matches several controls partially", async () => {
    await page.setContent(control("button", "Delete workspace") + control("button", "Rename workspace"));

    const visited = await visitEntry(page, { role: "button", label: "Workspace" }, { onBeforeAction: guard });

    expect(visited).toBe(false);
    expect(await page.title()).toBe("");
  });

  it("replay never resolves a recorded name to a longer destructive one", async () => {
    await page.setContent(control("button", "Delete account"));

    const result = await replayClick("account");

    expect(result.status).toBe("drift");
    expect(await page.title()).toBe("");
  });

  it("replay guards the live element, not only the recorded label", async () => {
    await page.setContent(control("button", "Delete account", 'aria-label="Account"'));

    const result = await replayClick("Account");

    expect(result.status).toBe("error");
    expect(await page.title()).toBe("");
  });

  it("replay disambiguates a repeated control by its recorded container", async () => {
    const row = (product: string): string => `<li><span>${product}</span><button onclick="document.title='${product}'">Add to cart</button></li>`;
    await page.setContent(`<ul>${row("Pear")}${row("Apple")}${row("Plum")}</ul>`);
    const step: SessionRecordingStep = {
      action: "click",
      selectorStrategy: "role",
      role: "button",
      accessibleName: "Add to cart",
      matchIndex: 0,
      matchCount: 3,
      containerLabel: "Apple",
      timestampOffsetMs: 0,
    };

    await executeSessionReplayStep({
      page,
      step,
      runId: "run-1",
      charter: "charter",
      judge: {
        clientFactory: () => {
          throw new Error("no judge");
        },
      },
      getBaseline: () => Promise.resolve(undefined),
      getExistingFinding: () => Promise.resolve(undefined),
    });

    expect(await page.title()).toBe("Apple");
  });
});
