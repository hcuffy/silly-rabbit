import type { Run, SessionReplayRun } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { RunRepo } from "../repos/runRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";
import { failStaleRuns, STALE_RUN_ERROR } from "../staleRuns.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: randomUUID(),
    charter: "test the locations flow",
    mode: "charter",
    targetBaseUrl: "http://mock.local",
    status: "RUNNING",
    startedAt: new Date(),
    stepsUsed: 0,
    llmCallsUsed: 0,
    costUsd: 0,
    ...overrides,
  };
}

function makeReplayRun(): SessionReplayRun {
  return {
    id: randomUUID(),
    sessionId: randomUUID(),
    replayMode: "live",
    status: "RUNNING",
    startedAt: new Date(),
    summary: { stepsExecuted: 0, stepsDrifted: 0, stepsErrored: 0 },
    llmCallsUsed: 0,
    costUsd: 0,
  };
}

describe("run terminal statuses", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let runRepo: RunRepo;
  let sessionReplayRunRepo: SessionReplayRunRepo;
  let testRunRepo: TestRunRepo;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    runRepo = new RunRepo(connection.db);
    sessionReplayRunRepo = new SessionReplayRunRepo(connection.db);
    testRunRepo = new TestRunRepo(connection.db);
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  it("never overwrites CANCELLED with COMPLETED, but still records the video", async () => {
    const run = makeRun();
    await runRepo.create(run);
    await runRepo.cancel(run.id);

    await runRepo.updateStatus(run.id, { status: "COMPLETED" });
    await runRepo.updateStatus(run.id, { hasVideo: true });

    expect(await runRepo.get(run.id)).toMatchObject({ status: "CANCELLED", hasVideo: true });
  });

  it("never overwrites a CANCELLED session replay with COMPLETED", async () => {
    const run = makeReplayRun();
    await sessionReplayRunRepo.create(run);
    await sessionReplayRunRepo.cancel(run.id);

    await sessionReplayRunRepo.update(run.id, { status: "COMPLETED" });

    expect((await sessionReplayRunRepo.get(run.id))?.status).toBe("CANCELLED");
  });

  it("fails runs left active by a previous process", async () => {
    const run = makeRun();
    const replayRun = makeReplayRun();
    await runRepo.create(run);
    await sessionReplayRunRepo.create(replayRun);

    await failStaleRuns({ runRepo, sessionReplayRunRepo, testRunRepo });

    expect(await runRepo.get(run.id)).toMatchObject({ status: "FAILED", error: STALE_RUN_ERROR });
    expect(await sessionReplayRunRepo.get(replayRun.id)).toMatchObject({ status: "FAILED", error: STALE_RUN_ERROR });
  });

  it("fails a test run left running under a cancelled parent", async () => {
    const run = makeRun();
    await runRepo.create(run);
    await runRepo.cancel(run.id);
    const testRunId = randomUUID();
    await testRunRepo.create({
      id: testRunId,
      featureId: "locations",
      runId: run.id,
      research: {
        featureId: "locations",
        sectionUrl: "http://mock.local/",
        sectionHeading: "Locations",
        detectedLanguage: "en",
        entityFields: [],
        ariaSnapshotMasked: "",
        elements: [],
        capturedAt: new Date(),
      },
      testPlan: [],
      checkOutcomes: [],
      findingIds: [],
      startedAt: new Date(),
      status: "RUNNING",
    });

    await failStaleRuns({ runRepo, sessionReplayRunRepo, testRunRepo });

    expect((await testRunRepo.get(testRunId))?.status).toBe("FAILED");
  });

  it("leaves a run owned by another live process alone", async () => {
    const run = makeRun();
    await runRepo.create(run);
    await connection.db
      .collection<{ _id: string }>("runs")
      .updateOne({ _id: run.id }, { $set: { ownerProcess: { host: hostname(), pid: process.ppid } } });

    await failStaleRuns({ runRepo, sessionReplayRunRepo, testRunRepo });

    expect((await runRepo.get(run.id))?.status).toBe("RUNNING");
  });
});
