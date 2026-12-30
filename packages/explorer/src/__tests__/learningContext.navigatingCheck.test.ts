import { computeDedupKey, deriveScreenId, type AnthropicLike } from "@silly-rabbit/engine";
import type { FeatureHypothesis, Learning, ResearchInventory, TestRun } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { executeHappyPathCheck, type HappyPathCheckResult } from "../happyPathExecutor.js";
import { refreshLearningConfirmations } from "../learningContext.js";

const SECTION_URL = "https://dev.rabbit.example/fleet/locations";
const DESTINATION_URL = "https://dev.rabbit.example/fleet/locations/saved";

const research: ResearchInventory = {
  featureId: "locations",
  sectionUrl: SECTION_URL,
  sectionHeading: "Locations",
  detectedLanguage: "en",
  elements: [{ kind: "button", accessibleName: "Save", role: "button" }],
  entityFields: [],
  ariaSnapshotMasked: "- heading",
  capturedAt: new Date(),
};

const hypothesis: FeatureHypothesis = {
  id: randomUUID(),
  featureId: "locations",
  assumption: "saving opens the confirmation screen",
  happyPathCheck: { description: "Save a location", action: "submit", expectedOutcome: "a confirmation", targetElement: "Save" },
  boundaryCheck: { description: "Save nothing", action: "submit", expectedOutcome: "an error", category: "empty_required" },
};

function judge(passed: boolean, confidence: number): AnthropicLike {
  return {
    messages: {
      create: () =>
        Promise.resolve({
          content: [{ type: "tool_use", name: "submit_check_outcome", input: { passed, reasoning: "judged", confidence } }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
    },
  };
}

function destinationLearning(): Learning {
  const { screenId } = deriveScreenId({ url: DESTINATION_URL, ariaSnapshot: "" });
  const now = new Date();
  return {
    id: randomUUID(),
    featureId: "locations",
    learningType: "intended_behavior",
    description: "the confirmation screen is expected",
    source: "run_verdict",
    firstSeenRunId: "run-0",
    lastConfirmedRunId: "run-0",
    status: "active",
    dedupKey: computeDedupKey({ screenId, type: "BEHAVIOR_CHECK_FAILED", evidence: {}, maskedSignature: "Save a location" }),
    createdAt: now,
    updatedAt: now,
  };
}

async function refreshAfter(result: HappyPathCheckResult, learning: Learning): Promise<Learning[]> {
  const testRun: TestRun = {
    id: randomUUID(),
    featureId: "locations",
    runId: "run-2",
    research,
    testPlan: [hypothesis],
    checkOutcomes: [result.checkOutcome],
    findingIds: [],
    startedAt: new Date(),
    status: "COMPLETED",
  };
  const upserted: Learning[] = [];
  await refreshLearningConfirmations(testRun, [learning], {
    upsert: (next) => {
      upserted.push(next);
      return Promise.resolve();
    },
  });
  return upserted;
}

describe("lastConfirmedRunId after a navigating check (real chromium)", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
    await page.route("https://dev.rabbit.example/**", (route) => {
      const body = route.request().url().endsWith("/saved")
        ? "<h1>Saved</h1>"
        : `<h1>Locations</h1><button type="button" onclick="location.assign('/fleet/locations/saved')">Save</button>`;
      return route.fulfill({ contentType: "text/html", body });
    });
  });

  afterAll(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    await page.goto(SECTION_URL);
  });

  function run(client: AnthropicLike): Promise<HappyPathCheckResult> {
    return executeHappyPathCheck({
      page,
      research,
      hypothesisId: hypothesis.id,
      check: hypothesis.happyPathCheck,
      runId: "run-2",
      judge: { clientFactory: () => client },
    });
  }

  it("records the current run on the destination screen's learning when the check passes", async () => {
    const learning = destinationLearning();

    const upserted = await refreshAfter(await run(judge(true, 0.95)), learning);

    expect(upserted).toHaveLength(1);
    expect(upserted[0]).toMatchObject({ id: learning.id, lastConfirmedRunId: "run-2" });
  });

  it.each([
    ["failed", false, 0.95],
    ["unverified", true, 0.2],
  ])("leaves the learning untouched when the check is %s", async (_label, passed, confidence) => {
    const upserted = await refreshAfter(await run(judge(passed, confidence)), destinationLearning());

    expect(upserted).toEqual([]);
  });
});
