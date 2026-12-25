import type { AnthropicLike } from "@silly-rabbit/engine";
import type { StorageStateMetadata } from "@silly-rabbit/shared";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { buildApp, type AppDeps } from "../app.js";
import { closeMongo, connectMongo } from "../db/connection.js";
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
import { startAuthTargetFixture, type AuthTargetFixture } from "./authTargetFixture.js";

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called by these tests");
      },
    },
  };
}

export interface CaptureResponseBody {
  captureId: string;
  status: string;
  metadata?: StorageStateMetadata;
}

export interface LoginStateHarness {
  target: AuthTargetFixture;
  storageStateDirectory: string;
  targetProfileRepo: TargetProfileRepo;
  app: FastifyInstance;
  injectAuthed: (options: InjectOptions) => Promise<LightMyRequestResponse>;
  createProfile: (overrides?: Record<string, unknown>) => Promise<string>;
  captureAndConfirm: (profileId: string) => Promise<LightMyRequestResponse>;
  close: () => Promise<void>;
}

export async function startLoginStateHarness(): Promise<LoginStateHarness> {
  const mongod = await MongoMemoryServer.create();
  const connection = await connectMongo(mongod.getUri());
  const target = await startAuthTargetFixture();
  const storageStateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-login-state-routes-"));

  const targetProfileRepo = new TargetProfileRepo(connection.db, "c".repeat(64));
  const deps: AppDeps = {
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
    reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-repro-ls-")),
    screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-screenshot-ls-")),
    screenshotStorageCapBytes: 1_000_000_000,
    judgeClientFactory: throwingJudgeClient,
    allowedDomains: [target.host],
    productionUrlPatterns: [],
    corsOrigins: ["http://localhost:5173"],
    dashboardPassword: "test-password",
    sessionSecret: "test-session-secret",
    cookieSecure: false,
    cookieSameSite: "lax",
    storageStateDirectory,
    loginCaptureHeadless: true,
  };
  const app = buildApp(deps);

  const loginResponse = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
  const sessionCookie = loginResponse.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  async function createProfile(overrides: Record<string, unknown> = {}): Promise<string> {
    const response = await injectAuthed({
      method: "POST",
      url: "/target-profiles",
      payload: {
        name: `profile-${Math.random()}`,
        baseUrl: `${target.baseUrl}/dashboard`,
        loginUrl: `${target.baseUrl}/sso`,
        allowedDomains: [target.host],
        ...overrides,
      },
    });
    return response.json<{ id: string }>().id;
  }

  async function captureAndConfirm(profileId: string): Promise<LightMyRequestResponse> {
    const started = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    const { captureId } = started.json<CaptureResponseBody>();
    return injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture/${captureId}/confirm` });
  }

  async function close(): Promise<void> {
    await app.close();
    await target.close();
    await closeMongo(connection);
    await mongod.stop();
  }

  return { target, storageStateDirectory, targetProfileRepo, app, injectAuthed, createProfile, captureAndConfirm, close };
}
