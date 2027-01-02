import type { SessionRecording } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, stat } from "node:fs/promises";
import { MongoMemoryServer } from "mongodb-memory-server";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { runTracePath, runVideoPath } from "../runVideoStore.js";
import { startSessionReplayRun, type SessionReplayRunLifecycleDeps } from "../sessionReplayRunLifecycle.js";

const START_URL = "http://mock.local/start";

describe("session replay without a configured login", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let deps: SessionReplayRunLifecycleDeps;
  let videoDirectory: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    videoDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-replay-video-"));
    deps = {
      sessionRecordingRepo: new SessionRecordingRepo(connection.db),
      sessionReplayRunRepo: new SessionReplayRunRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      findingRepo: new FindingRepo(connection.db),
      judgeClientFactory: () => ({ messages: { create: () => Promise.reject(new Error("no judge")) } }),
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      videoDirectory,
      installRoutes: async (context) => {
        await context.route("**/*", (route) =>
          route.fulfill({ contentType: "text/html", body: "<h1>Start</h1><button>Save</button><button>Place order</button>" }),
        );
      },
    };
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  async function replay(accessibleName: string, allowDestructive?: boolean) {
    const recording: SessionRecording = {
      sessionId: randomUUID(),
      targetBaseUrl: START_URL,
      recordedAt: new Date(),
      steps: [{ action: "click", selectorStrategy: "role", role: "button", accessibleName, timestampOffsetMs: 0 }],
    };
    await deps.sessionRecordingRepo.create(recording);
    const run = await startSessionReplayRun({ sessionId: recording.sessionId, allowDestructive }, deps);
    const id = run?.id ?? "";
    return vi.waitFor(
      async () => {
        const finished = await deps.sessionReplayRunRepo.get(id);
        expect(finished?.hasTrace).toBe(true);
        return finished!;
      },
      { timeout: 40_000, interval: 100 },
    );
  }

  it("opens the recorded start URL and completes, saving video and trace", async () => {
    const run = await replay("Save");

    expect(run).toMatchObject({ status: "COMPLETED", summary: { stepsExecuted: 1, stepsDrifted: 0 }, hasVideo: true });
    expect((await stat(runVideoPath(videoDirectory, run.id))).size).toBeGreaterThan(0);
    expect((await stat(runTracePath(videoDirectory, run.id))).size).toBeGreaterThan(0);
  }, 60_000);

  it("ends FAILED when a step drifts, and records where in the video", async () => {
    const run = await replay("Missing button");
    const [finding] = await deps.findingRepo.listByRun(run.id);

    expect(run.status).toBe("FAILED");
    expect(finding).toMatchObject({ videoRunId: run.id });
    expect(finding?.videoOffsetMs).toBeGreaterThanOrEqual(0);
  }, 60_000);

  it.each([
    { allowDestructive: undefined, status: "FAILED" },
    { allowDestructive: true, status: "COMPLETED" },
  ])(
    "replays a destructive step only when opted in: $allowDestructive",
    async ({ allowDestructive, status }) => {
      const run = await replay("Place order", allowDestructive);

      expect(run.status).toBe(status);
    },
    60_000,
  );
});
