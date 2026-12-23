import type { AnthropicLike } from "@silly-rabbit/engine";
import { AuthenticationFailedError } from "@silly-rabbit/driver";
import type { Run, SessionRecording, SessionReplayRun } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { startExplorerRun, type ExplorerRunLifecycleDeps } from "../explorerRunLifecycle.js";
import { buildNavMap, type NavMapLifecycleDeps } from "../navMapLifecycle.js";
import { startRun, type OrchestratorDeps } from "../orchestrator.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { LearningRepo } from "../repos/learningRepo.js";
import { NavMapRepo } from "../repos/navMapRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";
import { startSessionReplayRun, type SessionReplayRunLifecycleDeps } from "../sessionReplayRunLifecycle.js";
import { seedLoginState, startAuthTargetFixture, type AuthTargetFixture } from "./authTargetFixture.js";

const CHARTER = "test the locations flow";

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called by these tests");
      },
    },
  };
}

describe("stored login (storageState) attached to every run type, with an honest persisted auth outcome", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let target: AuthTargetFixture;
  let storageStateDirectory: string;
  let runRepo: RunRepo;
  let sessionReplayRunRepo: SessionReplayRunRepo;
  let sessionRecordingRepo: SessionRecordingRepo;
  let navMapRepo: NavMapRepo;
  let charterDeps: OrchestratorDeps;
  let explorerDeps: ExplorerRunLifecycleDeps;
  let replayDeps: SessionReplayRunLifecycleDeps;
  let navMapDeps: NavMapLifecycleDeps;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    target = await startAuthTargetFixture();
    storageStateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-run-auth-"));
    const screenshotDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-run-auth-shots-"));
    const reproSpecDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-run-auth-repro-"));

    runRepo = new RunRepo(connection.db);
    sessionReplayRunRepo = new SessionReplayRunRepo(connection.db);
    sessionRecordingRepo = new SessionRecordingRepo(connection.db);
    navMapRepo = new NavMapRepo(connection.db);
    const baselineRepo = new BaselineRepo(connection.db);
    const findingRepo = new FindingRepo(connection.db);
    const common = { allowedDomains: [target.host], productionUrlPatterns: [], judgeClientFactory: throwingJudgeClient };

    charterDeps = {
      ...common,
      runRepo,
      findingRepo,
      baselineRepo,
      appMapRepo: new AppMapRepo(connection.db),
      reproSpecDirectory,
      screenshotDirectory,
      screenshotStorageCapBytes: 1_000_000_000,
      charterNav: { locationsPath: "/dashboard" },
      loginUrl: `${target.baseUrl}/login`,
      storageStateDirectory,
    };
    explorerDeps = {
      ...common,
      runRepo,
      testRunRepo: new TestRunRepo(connection.db),
      learningRepo: new LearningRepo(connection.db),
      findingRepo,
      screenshotDirectory,
      screenshotStorageCapBytes: 1_000_000_000,
      loginUrl: `${target.baseUrl}/login`,
      storageStateDirectory,
    };
    replayDeps = {
      ...common,
      sessionRecordingRepo,
      sessionReplayRunRepo,
      baselineRepo,
      findingRepo,
      loginUrl: `${target.baseUrl}/login`,
      storageStateDirectory,
    };
    navMapDeps = { ...common, navMapRepo, loginUrl: `${target.baseUrl}/login`, storageStateDirectory };
  }, 60_000);

  afterEach(async () => {
    await connection.db.collection("navMaps").deleteMany({});
  });

  afterAll(async () => {
    await target.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  async function waitUntilSettled<T extends { status: string }>(read: () => Promise<T | null>): Promise<T> {
    for (let attempt = 0; attempt < 400; attempt++) {
      const record = await read();
      if (record && !["PENDING", "RUNNING"].includes(record.status)) {
        return record;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("run did not finish in time");
  }

  const waitForRun = (id: string): Promise<Run> => waitUntilSettled(() => runRepo.get(id));
  const waitForReplay = (id: string): Promise<SessionReplayRun> => waitUntilSettled(() => sessionReplayRunRepo.get(id));

  describe("charter run (orchestrator)", () => {
    it("a valid stored login completes and the run record says authenticated via storage_state, with the capture time", async () => {
      const profileId = randomUUID();
      await seedLoginState(target, storageStateDirectory, profileId);

      const run = await startRun({ charter: CHARTER, targetBaseUrl: target.baseUrl }, { ...charterDeps, profileId });
      const final = await waitForRun(run.id);

      expect(final.status).toBe("COMPLETED");
      expect(final.authOutcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
      expect(final.authOutcome?.storageStateCapturedAt).toBeInstanceOf(Date);
    }, 30_000);

    it("a smoke-mode run attaches the stored login too and records authenticated", async () => {
      const profileId = randomUUID();
      await seedLoginState(target, storageStateDirectory, profileId);

      const run = await startRun({ charter: "smoke", mode: "smoke", targetBaseUrl: target.baseUrl }, { ...charterDeps, profileId });
      const final = await waitForRun(run.id);

      expect(final.mode).toBe("smoke");
      expect(final.status).toBe("COMPLETED");
      expect(final.authOutcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
    }, 30_000);

    it("an expired stored login FAILS the run with authOutcome=expired instead of testing the login page", async () => {
      const profileId = randomUUID();
      await seedLoginState(target, storageStateDirectory, profileId);
      target.revokeSessions();

      const run = await startRun({ charter: CHARTER, targetBaseUrl: target.baseUrl }, { ...charterDeps, profileId });
      const final = await waitForRun(run.id);

      expect(final.status).toBe("FAILED");
      expect(final.error).toContain("stored login has expired");
      expect(final.authOutcome).toMatchObject({ loginStatus: "expired", method: "storage_state" });
      expect(final.stepsUsed).toBe(0);
    }, 30_000);

    it("a profile with no stored login runs and records unauthenticated when the target shows a login wall", async () => {
      const run = await startRun({ charter: CHARTER, targetBaseUrl: target.baseUrl }, { ...charterDeps, profileId: randomUUID() });
      const final = await waitForRun(run.id);

      expect(final.status).toBe("COMPLETED");
      expect(final.authOutcome).toMatchObject({ loginStatus: "unauthenticated", method: "none" });
    }, 30_000);

    it("no profile and no storageStateDirectory at all: not_configured, no crash", async () => {
      const run = await startRun(
        { charter: CHARTER, targetBaseUrl: target.baseUrl },
        { ...charterDeps, storageStateDirectory: undefined, loginUrl: undefined, charterNav: { locationsPath: "/public" } },
      );
      const final = await waitForRun(run.id);

      expect(final.status).toBe("COMPLETED");
      expect(final.authOutcome).toMatchObject({ loginStatus: "not_configured", method: "none" });
    }, 30_000);

    it("a corrupt stored state FAILS the run with a recapture instruction instead of silently running logged-out", async () => {
      const profileId = randomUUID();
      await writeFile(join(storageStateDirectory, `${profileId}.json`), "{ broken");

      const run = await startRun({ charter: CHARTER, targetBaseUrl: target.baseUrl }, { ...charterDeps, profileId });
      const final = await waitForRun(run.id);

      expect(final.status).toBe("FAILED");
      expect(final.error).toContain("capture it again");
    }, 30_000);
  });

  describe("explorer run", () => {
    it("an expired stored login FAILS the run with authOutcome=expired before any section lookup", async () => {
      const profileId = randomUUID();
      await seedLoginState(target, storageStateDirectory, profileId);
      target.revokeSessions();

      const run = await startExplorerRun(
        { featureId: "feature", sectionDescription: "anything", targetBaseUrl: `${target.baseUrl}/dashboard` },
        { ...explorerDeps, profileId },
      );
      const final = await waitForRun(run.id);

      expect(final.status).toBe("FAILED");
      expect(final.authOutcome).toMatchObject({ loginStatus: "expired", method: "storage_state" });
    }, 30_000);

    it("a valid stored login is recorded as authenticated before the run proceeds (then fails only on the section lookup)", async () => {
      const profileId = randomUUID();
      await seedLoginState(target, storageStateDirectory, profileId);

      const run = await startExplorerRun(
        { featureId: "feature", sectionDescription: "no such section", targetBaseUrl: `${target.baseUrl}/dashboard` },
        { ...explorerDeps, profileId },
      );
      const final = await waitForRun(run.id);

      expect(final.authOutcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
      expect(final.error).not.toContain("expired");
    }, 30_000);
  });

  describe("session replay run", () => {
    async function createRecording(): Promise<SessionRecording> {
      const recording: SessionRecording = {
        sessionId: randomUUID(),
        targetBaseUrl: `${target.baseUrl}/dashboard`,
        recordedAt: new Date(),
        steps: [{ action: "navigate", selectorStrategy: "css", value: `${target.baseUrl}/dashboard`, timestampOffsetMs: 0 }],
      };
      await sessionRecordingRepo.create(recording);
      return recording;
    }

    it("replays with the stored login attached and records authenticated", async () => {
      const profileId = randomUUID();
      await seedLoginState(target, storageStateDirectory, profileId);
      const recording = await createRecording();

      const run = await startSessionReplayRun({ sessionId: recording.sessionId }, { ...replayDeps, profileId });
      const final = await waitForReplay(run?.id ?? "");

      expect(final.authOutcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
      expect(final.status).toBe("COMPLETED");
    }, 30_000);

    it("an expired stored login FAILS the replay with authOutcome=expired", async () => {
      const profileId = randomUUID();
      await seedLoginState(target, storageStateDirectory, profileId);
      target.revokeSessions();
      const recording = await createRecording();

      const run = await startSessionReplayRun({ sessionId: recording.sessionId }, { ...replayDeps, profileId });
      const final = await waitForReplay(run?.id ?? "");

      expect(final.status).toBe("FAILED");
      expect(final.authOutcome).toMatchObject({ loginStatus: "expired", method: "storage_state" });
    }, 30_000);

    it("with no stored login the replay records not_configured (nothing was configured, nothing probed)", async () => {
      const recording = await createRecording();

      const run = await startSessionReplayRun({ sessionId: recording.sessionId }, { ...replayDeps, profileId: randomUUID() });
      const final = await waitForReplay(run?.id ?? "");

      expect(final.authOutcome).toMatchObject({ loginStatus: "not_configured", method: "none" });
    }, 30_000);
  });

  describe("nav-map crawl", () => {
    it("crawls with the stored login attached", async () => {
      const profileId = randomUUID();
      await seedLoginState(target, storageStateDirectory, profileId);

      const navMap = await buildNavMap({ baseUrl: `${target.baseUrl}/dashboard` }, { ...navMapDeps, profileId });

      expect(navMap.entries.map((entry) => entry.label)).toContain("Public");
    }, 30_000);

    it("rejects with AuthenticationFailedError(expired) instead of mapping the login page", async () => {
      const profileId = randomUUID();
      await seedLoginState(target, storageStateDirectory, profileId);
      target.revokeSessions();

      const error = await buildNavMap({ baseUrl: `${target.baseUrl}/dashboard` }, { ...navMapDeps, profileId }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(AuthenticationFailedError);
      expect((error as AuthenticationFailedError).authOutcome.loginStatus).toBe("expired");
      expect(await navMapRepo.getByBaseUrl(`${target.baseUrl}/dashboard`)).toBeNull();
    }, 30_000);
  });
});
