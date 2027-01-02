import type { AnthropicLike } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import type { Run, TargetProfile } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, stat, symlink, writeFile } from "node:fs/promises";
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
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TargetProfileRepo } from "../repos/targetProfileRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

const MOCK_BASE_URL = "http://mock.local";
const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3];

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called in smoke mode");
      },
    },
  };
}

async function waitForTerminal(runRepo: RunRepo, runId: string): Promise<Run> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const run = await runRepo.get(runId);
    if (run && (run.status === "COMPLETED" || run.status === "FAILED")) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not reach a terminal state in time`);
}

describe("run video recording — real chromium, real Mongo, real files", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let sessionCookie: string;
  let videoDirectory: string;
  let deps: AppDeps;
  let targetProfileRepo: TargetProfileRepo;

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  async function startSmokeRun(payload: Record<string, unknown> = {}): Promise<Run> {
    const response = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", targetBaseUrl: MOCK_BASE_URL, ...payload } });
    expect(response.statusCode).toBe(202);
    return waitForTerminal(deps.runRepo, response.json<{ runId: string }>().runId);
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
      installRoutes: (context) =>
        installMockTarget(context, "baseline", { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 7 } satisfies MockSeed),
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

  it("records a smoke run by default, persists hasVideo and live steps, and serves the real .webm in full", async () => {
    const run = await startSmokeRun();

    expect(run).toMatchObject({ status: "COMPLETED", hasVideo: true, stepsUsed: 1 });
    expect(run.steps).toHaveLength(1);
    expect(run.steps?.[0]).toMatchObject({ index: 0, consoleErrorCount: 0, httpErrorCount: 0 });
    expect(run.steps?.[0]?.url).toContain("mock.local");

    const response = await injectAuthed({ method: "GET", url: `/runs/${run.id}/video` });
    const onDisk = await stat(join(videoDirectory, `${run.id}.webm`));

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("video/webm");
    expect(response.headers["accept-ranges"]).toBe("bytes");
    expect(response.rawPayload.length).toBe(onDisk.size);
    expect([...response.rawPayload.subarray(0, 4)]).toEqual(EBML_MAGIC);
  });

  it("stamps each recorded step with a video offset measured from when recording started, and serves it through GET /runs/:id", async () => {
    const run = await startSmokeRun();
    const stepOffset = run.steps?.[0]?.videoOffsetMs;
    const wallClockMs = (run.finishedAt?.getTime() ?? 0) - run.startedAt.getTime();

    expect(Number.isInteger(stepOffset)).toBe(true);
    expect(stepOffset).toBeGreaterThanOrEqual(0);
    expect(stepOffset).toBeLessThanOrEqual(wallClockMs);

    const detail = await injectAuthed({ method: "GET", url: `/runs/${run.id}` });
    expect(detail.json<{ steps: { videoOffsetMs?: number }[] }>().steps[0]?.videoOffsetMs).toBe(stepOffset);
  });

  it("serves 206 partial content for byte ranges, and 416 for unsatisfiable ones", async () => {
    const run = await startSmokeRun();
    const full = (await injectAuthed({ method: "GET", url: `/runs/${run.id}/video` })).rawPayload;

    const head = await injectAuthed({ method: "GET", url: `/runs/${run.id}/video`, headers: { range: "bytes=0-99" } });
    expect(head.statusCode).toBe(206);
    expect(head.headers["content-range"]).toBe(`bytes 0-99/${full.length}`);
    expect(head.headers["content-length"]).toBe("100");
    expect(head.rawPayload.equals(full.subarray(0, 100))).toBe(true);

    const tail = await injectAuthed({ method: "GET", url: `/runs/${run.id}/video`, headers: { range: "bytes=-50" } });
    expect(tail.statusCode).toBe(206);
    expect(tail.rawPayload.equals(full.subarray(full.length - 50))).toBe(true);

    const open = await injectAuthed({ method: "GET", url: `/runs/${run.id}/video`, headers: { range: `bytes=${full.length - 10}-` } });
    expect(open.statusCode).toBe(206);
    expect(open.rawPayload.length).toBe(10);

    const beyond = await injectAuthed({ method: "GET", url: `/runs/${run.id}/video`, headers: { range: `bytes=${full.length + 5}-` } });
    expect(beyond.statusCode).toBe(416);
    expect(beyond.headers["content-range"]).toBe(`bytes */${full.length}`);
  });

  it("does not record when recordVideo is false: no file, no hasVideo, 404 from the video route", async () => {
    const before = await readdir(videoDirectory);
    const run = await startSmokeRun({ recordVideo: false });

    expect(run.hasVideo).toBeUndefined();
    expect(run.steps?.[0]).toBeDefined();
    expect(run.steps?.[0]).not.toHaveProperty("videoOffsetMs");
    expect(await readdir(videoDirectory)).toEqual(before);
    expect((await injectAuthed({ method: "GET", url: `/runs/${run.id}/video` })).statusCode).toBe(404);
  });

  it("rejects path-traversal and non-UUID ids with 400 and never reads outside the directory", async () => {
    for (const hostile of ["..%2F..%2Fetc%2Fpasswd", "..", "not-a-uuid", "%2e%2e%2fsecret"]) {
      const response = await injectAuthed({ method: "GET", url: `/runs/${hostile}/video` });
      expect([400, 404]).toContain(response.statusCode);
      expect(response.headers["content-type"]).not.toBe("video/webm");
    }
    expect((await injectAuthed({ method: "GET", url: "/runs/not-a-uuid/video" })).statusCode).toBe(400);
  });

  it("refuses a symlinked video that escapes the video directory", async () => {
    const outside = await mkdtemp(join(tmpdir(), "silly-rabbit-video-outside-"));
    const secret = join(outside, "secret.webm");
    await writeFile(secret, "not a video, a secret");
    const run: Run = {
      id: randomUUID(),
      charter: "symlink",
      mode: "smoke",
      targetBaseUrl: MOCK_BASE_URL,
      status: "COMPLETED",
      startedAt: new Date(),
      stepsUsed: 0,
      llmCallsUsed: 0,
      costUsd: 0,
    };
    await deps.runRepo.create(run);
    await symlink(secret, join(videoDirectory, `${run.id}.webm`));

    const response = await injectAuthed({ method: "GET", url: `/runs/${run.id}/video` });

    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain("secret");
  });

  it("requires the session cookie", async () => {
    const run = await startSmokeRun();

    expect((await app.inject({ method: "GET", url: `/runs/${run.id}/video` })).statusCode).toBe(401);
  });

  it("deleting a run also deletes its video file", async () => {
    const run = await startSmokeRun();
    expect((await readdir(videoDirectory)).includes(`${run.id}.webm`)).toBe(true);

    const response = await injectAuthed({ method: "DELETE", url: `/runs/${run.id}` });

    expect(response.statusCode).toBe(200);
    expect((await readdir(videoDirectory)).includes(`${run.id}.webm`)).toBe(false);
  });

  it("POST /runs with profileId takes the target from that saved profile, and rejects an unknown profile", async () => {
    const profile: TargetProfile = {
      id: randomUUID(),
      name: "Picked profile",
      baseUrl: MOCK_BASE_URL,
      allowedDomains: ["mock.local"],
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await targetProfileRepo.create(profile);

    const accepted = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", profileId: profile.id } });
    expect(accepted.statusCode).toBe(202);
    const run = await waitForTerminal(deps.runRepo, accepted.json<{ runId: string }>().runId);
    expect(run).toMatchObject({ status: "COMPLETED", targetBaseUrl: MOCK_BASE_URL });

    const unknown = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", profileId: randomUUID() } });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json<{ error: string }>().error).toContain("target profile not found");

    const malformed = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", profileId: "nope" } });
    expect(malformed.statusCode).toBe(400);
  });

  it("GET /runs omits step detail from the list payload but GET /runs/:id keeps it", async () => {
    const run = await startSmokeRun();

    const list = await injectAuthed({ method: "GET", url: "/runs?limit=100" });
    const listed = list.json<{ runs: Array<{ id: string; steps?: unknown }> }>().runs.find((candidate) => candidate.id === run.id);
    expect(listed).toBeDefined();
    expect(listed?.steps).toBeUndefined();

    const detail = await injectAuthed({ method: "GET", url: `/runs/${run.id}` });
    expect(detail.json<{ steps: unknown[] }>().steps).toHaveLength(1);
  });

  it("serves the trace of a smoke run and refuses to export a run with no recorded actions", async () => {
    const run = await startSmokeRun();

    const trace = await injectAuthed({ method: "GET", url: `/runs/${run.id}/trace` });
    const spec = await injectAuthed({ method: "GET", url: `/runs/${run.id}/playwright` });
    const unknown = await injectAuthed({ method: "GET", url: `/runs/${randomUUID()}/playwright` });

    expect(trace.statusCode).toBe(200);
    expect(trace.headers["content-type"]).toBe("application/zip");
    expect(spec.statusCode).toBe(409);
    expect(unknown.statusCode).toBe(404);
  });
});
