import { createLlmRuntime, type AnthropicLike, type LlmRuntime } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import type { ProvidersStatus, Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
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
import { FindingRepo } from "../repos/findingRepo.js";
import { LearningRepo } from "../repos/learningRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

const MOCK_BASE_URL = "http://mock.local";
const ANTHROPIC_KEY = "sk-ant-route-secret-key-123";
const OPENAI_KEY = "sk-openai-route-secret-key-456";

function inertAnthropicClient(): AnthropicLike {
  return { messages: { create: () => Promise.reject(new Error("not expected to be called in this test")) } };
}

async function waitForTerminal(runRepo: RunRepo, runId: string): Promise<Run> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const run = await runRepo.get(runId);
    if (run && (run.status === "COMPLETED" || run.status === "FAILED")) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not reach a terminal state in time`);
}

describe("Fastify app — GET /providers/status and routing on POST /runs", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let deps: AppDeps;
  let app: FastifyInstance;
  let sessionCookie: string;

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  async function buildAuthedApp(llmRuntime: LlmRuntime | undefined): Promise<void> {
    app = buildApp({ ...deps, llmRuntime });
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = login.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  }

  function runtimeWith(environment: NodeJS.ProcessEnv): LlmRuntime {
    return createLlmRuntime({ environment, anthropicClientFactory: inertAnthropicClient });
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
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-routing-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-routing-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: inertAnthropicClient,
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      corsOrigins: ["http://localhost:5173"],
      dashboardPassword: "test-password",
      sessionSecret: "test-session-secret",
      cookieSecure: false,
      cookieSameSite: "lax",
      installRoutes: (context) =>
        installMockTarget(context, "baseline", { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 7 } satisfies MockSeed),
    };
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it("requires a session like every other route", async () => {
    await buildAuthedApp(runtimeWith({}));
    const response = await app.inject({ method: "GET", url: "/providers/status" });
    expect(response.statusCode).toBe(401);
  });

  it("reports configured provider ids, tiers and the cheapest default pick without any key material", async () => {
    await buildAuthedApp(runtimeWith({ ANTHROPIC_API_KEY: ANTHROPIC_KEY, OPENAI_API_KEY: OPENAI_KEY }));
    const response = await injectAuthed({ method: "GET", url: "/providers/status" });

    expect(response.statusCode).toBe(200);
    const status = response.json<ProvidersStatus>();
    expect(status.configuredProviderIds).toEqual(["anthropic", "openai"]);
    expect(status.availableTiers).toEqual(["fast", "standard", "judge"]);
    expect(status.recommendedDefault).toEqual({ providerId: "openai", model: "gpt-5-mini", tier: "fast" });
    expect(status.providers.find((provider) => provider.id === "xai")).toMatchObject({ configured: false });
    expect(response.body).not.toContain(ANTHROPIC_KEY);
    expect(response.body).not.toContain(OPENAI_KEY);
  });

  it("reports an empty status when routing is not wired into the server", async () => {
    await buildAuthedApp(undefined);
    const response = await injectAuthed({ method: "GET", url: "/providers/status" });
    expect(response.json<ProvidersStatus>()).toEqual({
      providers: [],
      configuredProviderIds: [],
      availableTiers: [],
      recommendedDefault: null,
      videoJudgeReady: false,
    });
  });

  it("rejects a routing preference for a provider that is not configured", async () => {
    await buildAuthedApp(runtimeWith({ ANTHROPIC_API_KEY: ANTHROPIC_KEY }));
    const response = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", routing: "xai", targetBaseUrl: MOCK_BASE_URL } });
    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toContain('provider "xai" is not configured');
  });

  it("rejects an unknown routing value with a structured 400", async () => {
    await buildAuthedApp(runtimeWith({ ANTHROPIC_API_KEY: ANTHROPIC_KEY }));
    const response = await injectAuthed({
      method: "POST",
      url: "/runs",
      payload: { mode: "smoke", routing: "gemini", targetBaseUrl: MOCK_BASE_URL },
    });
    expect(response.statusCode).toBe(400);
  });

  it("rejects agent mode up front when no provider is configured, and when the server has no routing", async () => {
    await buildAuthedApp(runtimeWith({}));
    const none = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "agent", charter: "x", targetBaseUrl: MOCK_BASE_URL } });
    expect(none.statusCode).toBe(400);
    expect(none.json<{ error: string }>().error).toContain("at least one configured LLM provider");

    await buildAuthedApp(undefined);
    const unwired = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "agent", charter: "x", targetBaseUrl: MOCK_BASE_URL } });
    expect(unwired.statusCode).toBe(400);
  });

  it("requires a charter for agent mode", async () => {
    await buildAuthedApp(runtimeWith({ ANTHROPIC_API_KEY: ANTHROPIC_KEY }));
    const response = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "agent", targetBaseUrl: MOCK_BASE_URL } });
    expect(response.statusCode).toBe(400);
  });

  it("accepts a valid routing preference and persists it on the run", async () => {
    await buildAuthedApp(runtimeWith({ ANTHROPIC_API_KEY: ANTHROPIC_KEY }));
    const response = await injectAuthed({
      method: "POST",
      url: "/runs",
      payload: { mode: "smoke", routing: "anthropic", targetBaseUrl: MOCK_BASE_URL },
    });
    expect(response.statusCode).toBe(202);
    const { runId } = response.json<{ runId: string }>();
    const finished = await waitForTerminal(deps.runRepo, runId);
    expect(finished).toMatchObject({ status: "COMPLETED", routing: "anthropic" });
    expect(finished.llmUsage?.routing).toBe("anthropic");

    const detail = await injectAuthed({ method: "GET", url: `/runs/${runId}` });
    expect(detail.body).not.toContain(ANTHROPIC_KEY);
  });

  it("rejects a run file that asks for agent mode when no provider is configured", async () => {
    const runConfigDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-routing-config-"));
    await writeFile(
      join(runConfigDirectory, "agent.rabbit.yaml"),
      `fileType: silly-rabbit/run/v1\nname: agent\nmode: agent\ntarget: ${MOCK_BASE_URL}\ncharters: [open the list]\n`,
    );
    app = buildApp({ ...deps, runConfigDirectory, llmRuntime: runtimeWith({}) });
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = login.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");

    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "agent" } });
    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toContain("at least one configured LLM provider");
  });
});
