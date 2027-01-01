import { createLlmRuntime, type AnthropicVisionLike } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import type { AgentTurn, Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../app.js";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { ActiveTargetProfileRepo } from "../repos/activeTargetProfileRepo.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FeatureDocumentRepo } from "../repos/featureDocumentRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { LearningRepo } from "../repos/learningRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TargetProfileRepo } from "../repos/targetProfileRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

const MOCK_BASE_URL = "http://mock.local";
const LOCATIONS_URL = `${MOCK_BASE_URL}/fleet/auth/platform/locations`;
const CLICK_LOCATIONS: AgentTurn = {
  reasoning: "open the locations list",
  actions: [{ kind: "click", target: { by: "role", role: "link", value: "Locations" } }],
};
const CLAIM_GOAL: AgentTurn = { reasoning: "done", goalReached: true };

function scriptedAnthropic(turns: AgentTurn[]): AnthropicVisionLike {
  return {
    messages: {
      create: (parameters) => {
        const locking = parameters.tool_choice?.name === "lock_success_criteria";
        const input = locking ? { textVisible: "Never shown" } : (turns.shift() ?? CLAIM_GOAL);
        return Promise.resolve({
          content: [{ type: "tool_use", name: parameters.tool_choice?.name ?? "", input }],
          usage: { input_tokens: 100, output_tokens: 10 },
        });
      },
    },
  };
}

async function waitForTerminal(runRepo: RunRepo, runId: string): Promise<Run> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const run = await runRepo.get(runId);
    if (run && ["COMPLETED", "FAILED", "CANCELLED"].includes(run.status)) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not finish`);
}

describe("allowedActions through POST /runs and POST /runs/from-config", { timeout: 30_000 }, () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let cookie: string;
  let deps: AppDeps;
  let runConfigDirectory: string;
  let turns: AgentTurn[];

  const injectAuthed = (options: InjectOptions): Promise<LightMyRequestResponse> => app.inject({ ...options, headers: { cookie } });

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    runConfigDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-allowed-config-"));
    turns = [];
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
      targetProfileRepo: new TargetProfileRepo(connection.db, "e".repeat(64)),
      activeTargetProfileRepo: new ActiveTargetProfileRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-allowed-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-allowed-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      runConfigDirectory,
      judgeClientFactory: () => ({
        messages: {
          create: () => {
            throw new Error("judge must not run");
          },
        },
      }),
      llmRuntime: createLlmRuntime({
        environment: { ANTHROPIC_API_KEY: "sk-ant-allowed-actions-secret" },
        anthropicClientFactory: () => scriptedAnthropic(turns),
      }),
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      corsOrigins: ["http://localhost:5173"],
      dashboardPassword: "test-password",
      sessionSecret: "test-session-secret",
      cookieSecure: false,
      cookieSameSite: "lax",
      agentActionTimeoutMs: 1500,
      installRoutes: (context) =>
        installMockTarget(context, "baseline", { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 7 } satisfies MockSeed),
    };
    app = buildApp(deps);
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    cookie = login.cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
    const head = `fileType: silly-rabbit/run/v1\nname: scoped\ntarget: ${MOCK_BASE_URL}\n`;
    await writeFile(
      join(runConfigDirectory, "scoped-agent.rabbit.yaml"),
      `${head}mode: agent\ncharters: [open the locations list]\nallowedActions:\n  targets:\n    - { role: button, name: "Save*" }\n`,
    );
    await writeFile(join(runConfigDirectory, "scoped-smoke.rabbit.yaml"), `${head}mode: smoke\nallowedActions:\n  kinds: [click]\n`);
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  async function startAgent(allowedActions?: object): Promise<Run> {
    const response = await injectAuthed({
      method: "POST",
      url: "/runs",
      payload: { mode: "agent", charter: "open the locations list", targetBaseUrl: MOCK_BASE_URL, ...(allowedActions ? { allowedActions } : {}) },
    });
    expect(response.statusCode).toBe(202);
    return waitForTerminal(deps.runRepo, response.json<{ runId: string }>().runId);
  }

  it("blocks an out-of-allowlist click, counts it in the agent summary, logs it on the run step and persists the allowlist", async () => {
    turns.splice(0, turns.length, CLICK_LOCATIONS, CLAIM_GOAL);
    const allowedActions = { targets: [{ role: "button", name: "Save*" }] };

    const run = await startAgent(allowedActions);

    expect(run.status).toBe("COMPLETED");
    expect(run.allowedActions).toEqual(allowedActions);
    expect(run.agent).toMatchObject({ actionsBlockedByScenario: 1, actionsExecuted: 0 });
    expect(run.steps?.[0]?.url).not.toContain("/locations");
    const blocked = run.steps?.[0]?.blockedActions ?? [];
    expect(blocked).toHaveLength(1);
    expect(blocked[0]?.kind).toBe("click");
    expect(blocked[0]?.description).toContain("Locations");
    expect(blocked[0]?.reason).toContain("allowed targets");
  });

  it("lets the same action through when the allowlist permits it, proving the block above came from the allowlist", async () => {
    turns.splice(0, turns.length, CLICK_LOCATIONS, CLAIM_GOAL);

    const run = await startAgent({ targets: [{ role: "link", name: "Locations" }], kinds: ["click"] });

    expect(run.agent).toMatchObject({ actionsBlockedByScenario: 0, actionsExecuted: 1 });
    expect(run.steps?.[0]?.url).toBe(LOCATIONS_URL);
    expect(run.steps?.[0]?.blockedActions).toBeUndefined();
  });

  it("blocks a whole action kind outside the allowlist", async () => {
    turns.splice(0, turns.length, CLICK_LOCATIONS, CLAIM_GOAL);

    const run = await startAgent({ kinds: ["navigate"] });

    expect(run.agent?.actionsBlockedByScenario).toBe(1);
    expect(run.steps?.[0]?.url).not.toContain("/locations");
  });

  it("leaves runs without an allowlist untouched", async () => {
    turns.splice(0, turns.length, CLICK_LOCATIONS, CLAIM_GOAL);
    const run = await startAgent();
    expect(run.allowedActions).toBeUndefined();
    expect(run.agent?.actionsBlockedByScenario).toBe(0);
  });

  it.each(["smoke", "charter"])("rejects allowedActions on a %s run with 400 and starts nothing", async (mode) => {
    const before = await connection.db.collection("runs").countDocuments();
    const response = await injectAuthed({
      method: "POST",
      url: "/runs",
      payload: { mode, charter: "x", targetBaseUrl: MOCK_BASE_URL, allowedActions: { kinds: ["click"] } },
    });

    expect(response.statusCode).toBe(400);
    expect(JSON.stringify(response.json())).toMatch(/allowedActions only applies to mode agent/);
    expect(await connection.db.collection("runs").countDocuments()).toBe(before);
  });

  it.each([
    ["an empty object", {}],
    ["an unknown kind", { kinds: ["teleport"] }],
    ["an unknown key", { kinds: ["click"], extra: 1 }],
    ["an empty target", { targets: [{}] }],
  ])("rejects %s with 400", async (_label, allowedActions) => {
    const response = await injectAuthed({
      method: "POST",
      url: "/runs",
      payload: { mode: "agent", charter: "x", targetBaseUrl: MOCK_BASE_URL, allowedActions },
    });
    expect(response.statusCode).toBe(400);
  });

  it("carries a run file's allowedActions into the started agent run", async () => {
    turns.splice(0, turns.length, CLICK_LOCATIONS, CLAIM_GOAL);

    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "scoped-agent" } });

    expect(response.statusCode).toBe(202);
    const run = await waitForTerminal(deps.runRepo, response.json<{ runs: Array<{ runId: string }> }>().runs[0]?.runId ?? "");
    expect(run.allowedActions).toEqual({ targets: [{ role: "button", name: "Save*" }] });
    expect(run.agent?.actionsBlockedByScenario).toBe(1);
  });

  it("rejects a run file that scopes a non-agent mode, reporting the file and starting nothing", async () => {
    const before = await connection.db.collection("runs").countDocuments();
    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "scoped-smoke" } });

    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toMatch(/scoped-smoke\.rabbit\.yaml.*allowedActions only applies to mode agent/);
    expect(await connection.db.collection("runs").countDocuments()).toBe(before);
  });
});
