import type { AnthropicLike } from "@silly-rabbit/engine";
import type { Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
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
import { hasPendingSafetyGate, openSafetyGate } from "../safetyGate.js";

const throwingJudge = (): AnthropicLike => ({
  messages: {
    create: () => {
      throw new Error("judge must not run");
    },
  },
});

function runWithStatus(status: Run["status"]): Run {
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

describe("POST /runs/:id/safety-confirm", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let runRepo: RunRepo;
  let cookie: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    runRepo = new RunRepo(connection.db);
    const deps: AppDeps = {
      runRepo,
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
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-safety-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-safety-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: throwingJudge,
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      corsOrigins: ["http://localhost:5173"],
      dashboardPassword: "test-password",
      sessionSecret: "test-session-secret",
      cookieSecure: false,
      cookieSameSite: "lax",
    };
    app = buildApp(deps);
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    cookie = login.cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  const post = (runId: string, payload: unknown, authenticated = true) =>
    app.inject({ method: "POST", url: `/runs/${runId}/safety-confirm`, payload: payload as object, headers: authenticated ? { cookie } : {} });

  it("requires the dashboard session like every other route", async () => {
    const response = await post(randomUUID(), { decision: "approve" }, false);
    expect(response.statusCode).toBe(401);
  });

  it.each([{}, { decision: "maybe" }, { decision: "approve", extra: true }, { decision: 1 }])("rejects the body %j with 400", async (body) => {
    const response = await post(randomUUID(), body);
    expect(response.statusCode).toBe(400);
  });

  it("returns 404 for an unknown run", async () => {
    expect((await post(randomUUID(), { decision: "approve" })).statusCode).toBe(404);
  });

  it.each(["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"] as const)("returns 409 for a run that is %s, not paused", async (status) => {
    const run = runWithStatus(status);
    await runRepo.create(run);
    const response = await post(run.id, { decision: "approve" });
    expect(response.statusCode).toBe(409);
    expect(response.json<{ error: string }>().error).toContain(status);
  });

  it("returns 409 with a stale-session message when the run is awaiting in the database but no live gate exists", async () => {
    const run = runWithStatus("AWAITING_SAFETY_CONFIRMATION");
    await runRepo.create(run);
    const response = await post(run.id, { decision: "approve" });
    expect(response.statusCode).toBe(409);
    expect(response.json<{ error: string }>().error).toMatch(/no longer live.*cancelled/);
  });

  it.each(["approve", "abort"] as const)("settles the live gate with %s and answers 202", async (decision) => {
    const run = runWithStatus("AWAITING_SAFETY_CONFIRMATION");
    await runRepo.create(run);
    const gate = openSafetyGate(run.id, 60_000);

    const response = await post(run.id, { decision });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ runId: run.id, decision });
    await expect(gate.outcome).resolves.toBe(decision);
    expect(hasPendingSafetyGate(run.id)).toBe(false);
  });

  it("accepts only the first answer; a repeated click gets 409 and cannot flip the decision", async () => {
    const run = runWithStatus("AWAITING_SAFETY_CONFIRMATION");
    await runRepo.create(run);
    const gate = openSafetyGate(run.id, 60_000);

    expect((await post(run.id, { decision: "abort" })).statusCode).toBe(202);
    expect((await post(run.id, { decision: "approve" })).statusCode).toBe(409);
    await expect(gate.outcome).resolves.toBe("abort");
  });
});
