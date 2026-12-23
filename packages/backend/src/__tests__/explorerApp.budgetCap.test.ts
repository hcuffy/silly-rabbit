import type { AnthropicLike, AnthropicMessageResponse } from "@silly-rabbit/engine";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../app.js";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FeatureDocumentRepo } from "../repos/featureDocumentRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { LearningRepo } from "../repos/learningRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

const BASE_URL = "https://example.test";

function testPlanResponse(): AnthropicMessageResponse {
  return {
    content: [
      {
        type: "tool_use",
        name: "submit_test_plan",
        input: {
          hypotheses: [
            {
              assumption: "the Save button responds",
              happyPathCheck: { description: "Click Save", action: "click", expectedOutcome: "handled", targetElement: "Save" },
              boundaryCheck: {
                description: "Submit an empty required field",
                action: "submit",
                inputValues: { NonExistentField: "x" },
                expectedOutcome: "a validation error is shown",
                category: "empty_required",
              },
            },
          ],
        },
      },
    ],
    usage: { input_tokens: 200, output_tokens: 100 },
  };
}

function outcomeResponse(): AnthropicMessageResponse {
  return {
    content: [{ type: "tool_use", name: "submit_check_outcome", input: { passed: true, reasoning: "ok", confidence: 0.9 } }],
    usage: { input_tokens: 150, output_tokens: 30 },
  };
}

function countingAnthropicClient(counter: { calls: number }): () => AnthropicLike {
  return () => ({
    messages: {
      create: (parameters) => {
        counter.calls += 1;
        return Promise.resolve(parameters.tool_choice?.name === "submit_test_plan" ? testPlanResponse() : outcomeResponse());
      },
    },
  });
}

interface ExplorerRunResponseBody {
  runId: string;
  status: string;
}

async function waitUntilTerminal(
  app: FastifyInstance,
  runId: string,
  sessionCookie: string,
): Promise<{ status: string; llmCallsUsed: number; costUsd: number }> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const response = await app.inject({
      method: "GET",
      url: `/explorer/runs/${runId}`,
      headers: { cookie: sessionCookie },
    });
    const body = response.json<{ status: string; llmCallsUsed: number; costUsd: number }>();
    if (body.status === "COMPLETED" || body.status === "FAILED") {
      return body;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not reach a terminal state in time`);
}

describe("Explorer runs enforce maxLlmCalls across every LLM call site (test plan, outcome judges, section match)", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let sessionCookie: string;
  let deps: AppDeps;
  const counter = { calls: 0 };

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    deps = {
      runRepo: new RunRepo(connection.db),
      findingRepo: new FindingRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      appMapRepo: new AppMapRepo(connection.db),
      testRunRepo: new TestRunRepo(connection.db),
      learningRepo: new LearningRepo(connection.db),
      featureDocumentRepo: new FeatureDocumentRepo(connection.db),
      sessionRecordingRepo: new SessionRecordingRepo(connection.db),
      sessionReplayRunRepo: new SessionReplayRunRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-repro-budget-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-screenshot-budget-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: countingAnthropicClient(counter),
      maxLlmCalls: 1,
      allowedDomains: ["example.test"],
      productionUrlPatterns: [],
      corsOrigins: ["http://localhost:5173"],
      dashboardPassword: "test-password",
      sessionSecret: "test-session-secret",
      cookieSecure: false,
      cookieSameSite: "lax",
      installRoutes: async (context) => {
        await context.route(`${BASE_URL}/**`, async (route) => {
          const { pathname } = new URL(route.request().url());
          const body =
            pathname === "/"
              ? `<html><body><h1>Home</h1><a href="/section">Go To Section</a></body></html>`
              : `<html><body><h1>Locations</h1><button type="button">Save</button></body></html>`;
          await route.fulfill({ contentType: "text/html", body });
        });
      },
    };
    app = buildApp(deps);

    const loginResponse = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = loginResponse.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it(
    "with maxLlmCalls: 1 the test-plan call consumes the budget; the outcome-judge calls are refused before reaching " +
      "the client, the run still COMPLETES, and the refused checks surface as NEEDS_HUMAN findings",
    async () => {
      const postResponse = await injectAuthed({
        method: "POST",
        url: "/explorer/runs",
        payload: { featureId: "locations", sectionDescription: "Go To Section", targetBaseUrl: `${BASE_URL}/` },
      });
      expect(postResponse.statusCode).toBe(202);
      const { runId } = postResponse.json<ExplorerRunResponseBody>();

      const after = await waitUntilTerminal(app, runId, sessionCookie);

      expect(after.status).toBe("COMPLETED");
      expect(counter.calls).toBe(1);
      expect(after.llmCallsUsed).toBe(1);

      const findings = await deps.findingRepo.listByRun(runId);
      const budgetFindings = findings.filter((finding) => finding.reasoning?.includes("LLM budget cap reached"));
      expect(budgetFindings.length).toBeGreaterThan(0);
      expect(budgetFindings.every((finding) => finding.verdict === "NEEDS_HUMAN" && finding.confidence === 0)).toBe(true);
    },
    15_000,
  );
});
