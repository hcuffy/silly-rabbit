import type { AnthropicLike } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import type { Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { startRun, type OrchestratorDeps } from "../orchestrator.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { RunRepo } from "../repos/runRepo.js";

const MOCK_BASE_URL = "http://mock.local";
const LOCATIONS_PATH = "/fleet/auth/platform/locations";

function seedFor(): MockSeed {
  return { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 7 };
}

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

describe("orchestrator — run mode flows from startRun through to execution and persistence", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let deps: OrchestratorDeps;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    deps = {
      runRepo: new RunRepo(connection.db),
      findingRepo: new FindingRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      appMapRepo: new AppMapRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-runmode-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-runmode-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: throwingJudgeClient,
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      installRoutes: (context) => installMockTarget(context, "baseline", seedFor()),
    };
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  it("a smoke run is persisted as smoke, visits only the root, learns no baselines and makes no LLM calls", async () => {
    const started = await startRun({ charter: "smoke check: mock", mode: "smoke", targetBaseUrl: MOCK_BASE_URL }, deps);
    expect(started.mode).toBe("smoke");

    const finished = await waitForTerminal(deps.runRepo, started.id);

    expect(finished).toMatchObject({ status: "COMPLETED", mode: "smoke", stepsUsed: 1, llmCallsUsed: 0 });
    expect(await connection.db.collection("baselines").countDocuments({ runId: started.id })).toBe(0);
  });

  it("a charter run (explicit or defaulted) is persisted as charter; the first one learns the locations baseline", async () => {
    await connection.db.collection("baselines").deleteMany({});
    const defaulted = await startRun({ charter: "test the locations flow", targetBaseUrl: MOCK_BASE_URL }, deps);
    expect(defaulted.mode).toBe("charter");
    expect(await waitForTerminal(deps.runRepo, defaulted.id)).toMatchObject({ status: "COMPLETED", mode: "charter" });
    expect(await connection.db.collection("baselines").countDocuments({ runId: defaulted.id })).toBe(1);

    const explicit = await startRun({ charter: "test the locations flow", mode: "charter", targetBaseUrl: MOCK_BASE_URL }, deps);
    expect(explicit.mode).toBe("charter");
    expect(await waitForTerminal(deps.runRepo, explicit.id)).toMatchObject({ status: "COMPLETED", mode: "charter" });
  });

  it("smoke mode with a charter the scripted explorer cannot interpret still completes (charter text no longer gates execution)", async () => {
    const started = await startRun({ charter: "smoke check: nothing relevant", mode: "smoke", targetBaseUrl: MOCK_BASE_URL }, deps);

    expect((await waitForTerminal(deps.runRepo, started.id)).status).toBe("COMPLETED");
  });

  it("the same unreadable charter in charter mode FAILS, proving mode controls execution", async () => {
    const started = await startRun({ charter: "smoke check: nothing relevant", mode: "charter", targetBaseUrl: MOCK_BASE_URL }, deps);

    const finished = await waitForTerminal(deps.runRepo, started.id);
    expect(finished.status).toBe("FAILED");
    expect(finished.error).toContain("charter-scripted only");
  });

  it("routes.include widens a smoke run and routes.exclude removes a route again", async () => {
    const widened = await startRun(
      { charter: "smoke check: widened", mode: "smoke", routes: { include: [LOCATIONS_PATH] }, targetBaseUrl: MOCK_BASE_URL },
      deps,
    );
    const narrowed = await startRun(
      {
        charter: "smoke check: narrowed",
        mode: "smoke",
        routes: { include: [LOCATIONS_PATH], exclude: [LOCATIONS_PATH] },
        targetBaseUrl: MOCK_BASE_URL,
      },
      deps,
    );

    expect((await waitForTerminal(deps.runRepo, widened.id)).stepsUsed).toBe(2);
    expect((await waitForTerminal(deps.runRepo, narrowed.id)).stepsUsed).toBe(1);
  });

  it("a per-run maxSteps budget can lower the operator's cap, but cannot raise it", async () => {
    const routes = { include: [LOCATIONS_PATH] };

    const lowered = await startRun(
      { charter: "smoke check: lowered", mode: "smoke", routes, budget: { maxSteps: 1 }, targetBaseUrl: MOCK_BASE_URL },
      { ...deps, maxSteps: 10 },
    );
    const notRaised = await startRun(
      { charter: "smoke check: not raised", mode: "smoke", routes, budget: { maxSteps: 50 }, targetBaseUrl: MOCK_BASE_URL },
      { ...deps, maxSteps: 1 },
    );

    expect((await waitForTerminal(deps.runRepo, lowered.id)).stepsUsed).toBe(1);
    expect((await waitForTerminal(deps.runRepo, notRaised.id)).stepsUsed).toBe(1);
  });

  it("a legacy run document stored without a mode field reads back as charter and keeps its mode through status updates", async () => {
    const legacyId = randomUUID();
    await connection.db.collection("runs").insertOne({
      _id: legacyId as never,
      charter: "test the locations flow",
      targetBaseUrl: MOCK_BASE_URL,
      status: "RUNNING",
      startedAt: new Date(),
      stepsUsed: 0,
      llmCallsUsed: 0,
      costUsd: 0,
    });
    expect((await deps.runRepo.get(legacyId))?.mode).toBe("charter");

    const smoke = await startRun({ charter: "smoke check: keep mode", mode: "smoke", targetBaseUrl: MOCK_BASE_URL }, deps);
    await waitForTerminal(deps.runRepo, smoke.id);
    await deps.runRepo.updateStatus(smoke.id, { stepsUsed: 9 });

    expect(await deps.runRepo.get(smoke.id)).toMatchObject({ mode: "smoke", stepsUsed: 9 });
  });
});
