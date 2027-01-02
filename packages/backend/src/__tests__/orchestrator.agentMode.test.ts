import { createLlmRuntime, type AnthropicVisionLike, type LlmRuntime } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import type { AgentEndStateExpectation, AgentTurn, Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { startRun, type OrchestratorDeps } from "../orchestrator.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { RunRepo } from "../repos/runRepo.js";

const MOCK_BASE_URL = "http://mock.local";
const ANTHROPIC_KEY = "sk-ant-integration-secret-key";
const XAI_KEY = "xai-integration-secret-key";

const CLICK_LOCATIONS: AgentTurn = {
  reasoning: "open the locations list",
  actions: [{ kind: "click", target: { by: "role", role: "link", value: "Locations" } }],
};
const GOAL_REACHED: AgentTurn = {
  reasoning: "the list is visible",
  goalReached: true,
};
const LOCATIONS_CRITERIA = { urlContains: "/locations", textVisible: "Main Warehouse" };
const GOAL_CLAIMED_WRONGLY: AgentTurn = { reasoning: "claiming success early", goalReached: true };

function seedFor(): MockSeed {
  return { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 7 };
}

interface ScriptedProvider {
  client: AnthropicVisionLike;
  models: string[];
}

function scriptedProvider(turns: AgentTurn[], criteria: AgentEndStateExpectation = LOCATIONS_CRITERIA): ScriptedProvider {
  const queue = [...turns];
  const models: string[] = [];
  return {
    models,
    client: {
      messages: {
        create: (parameters) => {
          models.push(parameters.model);
          if (parameters.tool_choice?.name === "lock_success_criteria") {
            return Promise.resolve({
              content: [{ type: "tool_use", name: "lock_success_criteria", input: criteria }],
              usage: { input_tokens: 1000, output_tokens: 100 },
            });
          }
          if (parameters.tool_choice?.name === "submit_turn") {
            const next = queue.shift();
            return Promise.resolve({
              content: [{ type: "tool_use", name: "submit_turn", input: next ?? GOAL_REACHED }],
              usage: { input_tokens: 1000, output_tokens: 100 },
            });
          }
          return Promise.resolve({
            content: [
              { type: "tool_use", name: "submit_verdict", input: { verdict: "INTENDED_CHANGE", severity: "LOW", reasoning: "ok", confidence: 0.9 } },
            ],
            usage: { input_tokens: 500, output_tokens: 50 },
          });
        },
      },
    },
  };
}

function chatCompletionFor(turn: AgentTurn): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: null, tool_calls: [{ function: { name: "submit_turn", arguments: JSON.stringify(turn) } }] } }],
      usage: { prompt_tokens: 800, completion_tokens: 80 },
    }),
    { status: 200 },
  );
}

function criteriaCompletion(): Response {
  const call = { name: "lock_success_criteria", arguments: JSON.stringify(LOCATIONS_CRITERIA) };
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: null, tool_calls: [{ function: call }] } }],
      usage: { prompt_tokens: 800, completion_tokens: 80 },
    }),
    { status: 200 },
  );
}

async function waitForTerminal(runRepo: RunRepo, runId: string): Promise<Run> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const run = await runRepo.get(runId);
    if (run && (run.status === "COMPLETED" || run.status === "FAILED")) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not reach a terminal state in time`);
}

describe("orchestrator — agent mode with cheapest-first multi-provider routing", { timeout: 20_000 }, () => {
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
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-agent-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-agent-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: () => {
        throw new Error("the legacy judge client must not be used when routing is configured");
      },
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      installRoutes: (context) => installMockTarget(context, "baseline", seedFor()),
    };
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  function depsWith(llmRuntime: LlmRuntime | undefined): OrchestratorDeps {
    return { ...baseDeps, llmRuntime };
  }

  it("navigates with the cheapest provider, verifies the end state with a script and records provider, model and tokens", async () => {
    const provider = scriptedProvider([CLICK_LOCATIONS, GOAL_REACHED]);
    const runtime = createLlmRuntime({ environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY }, anthropicClientFactory: () => provider.client });

    const started = await startRun(
      { charter: "open the locations list", mode: "agent", targetBaseUrl: MOCK_BASE_URL, routing: "auto" },
      depsWith(runtime),
    );
    const finished = await waitForTerminal(baseDeps.runRepo, started.id);

    expect(finished.status).toBe("COMPLETED");
    expect(finished.mode).toBe("agent");
    expect(finished.routing).toBe("auto");
    expect(provider.models).toEqual(["claude-haiku-4-5", "claude-haiku-4-5", "claude-haiku-4-5"]);
    expect(finished.agent).toMatchObject({
      turnsUsed: 2,
      actionsExecuted: 1,
      stopReason: "goal_reported",
      goalClaimed: true,
      endStateVerified: true,
    });
    expect(finished.llmCallsUsed).toBe(3);
    expect(finished.llmUsage?.entries).toEqual([
      expect.objectContaining({ providerId: "anthropic", model: "claude-haiku-4-5", calls: 3, inputTokens: 3000, outputTokens: 300 }),
    ]);
    expect(finished.llmUsage?.totalInputTokens).toBe(3000);
    expect(finished.costUsd).toBeCloseTo((3000 * 1 + 300 * 5) / 1_000_000, 8);
    expect(finished.steps?.map((step) => step.url)).toEqual([`${MOCK_BASE_URL}/fleet/auth/platform/locations`]);
    expect(JSON.stringify(finished)).not.toContain(ANTHROPIC_KEY);
  });

  it("flags a goal claim that the real page contradicts instead of trusting the agent's self-report", async () => {
    const provider = scriptedProvider([GOAL_CLAIMED_WRONGLY], { textVisible: "Order confirmed" });
    const runtime = createLlmRuntime({ environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY }, anthropicClientFactory: () => provider.client });

    const started = await startRun({ charter: "place an order", mode: "agent", targetBaseUrl: MOCK_BASE_URL }, depsWith(runtime));
    const finished = await waitForTerminal(baseDeps.runRepo, started.id);

    expect(finished.status).toBe("COMPLETED");
    expect(finished.agent).toMatchObject({ goalClaimed: true, endStateVerified: false });
    expect(finished.agent?.verificationNotes.join(" ")).toContain("Order confirmed");
  });

  it("routes to xAI when it is the cheapest configured provider and never calls the unused provider", async () => {
    const anthropic = scriptedProvider([]);
    const fetchImplementation = vi
      .fn()
      .mockResolvedValueOnce(criteriaCompletion())
      .mockResolvedValueOnce(chatCompletionFor(CLICK_LOCATIONS))
      .mockResolvedValueOnce(chatCompletionFor(GOAL_REACHED));
    const runtime = createLlmRuntime({
      environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY, XAI_API_KEY: XAI_KEY },
      anthropicClientFactory: () => anthropic.client,
      fetchImplementation,
    });

    const started = await startRun({ charter: "open the locations list", mode: "agent", targetBaseUrl: MOCK_BASE_URL }, depsWith(runtime));
    const finished = await waitForTerminal(baseDeps.runRepo, started.id);

    expect(finished.status).toBe("COMPLETED");
    expect(anthropic.models).toEqual([]);
    expect(finished.llmUsage?.entries).toEqual([expect.objectContaining({ providerId: "xai", model: "grok-4-fast", calls: 3 })]);
    const firstRequest = fetchImplementation.mock.calls[0] as [string, RequestInit];
    expect(firstRequest[0]).toBe("https://api.x.ai/v1/chat/completions");
    expect(JSON.stringify(finished)).not.toContain(XAI_KEY);
  });

  it("honours an explicit provider preference over the cheapest one", async () => {
    const anthropic = scriptedProvider([CLICK_LOCATIONS, GOAL_REACHED]);
    const fetchImplementation = vi.fn();
    const runtime = createLlmRuntime({
      environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY, XAI_API_KEY: XAI_KEY },
      anthropicClientFactory: () => anthropic.client,
      fetchImplementation,
    });

    const started = await startRun(
      { charter: "open the locations list", mode: "agent", targetBaseUrl: MOCK_BASE_URL, routing: "anthropic" },
      depsWith(runtime),
    );
    const finished = await waitForTerminal(baseDeps.runRepo, started.id);

    expect(finished.routing).toBe("anthropic");
    expect(finished.llmUsage?.routing).toBe("anthropic");
    expect(finished.llmUsage?.entries.map((entry) => entry.providerId)).toEqual(["anthropic"]);
    expect(fetchImplementation).not.toHaveBeenCalled();
  });

  it("fails an agent run with a clear message when no provider is configured, without leaking anything", async () => {
    const runtime = createLlmRuntime({ environment: {}, anthropicClientFactory: () => scriptedProvider([]).client });
    const started = await startRun({ charter: "x", mode: "agent", targetBaseUrl: MOCK_BASE_URL }, depsWith(runtime));
    const finished = await waitForTerminal(baseDeps.runRepo, started.id);

    expect(finished.status).toBe("FAILED");
    expect(finished.error).toContain("No LLM provider is configured");
  });

  it("fails an agent run when the server has no LLM routing at all", async () => {
    const started = await startRun({ charter: "x", mode: "agent", targetBaseUrl: MOCK_BASE_URL }, depsWith(undefined));
    const finished = await waitForTerminal(baseDeps.runRepo, started.id);
    expect(finished.status).toBe("FAILED");
  });

  it("stops at the hard turn cap even when the model never reports the goal", async () => {
    const provider = scriptedProvider(Array.from({ length: 10 }, () => CLICK_LOCATIONS));
    const runtime = createLlmRuntime({ environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY }, anthropicClientFactory: () => provider.client });

    const started = await startRun(
      { charter: "loop forever", mode: "agent", targetBaseUrl: MOCK_BASE_URL },
      { ...depsWith(runtime), maxAgentTurns: 3, agentActionTimeoutMs: 400 },
    );
    const finished = await waitForTerminal(baseDeps.runRepo, started.id);

    expect(finished.status).toBe("COMPLETED");
    expect(finished.agent).toMatchObject({ stopReason: expect.stringMatching(/turn_cap|stuck/) as unknown, endStateVerified: false });
    expect(finished.agent?.turnsUsed).toBeLessThanOrEqual(3);
    expect(provider.models.length).toBeLessThanOrEqual(4);
  });

  it("stops the agent when the run's LLM-call budget is spent and does not exceed it", async () => {
    const provider = scriptedProvider(Array.from({ length: 10 }, () => CLICK_LOCATIONS));
    const runtime = createLlmRuntime({ environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY }, anthropicClientFactory: () => provider.client });

    const started = await startRun(
      { charter: "loop", mode: "agent", targetBaseUrl: MOCK_BASE_URL, budget: { maxLlmCalls: 2 } },
      { ...depsWith(runtime), agentActionTimeoutMs: 400 },
    );
    const finished = await waitForTerminal(baseDeps.runRepo, started.id);

    expect(finished.agent?.stopReason).toBe("budget_exhausted");
    expect(finished.llmCallsUsed).toBeLessThanOrEqual(2);
    expect(provider.models.length).toBeLessThanOrEqual(2);
  });

  it("a smoke run with routing configured makes no LLM calls and records an empty usage summary", async () => {
    const provider = scriptedProvider([]);
    const runtime = createLlmRuntime({ environment: { ANTHROPIC_API_KEY: ANTHROPIC_KEY }, anthropicClientFactory: () => provider.client });
    const started = await startRun({ charter: "smoke check: mock", mode: "smoke", targetBaseUrl: MOCK_BASE_URL }, depsWith(runtime));
    const finished = await waitForTerminal(baseDeps.runRepo, started.id);

    expect(finished.status).toBe("COMPLETED");
    expect(finished.llmUsage).toMatchObject({ entries: [], totalInputTokens: 0, totalOutputTokens: 0 });
    expect(provider.models).toEqual([]);
  });
});
