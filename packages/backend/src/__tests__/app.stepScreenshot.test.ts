import type { AnthropicLike } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import type { Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../app.js";
import { deleteRunCascade } from "../cascadeDelete.js";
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
import { stepScreenshotDirectory } from "../stepScreenshotStore.js";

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

describe("step screenshots — real chromium, real Mongo, real files", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let cookie: string;
  let deps: AppDeps;

  function get(url: string): Promise<LightMyRequestResponse> {
    return app.inject({ method: "GET", url, headers: { cookie } });
  }

  async function startSmokeRun(): Promise<Run> {
    const response = await app.inject({
      method: "POST",
      url: "/runs",
      headers: { cookie },
      payload: { mode: "smoke", targetBaseUrl: MOCK_BASE_URL, recordVideo: false },
    });
    const { runId } = response.json<{ runId: string }>();
    for (let attempt = 0; attempt < 400; attempt++) {
      const run = await deps.runRepo.get(runId);
      if (run && (run.status === "COMPLETED" || run.status === "FAILED")) {
        return run;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`run ${runId} did not finish`);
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
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-step-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-step-screenshots-")),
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
    app = buildApp(deps);
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    cookie = login.cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it("flags the step and serves its JPEG with hardened headers", async () => {
    const run = await startSmokeRun();
    expect(run.steps?.[0]?.hasScreenshot).toBe(true);

    const response = await get(`/runs/${run.id}/steps/0/screenshot`);

    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      "content-type": "image/jpeg",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    });
    expect([...response.rawPayload.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });

  it("requires a session", async () => {
    const run = await startSmokeRun();

    const response = await app.inject({ method: "GET", url: `/runs/${run.id}/steps/0/screenshot` });

    expect(response.statusCode).toBe(401);
  });

  it("rejects ids and indexes that are not a UUID and an integer", async () => {
    const run = await startSmokeRun();

    for (const url of [
      "/runs/..%2F..%2Fetc/steps/0/screenshot",
      `/runs/${run.id}/steps/..%2F0/screenshot`,
      `/runs/${run.id}/steps/-1/screenshot`,
      `/runs/${run.id}/steps/1.5/screenshot`,
    ]) {
      expect((await get(url)).statusCode).toBe(400);
    }
  });

  it("answers 404 for an unknown run, an unknown step, a missing file and a symlink escaping the directory", async () => {
    const run = await startSmokeRun();
    const path = join(stepScreenshotDirectory(deps.screenshotDirectory), `${run.id}-0.jpg`);

    expect((await get(`/runs/${randomUUID()}/steps/0/screenshot`)).statusCode).toBe(404);
    expect((await get(`/runs/${run.id}/steps/99/screenshot`)).statusCode).toBe(404);

    await rm(path);
    expect((await get(`/runs/${run.id}/steps/0/screenshot`)).statusCode).toBe(404);

    const outside = join(await mkdtemp(join(tmpdir(), "silly-rabbit-step-outside-")), "secret.jpg");
    await writeFile(outside, "secret");
    await symlink(outside, path);
    expect((await get(`/runs/${run.id}/steps/0/screenshot`)).statusCode).toBe(404);
  });

  it("deletes a run's screenshots with the run and keeps other runs' screenshots", async () => {
    const run = await startSmokeRun();
    const other = await startSmokeRun();

    await deleteRunCascade(run.id, deps);

    const names = await readdir(stepScreenshotDirectory(deps.screenshotDirectory));
    expect(names.filter((name) => name.startsWith(run.id))).toEqual([]);
    expect(names).toContain(`${other.id}-0.jpg`);
  });
});
