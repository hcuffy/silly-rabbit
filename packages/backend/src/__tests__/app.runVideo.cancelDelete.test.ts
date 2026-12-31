import type { AnthropicLike } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import type { RunStatus } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../app.js";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { waitForInFlightRuns } from "../runConcurrency.js";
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

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called in smoke mode");
      },
    },
  };
}

describe("deleting a run that is still recording — real chromium, real Mongo, real files", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let sessionCookie: string;
  let videoDirectory: string;
  let deps: AppDeps;
  let targetProfileRepo: TargetProfileRepo;
  let pageRequested: Promise<void>;
  let notePageRequest: () => void;

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    videoDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-run-videos-"));
    targetProfileRepo = new TargetProfileRepo(connection.db, "e".repeat(64));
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
      targetProfileRepo,
      activeTargetProfileRepo: new ActiveTargetProfileRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-video-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-video-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      videoDirectory,
      judgeClientFactory: throwingJudgeClient,
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      corsOrigins: ["http://localhost:5173"],
      dashboardPassword: "test-password",
      sessionSecret: "test-session-secret",
      cookieSecure: false,
      cookieSameSite: "lax",
      installRoutes: async (context) => {
        await installMockTarget(context, "baseline", { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 7 } satisfies MockSeed);
        await context.route("**/*", async (route) => {
          notePageRequest();
          await new Promise((resolve) => setTimeout(resolve, 500));
          await route.fallback().catch(() => undefined);
        });
      },
    };
    app = buildApp(deps);
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = login.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  beforeEach(() => {
    pageRequested = new Promise((resolve) => {
      notePageRequest = resolve;
    });
  });

  async function waitForStatus(runId: string, status: RunStatus): Promise<void> {
    for (let attempt = 0; attempt < 600; attempt++) {
      const run = await deps.runRepo.get(runId);
      if (run?.status === status) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`run ${runId} did not become ${status} in time`);
  }

  async function startRecordingRun(): Promise<string> {
    const response = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", targetBaseUrl: MOCK_BASE_URL } });
    expect(response.statusCode).toBe(202);
    const { runId } = response.json<{ runId: string }>();
    await pageRequested;
    return runId;
  }

  async function expectNoTrace(runId: string): Promise<void> {
    await waitForInFlightRuns(10_000);
    expect(await deps.runRepo.get(runId)).toBeNull();
    expect((await readdir(videoDirectory)).filter((name) => name.startsWith(runId))).toEqual([]);
  }

  it("leaves no video behind when the running run is deleted", async () => {
    const runId = await startRecordingRun();

    const deleted = await injectAuthed({ method: "DELETE", url: `/runs/${runId}` });

    expect(deleted.statusCode).toBe(200);
    await expectNoTrace(runId);
  });

  it("leaves no video behind when delete arrives while a cancel is still saving it", async () => {
    const runId = await startRecordingRun();
    const cancelled = injectAuthed({ method: "POST", url: `/runs/${runId}/cancel` });
    await waitForStatus(runId, "CANCELLED");

    const deleted = await injectAuthed({ method: "DELETE", url: `/runs/${runId}` });
    await cancelled;

    expect(deleted.statusCode).toBe(200);
    await expectNoTrace(runId);
  });
});
