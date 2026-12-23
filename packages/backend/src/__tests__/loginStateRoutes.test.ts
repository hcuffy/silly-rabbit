import type { AnthropicLike } from "@silly-rabbit/engine";
import type { AuthOutcome, StorageStateMetadata } from "@silly-rabbit/shared";
import { access, mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../app.js";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { closeAllLoginCaptures } from "../loginCaptureRegistry.js";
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

interface CaptureResponseBody {
  captureId: string;
  status: string;
  metadata?: StorageStateMetadata;
}

describe("login-state routes — interactive capture, verify, delete", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let sessionCookie: string;
  let target: AuthTargetFixture;
  let storageStateDirectory: string;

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

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    target = await startAuthTargetFixture();
    storageStateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-login-state-routes-"));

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
      targetProfileRepo: new TargetProfileRepo(connection.db, "c".repeat(64)),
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
    app = buildApp(deps);

    const loginResponse = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = loginResponse.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  }, 30_000);

  afterEach(async () => {
    await closeAllLoginCaptures();
  });

  afterAll(async () => {
    await app.close();
    await target.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it("requires the dashboard session like every other route", async () => {
    const response = await app.inject({ method: "GET", url: `/target-profiles/${crypto.randomUUID()}/login-state` });
    expect(response.statusCode).toBe(401);
  });

  it("404s for a profile that does not exist, on every route", async () => {
    const missing = crypto.randomUUID();
    const calls: InjectOptions[] = [
      { method: "GET", url: `/target-profiles/${missing}/login-state` },
      { method: "DELETE", url: `/target-profiles/${missing}/login-state` },
      { method: "POST", url: `/target-profiles/${missing}/login-state/verify` },
      { method: "POST", url: `/target-profiles/${missing}/login-state/capture` },
    ];
    for (const call of calls) {
      expect((await injectAuthed(call)).statusCode).toBe(404);
    }
  });

  it("reports not configured when no login has been captured", async () => {
    const profileId = await createProfile();

    const response = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ configured: false, metadata: null });
  });

  it("capture → confirm persists the login with 0600 permissions, records origin metadata, and never returns a cookie value", async () => {
    const profileId = await createProfile();

    const started = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    expect(started.statusCode).toBe(202);
    const { captureId, status } = started.json<CaptureResponseBody>();
    expect(status).toBe("AWAITING_LOGIN");

    const polled = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state/capture/${captureId}` });
    expect(polled.json<CaptureResponseBody>().status).toBe("AWAITING_LOGIN");

    const confirmed = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture/${captureId}/confirm` });
    expect(confirmed.statusCode).toBe(200);
    const body = confirmed.json<CaptureResponseBody>();
    expect(body.status).toBe("SAVED");
    expect(body.metadata).toMatchObject({
      profileId,
      targetOrigin: target.baseUrl,
      capturedFromOrigin: target.baseUrl,
      cookieCount: 1,
      localStorageOrigins: [target.baseUrl],
    });

    const filePath = join(storageStateDirectory, `${profileId}.json`);
    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    const file = JSON.parse(await readFile(filePath, "utf8")) as { storageState: { cookies: { value: string }[] } };
    const cookieValue = file.storageState.cookies[0]?.value ?? "";
    expect(cookieValue.length).toBeGreaterThan(8);

    const state = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state` });
    expect(state.json()).toMatchObject({ configured: true });
    for (const response of [started, polled, confirmed, state]) {
      expect(response.body).not.toContain(cookieValue);
      expect(response.body).not.toContain("local-storage-token");
    }
  }, 30_000);

  it("a second capture while one is open is a 409; cancelling frees it and a cancelled capture cannot be confirmed", async () => {
    const profileId = await createProfile();
    const first = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    const { captureId } = first.json<CaptureResponseBody>();

    const second = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    expect(second.statusCode).toBe(409);

    const cancelled = await injectAuthed({ method: "DELETE", url: `/target-profiles/${profileId}/login-state/capture/${captureId}` });
    expect(cancelled.statusCode).toBe(204);
    const confirmAfterCancel = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture/${captureId}/confirm` });
    expect(confirmAfterCancel.statusCode).toBe(409);
    await expect(access(join(storageStateDirectory, `${profileId}.json`))).rejects.toThrow();

    const retry = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    expect(retry.statusCode).toBe(202);
  }, 30_000);

  it("two simultaneous capture requests for one profile open exactly one browser: one 202, one 409", async () => {
    const profileId = await createProfile();
    const start = (): Promise<LightMyRequestResponse> => injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });

    const responses = await Promise.all([start(), start()]);

    expect(responses.map((response) => response.statusCode).sort()).toEqual([202, 409]);
  }, 30_000);

  it("a capture that fails to launch frees the profile for a retry", async () => {
    const profileId = await createProfile({ loginUrl: "http://127.0.0.1:1/unreachable", allowedDomains: ["127.0.0.1:1"] });
    const failed = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    expect(failed.statusCode).toBe(500);

    await injectAuthed({
      method: "PUT",
      url: `/target-profiles/${profileId}`,
      payload: { loginUrl: `${target.baseUrl}/sso`, allowedDomains: [target.host] },
    });
    const retry = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });

    expect(retry.statusCode).toBe(202);
  }, 30_000);

  it("confirming an unknown capture id is a 404", async () => {
    const profileId = await createProfile();

    const response = await injectAuthed({
      method: "POST",
      url: `/target-profiles/${profileId}/login-state/capture/${crypto.randomUUID()}/confirm`,
    });

    expect(response.statusCode).toBe(404);
  });

  it("refuses to open a capture window on a login URL outside the profile's allowed domains", async () => {
    const profileId = await createProfile({ loginUrl: "https://idp.example.com/login" });

    const response = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });

    expect(response.statusCode).toBe(403);
  });

  it("verify: no stored login → not_configured; stored login → authenticated; after the session dies → expired", async () => {
    const profileId = await createProfile();

    const none = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/verify` });
    expect(none.json<AuthOutcome>()).toMatchObject({ loginStatus: "not_configured", method: "none" });

    await captureAndConfirm(profileId);
    const valid = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/verify` });
    expect(valid.statusCode).toBe(200);
    expect(valid.json<AuthOutcome>()).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });

    target.revokeSessions();
    const expired = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/verify` });
    expect(expired.statusCode).toBe(200);
    expect(expired.json<AuthOutcome>()).toMatchObject({ loginStatus: "expired", method: "storage_state" });
  }, 60_000);

  it("DELETE removes the stored login", async () => {
    const profileId = await createProfile();
    await captureAndConfirm(profileId);

    const response = await injectAuthed({ method: "DELETE", url: `/target-profiles/${profileId}/login-state` });

    expect(response.statusCode).toBe(204);
    await expect(access(join(storageStateDirectory, `${profileId}.json`))).rejects.toThrow();
    const state = await injectAuthed({ method: "GET", url: `/target-profiles/${profileId}/login-state` });
    expect(state.json()).toEqual({ configured: false, metadata: null });
  }, 30_000);

  it("deleting the target profile also deletes its stored login", async () => {
    const profileId = await createProfile();
    await captureAndConfirm(profileId);
    await expect(access(join(storageStateDirectory, `${profileId}.json`))).resolves.toBeUndefined();

    const response = await injectAuthed({ method: "DELETE", url: `/target-profiles/${profileId}` });

    expect(response.statusCode).toBe(204);
    await expect(access(join(storageStateDirectory, `${profileId}.json`))).rejects.toThrow();
  }, 30_000);
});
