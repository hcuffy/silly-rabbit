import type { AnthropicLike } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import type { Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, symlink, writeFile } from "node:fs/promises";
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

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called in this test");
      },
    },
  };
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

describe("Fastify app — run mode on POST /runs and *.rabbit.yaml run files on POST /runs/from-config", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let sessionCookie: string;
  let runConfigDirectory: string;
  let deps: AppDeps;

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  async function buildAuthedApp(overrides: Partial<AppDeps>): Promise<void> {
    app = buildApp({ ...deps, ...overrides });
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = login.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    runConfigDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-run-config-"));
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
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-runmode-app-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-runmode-app-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: throwingJudgeClient,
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
    await buildAuthedApp({ runConfigDirectory });
    await writeFile(
      join(runConfigDirectory, "quick.rabbit.yaml"),
      `fileType: silly-rabbit/run/v1\nname: quick\nmode: smoke\ntarget: ${MOCK_BASE_URL}\nbudget: { maxLlmCalls: 2 }\n`,
    );
    await writeFile(
      join(runConfigDirectory, "locations.rabbit.yaml"),
      `fileType: silly-rabbit/run/v1\nname: locations\nmode: charter\ntarget: ${MOCK_BASE_URL}\n` +
        "charters: [test the locations flow, test the locations flow again]\n",
    );
    await writeFile(join(runConfigDirectory, "broken.rabbit.yaml"), "fileType: silly-rabbit/run/v1\nname: broken\nmode: charter\n");
    await writeFile(join(runConfigDirectory, "no-target.rabbit.yaml"), "fileType: silly-rabbit/run/v1\nname: no-target\nmode: smoke\n");
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it("POST /runs with mode smoke needs no charter, echoes the mode and persists a smoke run", async () => {
    const response = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", targetBaseUrl: MOCK_BASE_URL } });

    expect(response.statusCode).toBe(202);
    const body = response.json<{ runId: string; mode: string }>();
    expect(body.mode).toBe("smoke");
    expect(await waitForTerminal(deps.runRepo, body.runId)).toMatchObject({ status: "COMPLETED", mode: "smoke", stepsUsed: 1 });
  });

  it("POST /runs without mode keeps the legacy contract: charter is required and the run is a charter run", async () => {
    const missingCharter = await injectAuthed({ method: "POST", url: "/runs", payload: { targetBaseUrl: MOCK_BASE_URL } });
    expect(missingCharter.statusCode).toBe(400);

    const legacy = await injectAuthed({
      method: "POST",
      url: "/runs",
      payload: { charter: "test the locations flow", targetBaseUrl: MOCK_BASE_URL },
    });
    expect(legacy.statusCode).toBe(202);
    const { runId } = legacy.json<{ runId: string }>();
    expect(await waitForTerminal(deps.runRepo, runId)).toMatchObject({ status: "COMPLETED", mode: "charter" });
  });

  it.each([
    ["an unknown mode", { mode: "explore", charter: "x", targetBaseUrl: MOCK_BASE_URL }],
    ["a wildcard include route", { mode: "smoke", routes: { include: ["/a/*"] }, targetBaseUrl: MOCK_BASE_URL }],
    ["a zero budget", { mode: "smoke", budget: { maxLlmCalls: 0 }, targetBaseUrl: MOCK_BASE_URL }],
    ["an unknown budget key", { mode: "smoke", budget: { maxEverything: 1 }, targetBaseUrl: MOCK_BASE_URL }],
  ])("POST /runs rejects %s with a structured 400", async (_label, payload) => {
    const response = await injectAuthed({ method: "POST", url: "/runs", payload });

    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toBe("invalid request body");
  });

  it("POST /runs accepts a free-text charter that never mentions locations", async () => {
    const response = await injectAuthed({
      method: "POST",
      url: "/runs",
      payload: { charter: "test the billing flow", targetBaseUrl: MOCK_BASE_URL },
    });

    expect(response.statusCode).toBe(202);
    expect((await waitForTerminal(deps.runRepo, response.json<{ runId: string }>().runId)).status).toBe("COMPLETED");
  });

  it("POST /runs/from-config starts a smoke run from <name>.rabbit.yaml", async () => {
    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "quick" } });

    expect(response.statusCode).toBe(202);
    const { runs } = response.json<{ runs: Array<{ runId: string; charter: string }> }>();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.charter).toBe("smoke check: quick");
    expect(await waitForTerminal(deps.runRepo, runs[0]?.runId ?? "")).toMatchObject({
      status: "COMPLETED",
      mode: "smoke",
      targetBaseUrl: MOCK_BASE_URL,
    });
  });

  it("POST /runs/from-config starts one charter run per charter", async () => {
    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "locations" } });

    expect(response.statusCode).toBe(202);
    const { runs } = response.json<{ runs: Array<{ runId: string; charter: string }> }>();
    expect(runs.map((run) => run.charter)).toEqual(["test the locations flow", "test the locations flow again"]);
    for (const run of runs) {
      expect(await waitForTerminal(deps.runRepo, run.runId)).toMatchObject({ status: "COMPLETED", mode: "charter" });
    }
  });

  it("POST /runs/from-config reports schema errors with file, line and column and starts nothing", async () => {
    const before = await connection.db.collection("runs").countDocuments();

    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "broken" } });

    expect(response.statusCode).toBe(400);
    const body = response.json<{ error: string; details: Array<{ line: number; column: number; message: string }> }>();
    expect(body.error).toMatch(/broken\.rabbit\.yaml:\d+:\d+: missing required field "charters"/);
    expect(body.details[0]).toMatchObject({ message: 'missing required field "charters" for mode charter' });
    expect(await connection.db.collection("runs").countDocuments()).toBe(before);
  });

  it("POST /runs/from-config refuses a run file that names no target when no profile is active", async () => {
    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "no-target" } });

    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toMatch(/no target/);
  });

  it.each(["../quick", "a/b", "/etc/passwd", "..", ".hidden"])(
    "POST /runs/from-config rejects the name %j as an invalid run file name without leaving the directory",
    async (config) => {
      const before = await connection.db.collection("runs").countDocuments();

      const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config } });

      expect(response.statusCode).toBe(400);
      expect(response.json<{ error: string }>().error).toContain("invalid run file name");
      expect(await connection.db.collection("runs").countDocuments()).toBe(before);
    },
  );

  it("POST /runs/from-config reports an unknown run file as not found", async () => {
    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "missing" } });

    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toBe("run file not found: missing.rabbit.yaml");
  });

  it("POST /runs/from-config never echoes the server's directory path in its errors", async () => {
    const missing = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "missing" } });
    const broken = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "broken" } });

    expect(JSON.stringify([missing.json(), broken.json()])).not.toContain(runConfigDirectory);
  });

  it("POST /runs/from-config refuses a symlink inside the directory that points outside it", async () => {
    const outside = await mkdtemp(join(tmpdir(), "silly-rabbit-run-config-outside-"));
    await writeFile(join(outside, "secret.rabbit.yaml"), `fileType: silly-rabbit/run/v1\nname: secret\nmode: smoke\ntarget: ${MOCK_BASE_URL}\n`);
    await symlink(join(outside, "secret.rabbit.yaml"), join(runConfigDirectory, "linked.rabbit.yaml"));
    const before = await connection.db.collection("runs").countDocuments();

    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "linked" } });

    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toContain("resolves outside the run file directory");
    expect(await connection.db.collection("runs").countDocuments()).toBe(before);
  });

  it("POST /runs/from-config is disabled until a run file directory is configured, and still requires auth", async () => {
    await app.close();
    await buildAuthedApp({ runConfigDirectory: undefined });

    const disabled = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "quick" } });
    const anonymous = await app.inject({ method: "POST", url: "/runs/from-config", payload: { config: "quick" } });

    expect(disabled.statusCode).toBe(404);
    expect(anonymous.statusCode).toBe(401);
  });
});
