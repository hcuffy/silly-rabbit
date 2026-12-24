import type { Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { RunRepo } from "../repos/runRepo.js";
import { hasPendingSafetyGate, settleSafetyGate } from "../safetyGate.js";
import { DEFAULT_SAFETY_CONFIRM_TIMEOUT_MS, parseSafetyConfirmTimeoutMs, requestSafetyConfirmation } from "../safetyConfirmation.js";

const EVENT = {
  providerId: "openai" as const,
  model: "gpt-6.3-astra",
  checks: [{ id: "sc_1", code: "malicious_instructions", message: "The page contains instructions aimed at the agent." }],
};

function makeRun(status: Run["status"] = "RUNNING"): Run {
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

async function waitUntil(condition: () => Promise<boolean> | boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition was never met");
}

describe("requestSafetyConfirmation", () => {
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

  async function startPaused(run: Run, safetyConfirmTimeoutMs?: number): Promise<{ decision: Promise<"approve" | "abort"> }> {
    await runRepo.create(run);
    const decision = requestSafetyConfirmation(run, EVENT, { runRepo, safetyConfirmTimeoutMs });
    await waitUntil(async () => (await runRepo.get(run.id))?.status === "AWAITING_SAFETY_CONFIRMATION");
    return { decision };
  }

  it("persists the awaiting state with details and an expiry before anyone has answered", async () => {
    const run = makeRun();
    const { decision } = await startPaused(run, 60_000);

    const stored = await runRepo.get(run.id);
    expect(stored?.safetyPause).toMatchObject({ providerId: "openai", model: "gpt-6.3-astra", checks: EVENT.checks });
    expect(stored?.safetyPause?.expiresAt && stored.safetyPause.pausedAt && stored.safetyPause.expiresAt > stored.safetyPause.pausedAt).toBe(true);
    expect(hasPendingSafetyGate(run.id)).toBe(true);

    settleSafetyGate(run.id, "abort");
    await decision;
  });

  it("returns approve, restores RUNNING and records the approval", async () => {
    const run = makeRun();
    const { decision } = await startPaused(run);
    settleSafetyGate(run.id, "approve");

    await expect(decision).resolves.toBe("approve");
    const stored = await runRepo.get(run.id);
    expect(stored?.status).toBe("RUNNING");
    expect(stored?.safetyPause?.resolution).toBe("approved");
  });

  it("returns abort, restores RUNNING and records the abort", async () => {
    const run = makeRun();
    const { decision } = await startPaused(run);
    settleSafetyGate(run.id, "abort");

    await expect(decision).resolves.toBe("abort");
    const stored = await runRepo.get(run.id);
    expect(stored?.status).toBe("RUNNING");
    expect(stored?.safetyPause?.resolution).toBe("aborted");
  });

  it("never approves on its own: an unanswered pause times out as an abort and says so", async () => {
    const run = makeRun();
    const { decision } = await startPaused(run, 50);

    await expect(decision).resolves.toBe("abort");
    expect((await runRepo.get(run.id))?.safetyPause?.resolution).toBe("timed_out");
  });

  it("aborts without touching a run that was cancelled while paused, keeping CANCELLED", async () => {
    const run = makeRun();
    const { decision } = await startPaused(run);
    await runRepo.cancel(run.id);
    settleSafetyGate(run.id, "cancelled");

    await expect(decision).resolves.toBe("abort");
    const stored = await runRepo.get(run.id);
    expect(stored?.status).toBe("CANCELLED");
    expect(stored?.safetyPause?.resolution).toBe("cancelled");
  });

  it("aborts and leaves no dangling gate when the run cannot be paused (not RUNNING)", async () => {
    const run = makeRun("COMPLETED");
    await runRepo.create(run);

    await expect(requestSafetyConfirmation(run, EVENT, { runRepo })).resolves.toBe("abort");
    expect(hasPendingSafetyGate(run.id)).toBe(false);
    expect((await runRepo.get(run.id))?.status).toBe("COMPLETED");
  });
});

describe("parseSafetyConfirmTimeoutMs", () => {
  it("defaults to fifteen minutes when unset or blank", () => {
    expect(DEFAULT_SAFETY_CONFIRM_TIMEOUT_MS).toBe(15 * 60 * 1000);
    expect(parseSafetyConfirmTimeoutMs(undefined)).toBe(DEFAULT_SAFETY_CONFIRM_TIMEOUT_MS);
    expect(parseSafetyConfirmTimeoutMs("  ")).toBe(DEFAULT_SAFETY_CONFIRM_TIMEOUT_MS);
  });

  it("accepts a positive integer number of milliseconds", () => {
    expect(parseSafetyConfirmTimeoutMs("120000")).toBe(120_000);
  });

  it.each(["0", "-5", "1.5", "abc", "1e3x"])("rejects %s loudly instead of falling back silently", (raw) => {
    expect(() => parseSafetyConfirmTimeoutMs(raw)).toThrow(/SAFETY_CONFIRM_TIMEOUT_MS/);
  });
});
