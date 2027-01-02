import type { AnthropicLike, AnthropicMessageResponse } from "@silly-rabbit/engine";
import { recordFeedback } from "@silly-rabbit/explorer";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { runExplorerTestRun } from "../explorerOrchestrator.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { LearningRepo } from "../repos/learningRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

const HAPPY_DESCRIPTION = "Submit a valid location";
const BOUNDARY_DESCRIPTION = "Submit with an empty name";

function testPlanResponse(): AnthropicMessageResponse {
  return {
    content: [
      {
        type: "tool_use",
        name: "submit_test_plan",
        input: {
          hypotheses: [
            {
              assumption: "the name field is required",
              happyPathCheck: {
                description: HAPPY_DESCRIPTION,
                action: "submit",
                inputValues: { Name: "Test Location" },
                expectedOutcome: "the location appears in the table",
                targetElement: "Save",
              },
              boundaryCheck: {
                description: BOUNDARY_DESCRIPTION,
                action: "submit",
                inputValues: { Name: "" },
                expectedOutcome: "a validation error is shown",
                category: "empty_required",
                targetElement: "Save",
              },
            },
          ],
        },
      },
    ],
    usage: { input_tokens: 100, output_tokens: 50 },
  };
}

function outcomeJudgeResponse(promptText: string): AnthropicMessageResponse {
  const passed = !promptText.includes(BOUNDARY_DESCRIPTION);
  const reasoning = passed ? "matches expected outcome" : "empty name silently accepted, no validation error shown";
  return {
    content: [{ type: "tool_use", name: "submit_check_outcome", input: { passed, reasoning, confidence: 0.9 } }],
    usage: { input_tokens: 100, output_tokens: 50 },
  };
}

function mockAnthropicClient(): AnthropicLike {
  return {
    messages: {
      create: (parameters) => {
        if (parameters.tool_choice?.name === "submit_test_plan") {
          return Promise.resolve(testPlanResponse());
        }
        const promptText = parameters.messages[0]?.content ?? "";
        return Promise.resolve(outcomeJudgeResponse(promptText));
      },
    },
  };
}

const URL = "http://explorer-a11y.local/";

function body(unnamedButtons: number, extra = ""): string {
  return `<html lang="en"><head><title>Page</title></head><body><main><h1>Locations</h1><input aria-label="Name" />
    <button type="button">Save</button>${"<button></button>".repeat(unnamedButtons)}${extra}</main></body></html>`;
}

describe("runExplorerTestRun — accessibility (real chromium + Mongo)", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let browser: Browser;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    browser = await chromium.launch();
  }, 30_000);

  afterAll(async () => {
    await browser.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  async function explore(html: string) {
    const testRunRepo = new TestRunRepo(connection.db);
    const findingRepo = new FindingRepo(connection.db);
    const page = await browser.newPage();
    await page.route(`${URL}**`, (route) => route.fulfill({ contentType: "text/html", body: html }));
    await page.goto(URL);
    const testRun = await runExplorerTestRun(
      { page, featureId: "locations", runId: `run-${randomUUID()}`, runStartedAt: new Date() },
      {
        testRunRepo,
        learningRepo: new LearningRepo(connection.db),
        findingRepo,
        judgeClientFactory: mockAnthropicClient,
        allowedDomains: ["explorer-a11y.local"],
        productionUrlPatterns: [],
        screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-a11y-")),
        screenshotStorageCapBytes: 1_000_000_000,
      },
    );
    await page.close();
    const findings = await Promise.all(testRun.findingIds.map((id) => findingRepo.get(id)));
    const finding = findings.find((candidate) => candidate?.audit?.rule === "button-link-name-missing")!;
    return { testRun, finding, findingRepo };
  }

  it("persists, stays dismissed, reopens on a new violation and survives a partial scan", async () => {
    const first = await explore(body(1));
    expect(first.finding).toMatchObject({ type: "ACCESSIBILITY", status: "NEW" });

    const learningRepo = new LearningRepo(connection.db);
    await recordFeedback({ finding: first.finding, featureId: "locations", verdict: "dismiss" }, learningRepo, first.findingRepo);
    const unchanged = await explore(body(1));
    expect(unchanged.finding.status).toBe("DISMISSED");

    const grown = await explore(body(2));
    expect(grown.finding).toMatchObject({ status: "NEW", verdict: "REGRESSION" });

    const partial = await explore(body(1, "<progress></progress>"));
    expect(partial.testRun.isAccessibilityScanIncomplete).toBe(true);
    expect(partial.finding.audit?.elements).toHaveLength(2);

    const complete = await explore(body(2));
    expect(complete.finding).toMatchObject({ status: "RECURRING", verdict: "REGRESSION" });
  }, 90_000);
});
