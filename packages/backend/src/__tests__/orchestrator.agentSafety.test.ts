import { createLlmRuntime, type AnthropicVisionLike } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import type { AgentTurn, Run, RunStatus } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { cancelRun, startRun, type OrchestratorDeps } from "../orchestrator.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { hasPendingSafetyGate, settleSafetyGate } from "../safetyGate.js";

const MOCK_BASE_URL = "http://mock.local";
const OPENAI_KEY = "sk-openai-integration-secret";

const GOAL_REACHED: AgentTurn = {
  reasoning: "the list is visible",
  goalReached: true,
};
const CLICK_LOCATIONS: AgentTurn = {
  reasoning: "open the locations list",
  actions: [{ kind: "click", target: { by: "role", role: "link", value: "Locations" } }],
};

const SAFETY_CHECKS = [{ id: "sc_1", code: "malicious_instructions", message: "The page contains instructions aimed at the agent." }];

function completionFor(turn: AgentTurn): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: null, tool_calls: [{ function: { name: "submit_turn", arguments: JSON.stringify(turn) } }] } }],
      usage: { prompt_tokens: 800, completion_tokens: 80 },
    }),
    { status: 200 },
  );
}

function criteriaCompletion(): Response {
  const call = { name: "lock_success_criteria", arguments: JSON.stringify({ urlContains: "/locations", textVisible: "Main Warehouse" }) };
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: null, tool_calls: [{ function: call }] } }],
      usage: { prompt_tokens: 800, completion_tokens: 80 },
    }),
    { status: 200 },
  );
}

function safetyCheckResponse(): Response {
  return new Response(JSON.stringify({ pending_safety_checks: SAFETY_CHECKS }), { status: 200 });
}

const unusedAnthropic = (): AnthropicVisionLike => ({
  messages: {
    create: () => {
      throw new Error("anthropic must not be used");
    },
  },
});

async function waitForStatus(runRepo: RunRepo, runId: string, statuses: RunStatus[]): Promise<Run> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const run = await runRepo.get(runId);
    if (run && statuses.includes(run.status)) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`run ${runId} never reached ${statuses.join("/")}`);
}

describe("orchestrator — provider safety checks in agent mode", { timeout: 30_000 }, () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let baseDeps: OrchestratorDeps;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    baseDeps = {
      runRepo: new RunRepo(connection.db),
      findingRepo: new FindingRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      appMapRepo: new AppMapRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-safety-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-safety-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: () => {
        throw new Error("legacy judge must not be used");
      },
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      installRoutes: (context) =>
        installMockTarget(context, "baseline", { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 7 } satisfies MockSeed),
    };
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  function deps(fetchImplementation: typeof fetch, extra: Partial<OrchestratorDeps> = {}): OrchestratorDeps {
    const llmRuntime = createLlmRuntime({
      environment: { OPENAI_API_KEY: OPENAI_KEY },
      anthropicClientFactory: unusedAnthropic,
      fetchImplementation,
    });
    return { ...baseDeps, llmRuntime, ...extra };
  }

  const startAgent = (orchestratorDeps: OrchestratorDeps) =>
    startRun({ charter: "open the locations list", mode: "agent", targetBaseUrl: MOCK_BASE_URL, routing: "openai" }, orchestratorDeps);

  it("pauses into AWAITING_SAFETY_CONFIRMATION with the provider's details, and continues with acknowledged ids after approval", async () => {
    const fetchImplementation = vi
      .fn()
      .mockResolvedValueOnce(safetyCheckResponse())
      .mockResolvedValueOnce(criteriaCompletion())
      .mockResolvedValueOnce(completionFor(CLICK_LOCATIONS))
      .mockResolvedValueOnce(completionFor(GOAL_REACHED));
    const started = await startAgent(deps(fetchImplementation));

    const paused = await waitForStatus(baseDeps.runRepo, started.id, ["AWAITING_SAFETY_CONFIRMATION", "COMPLETED", "FAILED"]);
    expect(paused.status).toBe("AWAITING_SAFETY_CONFIRMATION");
    expect(paused.safetyPause).toMatchObject({ providerId: "openai", checks: SAFETY_CHECKS });
    expect(paused.safetyPause?.resolution).toBeUndefined();
    expect(hasPendingSafetyGate(started.id)).toBe(true);
    expect(fetchImplementation).toHaveBeenCalledTimes(1);

    expect(settleSafetyGate(started.id, "approve")).toBe(true);
    const finished = await waitForStatus(baseDeps.runRepo, started.id, ["COMPLETED", "FAILED"]);

    expect(finished.status).toBe("COMPLETED");
    expect(finished.agent).toMatchObject({ stopReason: "goal_reported", endStateVerified: true, safetyChecksRaised: 1 });
    expect(finished.safetyPause?.resolution).toBe("approved");
    const retryBody = JSON.parse((fetchImplementation.mock.calls[1] as [string, RequestInit])[1].body as string) as Record<string, unknown>;
    expect(retryBody.acknowledged_safety_checks).toEqual([{ id: "sc_1" }]);
    const firstBody = JSON.parse((fetchImplementation.mock.calls[0] as [string, RequestInit])[1].body as string) as Record<string, unknown>;
    expect(firstBody).not.toHaveProperty("acknowledged_safety_checks");
    expect(JSON.stringify(finished)).not.toContain(OPENAI_KEY);
  });

  it("ends cleanly with safety_check_aborted and no further provider calls when the human aborts", async () => {
    const fetchImplementation = vi.fn().mockResolvedValueOnce(safetyCheckResponse()).mockResolvedValue(completionFor(GOAL_REACHED));
    const started = await startAgent(deps(fetchImplementation));
    await waitForStatus(baseDeps.runRepo, started.id, ["AWAITING_SAFETY_CONFIRMATION"]);

    settleSafetyGate(started.id, "abort");
    const finished = await waitForStatus(baseDeps.runRepo, started.id, ["COMPLETED", "FAILED"]);

    expect(finished.status).toBe("COMPLETED");
    expect(finished.agent).toMatchObject({
      stopReason: "safety_check_aborted",
      goalClaimed: false,
      endStateVerified: false,
      actionsExecuted: 0,
      safetyChecksRaised: 1,
    });
    expect(finished.safetyPause?.resolution).toBe("aborted");
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
  });

  it("times out as an abort instead of waiting forever, and records the timeout", async () => {
    const fetchImplementation = vi.fn().mockResolvedValueOnce(safetyCheckResponse()).mockResolvedValue(completionFor(GOAL_REACHED));
    const started = await startAgent(deps(fetchImplementation, { safetyConfirmTimeoutMs: 150 }));

    const finished = await waitForStatus(baseDeps.runRepo, started.id, ["COMPLETED", "FAILED"]);

    expect(finished.agent?.stopReason).toBe("safety_check_aborted");
    expect(finished.safetyPause?.resolution).toBe("timed_out");
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
  });

  it("stays CANCELLED when the run is cancelled while paused, and never resumes the agent", async () => {
    const fetchImplementation = vi.fn().mockResolvedValueOnce(safetyCheckResponse()).mockResolvedValue(completionFor(GOAL_REACHED));
    const orchestratorDeps = deps(fetchImplementation);
    const started = await startAgent(orchestratorDeps);
    await waitForStatus(baseDeps.runRepo, started.id, ["AWAITING_SAFETY_CONFIRMATION"]);

    await expect(cancelRun(started.id, orchestratorDeps)).resolves.toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 600));

    const final = await baseDeps.runRepo.get(started.id);
    expect(final?.status).toBe("CANCELLED");
    expect(final?.safetyPause?.resolution).toBe("cancelled");
    expect(hasPendingSafetyGate(started.id)).toBe(false);
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
  });
});
