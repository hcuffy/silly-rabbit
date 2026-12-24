import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { waitForInFlightRuns } from "../runConcurrency.js";
import { startSessionReplayRun } from "../sessionReplayRunLifecycle.js";

vi.mock("@silly-rabbit/driver", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@silly-rabbit/driver")>()),
  launchChromium: () => Promise.reject(new Error("browser launch failed")),
}));

describe("session replay browser launch failure", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  it("marks the run FAILED instead of rejecting unhandled", async () => {
    const sessionRecordingRepo = new SessionRecordingRepo(connection.db);
    const sessionReplayRunRepo = new SessionReplayRunRepo(connection.db);
    const sessionId = randomUUID();
    await sessionRecordingRepo.create({ sessionId, targetBaseUrl: "http://mock.local/", recordedAt: new Date(), steps: [] });

    const run = await startSessionReplayRun(
      { sessionId },
      {
        sessionRecordingRepo,
        sessionReplayRunRepo,
        baselineRepo: new BaselineRepo(connection.db),
        findingRepo: new FindingRepo(connection.db),
        judgeClientFactory: () => {
          throw new Error("judge should not be called in this test");
        },
        allowedDomains: ["mock.local"],
        productionUrlPatterns: [],
      },
    );
    await waitForInFlightRuns(5000);

    expect(await sessionReplayRunRepo.get(run!.id)).toMatchObject({ status: "FAILED", error: "browser launch failed" });
  });
});
