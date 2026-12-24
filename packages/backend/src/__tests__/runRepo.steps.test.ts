import type { Run, RunStep } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { RunRepo } from "../repos/runRepo.js";

function makeRun(status: Run["status"]): Run {
  return {
    id: randomUUID(),
    charter: "smoke check: steps",
    mode: "smoke",
    targetBaseUrl: "http://mock.local",
    status,
    startedAt: new Date(),
    stepsUsed: 0,
    llmCallsUsed: 0,
    costUsd: 0,
  };
}

function makeStep(index: number): RunStep {
  return { index, url: `http://mock.local/${index}`, observedAt: new Date(), consoleErrorCount: 0, httpErrorCount: 0 };
}

describe("RunRepo.appendStep", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let runRepo: RunRepo;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    runRepo = new RunRepo(connection.db);
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  it("appends steps in order to a RUNNING run and keeps stepsUsed in step with them", async () => {
    const run = makeRun("RUNNING");
    await runRepo.create(run);

    await runRepo.appendStep(run.id, makeStep(0));
    await runRepo.appendStep(run.id, makeStep(1));

    const stored = await runRepo.get(run.id);
    expect(stored?.steps?.map((step) => step.index)).toEqual([0, 1]);
    expect(stored?.stepsUsed).toBe(2);
  });

  it("persists videoOffsetMs on a step and reads it back, leaving legacy steps without it untouched", async () => {
    const run = makeRun("RUNNING");
    await runRepo.create(run);
    await runRepo.appendStep(run.id, { ...makeStep(0), videoOffsetMs: 14_250 });
    await runRepo.appendStep(run.id, makeStep(1));

    const stored = await runRepo.get(run.id);

    expect(stored?.steps?.[0]?.videoOffsetMs).toBe(14_250);
    expect(stored?.steps?.[1]).not.toHaveProperty("videoOffsetMs");
  });

  it("ignores steps for a run that was cancelled or already finished", async () => {
    const cancelled = makeRun("RUNNING");
    await runRepo.create(cancelled);
    await runRepo.cancel(cancelled.id);

    await runRepo.appendStep(cancelled.id, makeStep(0));

    expect((await runRepo.get(cancelled.id))?.steps).toBeUndefined();
  });

  it("list() omits steps while get() returns them", async () => {
    const run = makeRun("RUNNING");
    await runRepo.create(run);
    await runRepo.appendStep(run.id, makeStep(0));

    const { runs } = await runRepo.list({ limit: 100, offset: 0 });

    expect(runs.find((candidate) => candidate.id === run.id)?.steps).toBeUndefined();
    expect((await runRepo.get(run.id))?.steps).toHaveLength(1);
  });

  it("markRunning moves PENDING to RUNNING but never overwrites a CANCELLED run", async () => {
    const pending = makeRun("PENDING");
    const cancelledBeforeStart = makeRun("PENDING");
    await runRepo.create(pending);
    await runRepo.create(cancelledBeforeStart);
    await runRepo.cancel(cancelledBeforeStart.id);

    await runRepo.markRunning(pending.id);
    await runRepo.markRunning(cancelledBeforeStart.id);

    expect((await runRepo.get(pending.id))?.status).toBe("RUNNING");
    expect((await runRepo.get(cancelledBeforeStart.id))?.status).toBe("CANCELLED");
  });
});
