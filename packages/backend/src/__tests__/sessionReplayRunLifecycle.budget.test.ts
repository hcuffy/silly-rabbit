import type { AnthropicLike, LlmRuntime, RoutedLlm } from "@silly-rabbit/engine";
import type { SessionRecording } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { startSessionReplayRun, type SessionReplayRunLifecycleDeps } from "../sessionReplayRunLifecycle.js";

const MOCK_BASE_URL = "http://mock.local/";
const INPUT_TOKENS = 100;
const OUTPUT_TOKENS = 50;

function countingJudgeClient(counter: { calls: number }): () => AnthropicLike {
  return () => ({
    messages: {
      create: () => {
        counter.calls += 1;
        return Promise.resolve({
          content: [
            { type: "tool_use", name: "submit_verdict", input: { verdict: "REGRESSION", severity: "HIGH", reasoning: "changed", confidence: 0.9 } },
          ],
          usage: { input_tokens: INPUT_TOKENS, output_tokens: OUTPUT_TOKENS },
        });
      },
    },
  });
}

describe("session replay runs — LLM budget enforcement and usage persistence", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let sessionRecordingRepo: SessionRecordingRepo;
  let sessionReplayRunRepo: SessionReplayRunRepo;
  let findingRepo: FindingRepo;
  let baselineRepo: BaselineRepo;
  let recording: SessionRecording;
  let pageBody = "";
  const counter = { calls: 0 };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    sessionRecordingRepo = new SessionRecordingRepo(connection.db);
    sessionReplayRunRepo = new SessionReplayRunRepo(connection.db);
    findingRepo = new FindingRepo(connection.db);
    baselineRepo = new BaselineRepo(connection.db);
    recording = {
      sessionId: randomUUID(),
      targetBaseUrl: MOCK_BASE_URL,
      recordedAt: new Date(),
      steps: [{ action: "navigate", selectorStrategy: "css", value: MOCK_BASE_URL, timestampOffsetMs: 0 }],
    };
    await sessionRecordingRepo.create(recording);
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  function deps(overrides: Partial<SessionReplayRunLifecycleDeps> = {}): SessionReplayRunLifecycleDeps {
    return {
      sessionRecordingRepo,
      sessionReplayRunRepo,
      baselineRepo,
      findingRepo,
      judgeClientFactory: countingJudgeClient(counter),
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      installRoutes: async (context) => {
        await context.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: pageBody }));
      },
      ...overrides,
    };
  }

  async function replayAgainst(body: string, overrides: Partial<SessionReplayRunLifecycleDeps> = {}, sessionId = recording.sessionId) {
    pageBody = body;
    const run = await startSessionReplayRun({ sessionId }, deps(overrides));
    if (!run) {
      throw new Error("unreachable — recording was just created");
    }
    for (let attempt = 0; attempt < 400; attempt++) {
      const current = await sessionReplayRunRepo.get(run.id);
      if (current && current.status !== "PENDING" && current.status !== "RUNNING") {
        return current;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`run ${run.id} never reached a terminal state`);
  }

  it("a fresh SessionReplayRun starts at llmCallsUsed:0, costUsd:0", async () => {
    pageBody = "<html><body><h1>Locations</h1></body></html>";
    const run = await startSessionReplayRun({ sessionId: recording.sessionId }, deps());
    expect(run?.llmCallsUsed).toBe(0);
    expect(run?.costUsd).toBe(0);
    for (let attempt = 0; attempt < 400 && (await sessionReplayRunRepo.get(run?.id ?? ""))?.status !== "COMPLETED"; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }, 20_000);

  it(
    "persists real usage: a replay whose divergence triggers one judge call stores llmCallsUsed 1 and the matching cost, " +
      "and a later replay that is capped at maxLlmCalls 0 makes no client call and records the refused judgement as NEEDS_HUMAN",
    async () => {
      const diverged = await replayAgainst('<html><body><h1>Locations</h1><button type="button">Save</button></body></html>');
      expect(diverged.status).toBe("COMPLETED");
      expect(diverged.llmCallsUsed).toBe(1);
      expect(diverged.costUsd).toBeCloseTo((INPUT_TOKENS * 3 + OUTPUT_TOKENS * 15) / 1_000_000, 10);
      expect(counter.calls).toBe(1);

      const callsBeforeCappedRun = counter.calls;
      const capped = await replayAgainst(
        '<html><body><h1>Locations</h1><button type="button">Save</button><a href="/elsewhere">Elsewhere</a></body></html>',
        { maxLlmCalls: 0 },
      );

      expect(capped.status).toBe("COMPLETED");
      expect(capped.llmCallsUsed).toBe(0);
      expect(capped.costUsd).toBe(0);
      expect(counter.calls).toBe(callsBeforeCappedRun);

      const cappedFindings = await findingRepo.listByRun(capped.id);
      const divergence = cappedFindings.find((finding) => finding.type === "STATE_DIVERGENCE");
      expect(divergence?.verdict).toBe("NEEDS_HUMAN");
      expect(divergence?.reasoning).toContain("LLM budget cap reached");
    },
    30_000,
  );

  it("stops a replay's judge calls once maxUsdPerRun is spent, counting spend from the first call", async () => {
    const callsBefore = counter.calls;
    const run = await replayAgainst("<html><body><h1>Locations</h1><h2>Details</h2><ul><li>first</li></ul></body></html>", {
      maxUsdPerRun: 0.0000001,
    });

    expect(run.status).toBe("COMPLETED");
    expect(run.llmCallsUsed).toBe(1);
    expect(counter.calls).toBe(callsBefore + 1);
  }, 20_000);

  it("logs in with a profile's email and password before replaying", async () => {
    const loginPage =
      '<html><body><input id="email"><input id="password" type="password">' +
      '<button id="go" onclick="location.href=\'/home\'">Sign in</button></body></html>';

    const targetRecording: SessionRecording = { ...recording, sessionId: randomUUID(), targetBaseUrl: `${MOCK_BASE_URL}dashboard`, steps: [] };
    await sessionRecordingRepo.create(targetRecording);
    const requestedPaths: string[] = [];
    const overrides: Partial<SessionReplayRunLifecycleDeps> = {
      installRoutes: async (context) => {
        await context.route("**/*", (route) => {
          requestedPaths.push(new URL(route.request().url()).pathname);
          return route.fulfill({ contentType: "text/html", body: loginPage });
        });
      },
      loginCreds: {
        loginUrl: `${MOCK_BASE_URL}login`,
        email: "sam@example.com",
        password: "hunter2-secret",
        emailSelector: "#email",
        passwordSelector: "#password",
        submitSelector: "#go",
        timeoutMs: 2000,
      },
    };

    const run = await replayAgainst(loginPage, overrides, targetRecording.sessionId);

    expect(requestedPaths.filter((path) => path !== "/favicon.ico")).toEqual(["/login", "/home", "/dashboard"]);
    expect(run.authOutcome).toMatchObject({ method: "credentials", loginStatus: "authenticated" });
  }, 30_000);

  it("routes judge calls through the configured LLM runtime", async () => {
    const routedCounter = { calls: 0 };
    const llmRuntime: LlmRuntime = {
      status: () => Promise.reject(new Error("unused")),
      createRouted: () =>
        Promise.resolve({
          clientFactory: countingJudgeClient(routedCounter),
          pricing: {},
          judgeModels: { standard: "claude-sonnet-4-6", escalation: "claude-opus-4-8" },
        } as unknown as RoutedLlm),
    };
    const rawCallsBefore = counter.calls;

    await replayAgainst("<html><body><h1>Locations</h1><table><tr><td>routed</td></tr></table></body></html>", { llmRuntime });

    expect(routedCounter.calls).toBeGreaterThan(0);
    expect(counter.calls).toBe(rawCallsBefore);
  }, 30_000);
});
