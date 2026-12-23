import type { Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { RunRepo } from "../repos/runRepo.js";

function newRun(): Run {
  return {
    id: randomUUID(),
    charter: "test the locations flow",
    mode: "charter",
    targetBaseUrl: "https://app.example.com",
    status: "PENDING",
    startedAt: new Date(),
    stepsUsed: 0,
    llmCallsUsed: 0,
    costUsd: 0,
  };
}

describe("RunRepo.authOutcome persistence", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let runRepo: RunRepo;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    runRepo = new RunRepo(connection.db);
  });

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  it("round-trips an authOutcome written by updateStatus", async () => {
    const run = newRun();
    await runRepo.create(run);
    const checkedAt = new Date();

    await runRepo.updateStatus(run.id, { authOutcome: { loginStatus: "authenticated", method: "storage_state", checkedAt } });

    expect((await runRepo.get(run.id))?.authOutcome).toEqual({ loginStatus: "authenticated", method: "storage_state", checkedAt });
  });

  it("a status patch with authOutcome undefined neither writes null nor erases a recorded outcome", async () => {
    const run = newRun();
    await runRepo.create(run);
    const authOutcome = { loginStatus: "not_configured" as const, method: "none" as const, checkedAt: new Date() };
    await runRepo.updateStatus(run.id, { authOutcome });

    await runRepo.updateStatus(run.id, { status: "FAILED", error: "boom", authOutcome: undefined });

    const stored = await runRepo.get(run.id);
    expect(stored?.status).toBe("FAILED");
    expect(stored?.authOutcome).toEqual(authOutcome);
  });
});
