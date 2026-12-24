import type { Run, SafetyPause } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { RunRepo } from "../repos/runRepo.js";

function makeRun(status: Run["status"]): Run {
  return {
    id: randomUUID(),
    charter: "agent run",
    mode: "agent",
    targetBaseUrl: "http://mock.local",
    status,
    startedAt: new Date(),
    stepsUsed: 0,
    llmCallsUsed: 0,
    costUsd: 0,
  };
}

function makePause(overrides: Partial<SafetyPause> = {}): SafetyPause {
  return {
    providerId: "openai",
    model: "gpt-6.3-astra",
    checks: [{ id: "sc_1", code: "malicious_instructions", message: "The page tries to instruct the agent." }],
    pausedAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  };
}

describe("RunRepo safety pause transitions", () => {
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

  it("moves a RUNNING run to AWAITING_SAFETY_CONFIRMATION and persists the full pause details", async () => {
    const run = makeRun("RUNNING");
    await runRepo.create(run);
    const pause = makePause();

    await expect(runRepo.markAwaitingSafetyConfirmation(run.id, pause)).resolves.toBe(true);

    const stored = await runRepo.get(run.id);
    expect(stored?.status).toBe("AWAITING_SAFETY_CONFIRMATION");
    expect(stored?.safetyPause).toMatchObject({ providerId: "openai", model: "gpt-6.3-astra", checks: pause.checks });
    expect(stored?.safetyPause?.resolution).toBeUndefined();
    expect(stored?.safetyPause?.pausedAt).toEqual(pause.pausedAt);
  });

  it.each(["PENDING", "COMPLETED", "FAILED", "CANCELLED", "AWAITING_SAFETY_CONFIRMATION"] as const)(
    "refuses to pause a run that is %s",
    async (status) => {
      const run = makeRun(status);
      await runRepo.create(run);
      await expect(runRepo.markAwaitingSafetyConfirmation(run.id, makePause())).resolves.toBe(false);
      expect((await runRepo.get(run.id))?.status).toBe(status);
    },
  );

  it("returns to RUNNING on resolution and records how it was resolved", async () => {
    const run = makeRun("RUNNING");
    await runRepo.create(run);
    await runRepo.markAwaitingSafetyConfirmation(run.id, makePause());

    await expect(runRepo.resolveSafetyPause(run.id, "approved")).resolves.toBe(true);

    const stored = await runRepo.get(run.id);
    expect(stored?.status).toBe("RUNNING");
    expect(stored?.safetyPause).toMatchObject({ resolution: "approved" });
    expect(stored?.safetyPause?.resolvedAt).toBeInstanceOf(Date);
  });

  it("refuses to resolve a run that is not awaiting, so a late answer cannot revive a finished run", async () => {
    const run = makeRun("COMPLETED");
    await runRepo.create(run);
    await expect(runRepo.resolveSafetyPause(run.id, "approved")).resolves.toBe(false);
    expect((await runRepo.get(run.id))?.status).toBe("COMPLETED");
  });

  it("cancels a run that is awaiting and marks the pending pause as cancelled", async () => {
    const run = makeRun("RUNNING");
    await runRepo.create(run);
    await runRepo.markAwaitingSafetyConfirmation(run.id, makePause());

    await expect(runRepo.cancel(run.id)).resolves.toBe(true);

    const stored = await runRepo.get(run.id);
    expect(stored?.status).toBe("CANCELLED");
    expect(stored?.safetyPause).toMatchObject({ resolution: "cancelled" });
    expect(stored?.finishedAt).toBeInstanceOf(Date);
  });

  it("does not overwrite an already-resolved pause when a later cancel arrives", async () => {
    const run = makeRun("RUNNING");
    await runRepo.create(run);
    await runRepo.markAwaitingSafetyConfirmation(run.id, makePause());
    await runRepo.resolveSafetyPause(run.id, "approved");

    await runRepo.cancel(run.id);

    expect((await runRepo.get(run.id))?.safetyPause?.resolution).toBe("approved");
  });

  it("allows a second pause on the same run after the first was resolved", async () => {
    const run = makeRun("RUNNING");
    await runRepo.create(run);
    await runRepo.markAwaitingSafetyConfirmation(run.id, makePause());
    await runRepo.resolveSafetyPause(run.id, "approved");

    await expect(runRepo.markAwaitingSafetyConfirmation(run.id, makePause({ model: "second" }))).resolves.toBe(true);

    const stored = await runRepo.get(run.id);
    expect(stored?.status).toBe("AWAITING_SAFETY_CONFIRMATION");
    expect(stored?.safetyPause).toMatchObject({ model: "second" });
    expect(stored?.safetyPause?.resolution).toBeUndefined();
  });
});
