import type { AnthropicLike } from "@silly-rabbit/engine";
import type { AuthOutcome, Run } from "@silly-rabbit/shared";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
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
import { NavMapRepo } from "../repos/navMapRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TargetProfileRepo } from "../repos/targetProfileRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";
import { seedLoginState, startAuthTargetFixture, type AuthTargetFixture } from "./authTargetFixture.js";

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called by these tests");
      },
    },
  };
}

describe("active target profile → stored login is attached to HTTP-triggered runs and crawls", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let sessionCookie: string;
  let target: AuthTargetFixture;
  let storageStateDirectory: string;
  let runRepo: RunRepo;
  let profileId: string;

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  async function waitForRun(id: string): Promise<Run> {
    for (let attempt = 0; attempt < 400; attempt++) {
      const run = await runRepo.get(id);
      if (run && !["PENDING", "RUNNING"].includes(run.status)) {
        return run;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`run ${id} did not finish in time`);
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    target = await startAuthTargetFixture();
    storageStateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-stored-login-app-"));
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
      targetProfileRepo: new TargetProfileRepo(connection.db, "c".repeat(64)),
      activeTargetProfileRepo: new ActiveTargetProfileRepo(connection.db),
      navMapRepo: new NavMapRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-repro-sl-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-screenshot-sl-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: throwingJudgeClient,
      allowedDomains: [],
      productionUrlPatterns: [],
      corsOrigins: ["http://localhost:5173"],
      dashboardPassword: "test-password",
      sessionSecret: "test-session-secret",
      cookieSecure: false,
      cookieSameSite: "lax",
      storageStateDirectory,
    };
    app = buildApp(deps);

    const loginResponse = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = loginResponse.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");

    const created = await injectAuthed({
      method: "POST",
      url: "/target-profiles",
      payload: {
        name: "stored-login-profile",
        baseUrl: target.baseUrl,
        loginUrl: `${target.baseUrl}/login`,
        locationsPath: "/dashboard",
        allowedDomains: [target.host],
      },
    });
    profileId = created.json<{ id: string }>().id;
    await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/activate` });
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await target.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it("POST /runs with an active profile attaches its stored login and the run record carries authenticated", async () => {
    await seedLoginState(target, storageStateDirectory, profileId);

    const started = await injectAuthed({ method: "POST", url: "/runs", payload: { charter: "test the locations flow" } });
    expect(started.statusCode).toBe(202);
    const final = await waitForRun(started.json<{ runId: string }>().runId);

    expect(final.status).toBe("COMPLETED");
    expect(final.authOutcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });

    const fetched = await injectAuthed({ method: "GET", url: `/runs/${final.id}` });
    expect(fetched.json<Run & { authOutcome: AuthOutcome }>().authOutcome).toMatchObject({ loginStatus: "authenticated" });
  }, 30_000);

  it("once the session expires, POST /runs fails fast with expired rather than testing the login page", async () => {
    target.revokeSessions();

    const started = await injectAuthed({ method: "POST", url: "/runs", payload: { charter: "test the locations flow" } });
    const final = await waitForRun(started.json<{ runId: string }>().runId);

    expect(final.status).toBe("FAILED");
    expect(final.authOutcome).toMatchObject({ loginStatus: "expired", method: "storage_state" });
  }, 30_000);

  it("POST /nav-map/crawl answers 409 with the expired outcome when the stored login no longer works", async () => {
    const response = await injectAuthed({ method: "POST", url: "/nav-map/crawl", payload: { baseUrl: `${target.baseUrl}/dashboard` } });

    expect(response.statusCode).toBe(409);
    expect(response.json<{ authOutcome: AuthOutcome }>().authOutcome.loginStatus).toBe("expired");
  }, 30_000);
});
