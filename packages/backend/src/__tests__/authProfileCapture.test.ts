import type { AnthropicLike } from "@silly-rabbit/engine";
import type { AuthProfileCaptureView, AuthProfileList } from "@silly-rabbit/shared";
import { access, mkdtemp, readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../app.js";
import { readAuthProfileStorageState, resolveAuthProfilePath } from "../authProfileStore.js";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { closeAllLoginCaptures } from "../loginCaptureRegistry.js";
import { applyQuickLaunchOptions, type QuickLaunchDeps } from "../quickLaunchResolution.js";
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

const PRODUCTION_LIKE_HOST = "prod-like.example";

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called by these tests");
      },
    },
  };
}

describe("auth profile capture — Capture Login produces a named auth profile", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let sessionCookie: string;
  let target: AuthTargetFixture;
  let storageStateDirectory: string;

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  function startCapture(name: string, targetUrl: string = `${target.baseUrl}/sso`, overwrite?: boolean): Promise<LightMyRequestResponse> {
    return injectAuthed({ method: "POST", url: "/auth-profiles/capture", payload: { name, targetUrl, overwrite } });
  }

  async function captureAndConfirm(name: string, overwrite?: boolean): Promise<LightMyRequestResponse> {
    const started = await startCapture(name, undefined, overwrite);
    const { captureId } = started.json<AuthProfileCaptureView>();
    return injectAuthed({ method: "POST", url: `/auth-profiles/${name}/capture/${captureId}/confirm` });
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    target = await startAuthTargetFixture();
    storageStateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-auth-profile-capture-"));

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
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-repro-apc-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-screenshot-apc-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: throwingJudgeClient,
      allowedDomains: [target.host, PRODUCTION_LIKE_HOST],
      productionUrlPatterns: [/prod-like/],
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

  it("requires the dashboard session on every capture route", async () => {
    const captureId = crypto.randomUUID();
    const calls: InjectOptions[] = [
      { method: "POST", url: "/auth-profiles/capture", payload: { name: "work", targetUrl: target.baseUrl } },
      { method: "GET", url: `/auth-profiles/work/capture/${captureId}` },
      { method: "POST", url: `/auth-profiles/work/capture/${captureId}/confirm` },
      { method: "DELETE", url: `/auth-profiles/work/capture/${captureId}` },
    ];
    for (const call of calls) {
      expect((await app.inject(call)).statusCode).toBe(401);
    }
  });

  it("capture → confirm creates a listed, owner-only auth profile that quick launch can use, never echoing cookie contents", async () => {
    const started = await startCapture("captured-login");
    expect(started.statusCode).toBe(202);
    const startedView = started.json<AuthProfileCaptureView>();
    expect(startedView).toMatchObject({ name: "captured-login", status: "AWAITING_LOGIN", loginUrl: `${target.baseUrl}/sso` });

    const polled = await injectAuthed({ method: "GET", url: `/auth-profiles/captured-login/capture/${startedView.captureId}` });
    expect(polled.json<AuthProfileCaptureView>().status).toBe("AWAITING_LOGIN");

    const confirmed = await injectAuthed({ method: "POST", url: `/auth-profiles/captured-login/capture/${startedView.captureId}/confirm` });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json<AuthProfileCaptureView>()).toMatchObject({ name: "captured-login", status: "SAVED" });

    const filePath = join(storageStateDirectory, "captured-login.json");
    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(await readFile(filePath, "utf8")) as { cookies: { value: string }[] };
    const cookieValue = saved.cookies[0]?.value ?? "";
    expect(cookieValue.length).toBeGreaterThan(8);

    const listed = await injectAuthed({ method: "GET", url: "/auth-profiles" });
    expect(listed.json<AuthProfileList>().names).toContain("captured-login");
    for (const response of [started, polled, confirmed, listed]) {
      expect(response.body).not.toContain(cookieValue);
      expect(response.body).not.toContain("local-storage-token");
    }

    const resolvedPath = await resolveAuthProfilePath(storageStateDirectory, "captured-login");
    const storageState = await readAuthProfileStorageState(resolvedPath);
    expect(storageState.cookies[0]?.value).toBe(cookieValue);
    const quickLaunchDeps: QuickLaunchDeps = { allowedDomains: [target.host], productionUrlPatterns: [], storageStateDirectory };
    const launchDeps = await applyQuickLaunchOptions(quickLaunchDeps, { targetBaseUrl: target.baseUrl, authProfile: "captured-login" });
    expect(launchDeps.authProfileStorageState?.cookies).toHaveLength(1);
  }, 30_000);

  it("capturing under an existing name updates that profile in place without leaving temporary files", async () => {
    const first = await captureAndConfirm("refreshed-login");
    expect(first.statusCode).toBe(200);
    const firstContents = await readFile(join(storageStateDirectory, "refreshed-login.json"), "utf8");

    const unconfirmed = await startCapture("refreshed-login");
    expect(unconfirmed.statusCode).toBe(409);
    expect(unconfirmed.json()).toMatchObject({ code: "AUTH_PROFILE_EXISTS" });
    expect(await readFile(join(storageStateDirectory, "refreshed-login.json"), "utf8")).toBe(firstContents);

    const second = await captureAndConfirm("refreshed-login", true);

    expect(second.statusCode).toBe(200);
    const secondContents = await readFile(join(storageStateDirectory, "refreshed-login.json"), "utf8");
    expect(secondContents).not.toBe(firstContents);
    const names = (await injectAuthed({ method: "GET", url: "/auth-profiles" })).json<AuthProfileList>().names;
    expect(names.filter((name) => name === "refreshed-login")).toHaveLength(1);
    expect((await readdir(storageStateDirectory)).filter((entry) => entry.endsWith(".tmp"))).toEqual([]);
  }, 30_000);

  it("flags a capture that still lands on a login page, and not a signed-in one", async () => {
    const stillOnLogin = await startCapture("never-signed-in", `${target.baseUrl}/login`);
    const { captureId } = stillOnLogin.json<AuthProfileCaptureView>();
    const flagged = await injectAuthed({ method: "POST", url: `/auth-profiles/never-signed-in/capture/${captureId}/confirm` });
    const signedIn = await captureAndConfirm("signed-in");

    expect(flagged.json<AuthProfileCaptureView>().warning).toMatch(/login page/);
    expect(signedIn.json<AuthProfileCaptureView>()).not.toHaveProperty("warning");
  }, 30_000);

  it("deletes a saved login by name, and answers 404 once it is gone", async () => {
    await captureAndConfirm("disposable");

    const deleted = await injectAuthed({ method: "DELETE", url: "/auth-profiles/disposable" });
    const again = await injectAuthed({ method: "DELETE", url: "/auth-profiles/disposable" });

    expect(deleted.statusCode).toBe(204);
    expect(again.statusCode).toBe(404);
    expect(await readdir(storageStateDirectory)).not.toContain("disposable.json");
  }, 30_000);

  it.each(["../stolen", "..", ".", "a/b", "a\\b", "has space", "6f1c2b9e-1111-4222-8333-444455556666", ""])(
    "rejects unsafe name %j with a 400 and writes nothing",
    async (name) => {
      const before = await readdir(storageStateDirectory);

      const response = await startCapture(name);

      expect(response.statusCode).toBe(400);
      expect(await readdir(storageStateDirectory)).toEqual(before);
    },
  );

  it.each(["not a url", "ftp://app.example.com", "file:///etc/passwd", ""])("rejects unsafe target url %j with a 400", async (targetUrl) => {
    expect((await startCapture("some-login", targetUrl)).statusCode).toBe(400);
  });

  it("rejects a target outside the allowed domains and a production-looking target with a 403, before opening a browser", async () => {
    const outside = await startCapture("outside-login", "https://not-allowed.example.org");
    expect(outside.statusCode).toBe(403);

    const production = await startCapture("production-login", `https://${PRODUCTION_LIKE_HOST}/login`);
    expect(production.statusCode).toBe(403);
  });

  it("a second capture under the same name is a 409; cancelling frees it and a cancelled capture saves nothing", async () => {
    const first = await startCapture("contended-login");
    const { captureId } = first.json<AuthProfileCaptureView>();

    expect((await startCapture("contended-login")).statusCode).toBe(409);

    const cancelled = await injectAuthed({ method: "DELETE", url: `/auth-profiles/contended-login/capture/${captureId}` });
    expect(cancelled.statusCode).toBe(204);
    const confirmAfterCancel = await injectAuthed({ method: "POST", url: `/auth-profiles/contended-login/capture/${captureId}/confirm` });
    expect(confirmAfterCancel.statusCode).toBe(409);
    await expect(access(join(storageStateDirectory, "contended-login.json"))).rejects.toThrow();

    expect((await startCapture("contended-login")).statusCode).toBe(202);
  }, 30_000);

  it("404s for an unknown capture and 400s for an unsafe name in the path", async () => {
    const unknown = await injectAuthed({ method: "POST", url: `/auth-profiles/work/capture/${crypto.randomUUID()}/confirm` });
    expect(unknown.statusCode).toBe(404);
    const unsafe = await injectAuthed({ method: "GET", url: `/auth-profiles/${encodeURIComponent("../x")}/capture/${crypto.randomUUID()}` });
    expect(unsafe.statusCode).toBe(400);
  });

  it("target-profile Capture Login still saves its profile-bound login and creates no named profile unless one is requested", async () => {
    const created = await injectAuthed({
      method: "POST",
      url: "/target-profiles",
      payload: { name: "legacy-profile", baseUrl: `${target.baseUrl}/dashboard`, loginUrl: `${target.baseUrl}/sso`, allowedDomains: [target.host] },
    });
    const profileId = created.json<{ id: string }>().id;
    const namesBefore = (await injectAuthed({ method: "GET", url: "/auth-profiles" })).json<AuthProfileList>().names;

    const started = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture` });
    const { captureId } = started.json<{ captureId: string }>();
    const confirmed = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture/${captureId}/confirm` });

    expect(confirmed.json<{ status: string; metadata: { cookieCount: number } }>()).toMatchObject({ status: "SAVED", metadata: { cookieCount: 1 } });
    await expect(access(join(storageStateDirectory, `${profileId}.json`))).resolves.toBeUndefined();
    expect((await injectAuthed({ method: "GET", url: "/auth-profiles" })).json<AuthProfileList>().names).toEqual(namesBefore);
  }, 30_000);

  it("target-profile Capture Login can also publish the same capture as a named auth profile, rejecting unsafe names", async () => {
    const created = await injectAuthed({
      method: "POST",
      url: "/target-profiles",
      payload: { name: "bridged-profile", baseUrl: `${target.baseUrl}/dashboard`, loginUrl: `${target.baseUrl}/sso`, allowedDomains: [target.host] },
    });
    const profileId = created.json<{ id: string }>().id;

    const unsafe = await injectAuthed({
      method: "POST",
      url: `/target-profiles/${profileId}/login-state/capture`,
      payload: { authProfileName: "../stolen" },
    });
    expect(unsafe.statusCode).toBe(400);

    const started = await injectAuthed({
      method: "POST",
      url: `/target-profiles/${profileId}/login-state/capture`,
      payload: { authProfileName: "bridged-login" },
    });
    expect(started.statusCode).toBe(202);
    const { captureId } = started.json<{ captureId: string }>();
    const confirmed = await injectAuthed({ method: "POST", url: `/target-profiles/${profileId}/login-state/capture/${captureId}/confirm` });

    expect(confirmed.statusCode).toBe(200);
    await expect(access(join(storageStateDirectory, `${profileId}.json`))).resolves.toBeUndefined();
    const names = (await injectAuthed({ method: "GET", url: "/auth-profiles" })).json<AuthProfileList>().names;
    expect(names).toContain("bridged-login");
    const namedState = await readAuthProfileStorageState(await resolveAuthProfilePath(storageStateDirectory, "bridged-login"));
    expect(namedState.cookies).toHaveLength(1);
  }, 30_000);
});
