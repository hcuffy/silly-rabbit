import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnthropicLike } from "@silly-rabbit/engine";
import type { NavMap, Run, SessionRecording, SessionReplayRun, TargetProfile } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { registerMcpNavMapTools } from "../mcpNavMapTools.js";
import { registerMcpTools, type McpToolDeps } from "../mcpTools.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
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

function textOf(result: unknown): unknown {
  const block = (result as { content: { text?: string }[] }).content[0];
  return block?.text ? JSON.parse(block.text) : undefined;
}

describe("MCP tools given a profileId attach that profile's stored login", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let client: Client;
  let target: AuthTargetFixture;
  let storageStateDirectory: string;
  let targetProfileRepo: TargetProfileRepo;
  let runRepo: RunRepo;
  let sessionReplayRunRepo: SessionReplayRunRepo;
  let sessionRecordingRepo: SessionRecordingRepo;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    target = await startAuthTargetFixture();
    storageStateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-stored-login-"));
    targetProfileRepo = new TargetProfileRepo(connection.db, "e".repeat(64));
    runRepo = new RunRepo(connection.db);
    sessionReplayRunRepo = new SessionReplayRunRepo(connection.db);
    sessionRecordingRepo = new SessionRecordingRepo(connection.db);

    const deps: McpToolDeps = {
      runRepo,
      findingRepo: new FindingRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      appMapRepo: new AppMapRepo(connection.db),
      testRunRepo: new TestRunRepo(connection.db),
      learningRepo: new LearningRepo(connection.db),
      sessionRecordingRepo,
      sessionReplayRunRepo,
      targetProfileRepo,
      navMapRepo: new NavMapRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-sl-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-sl-shots-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: throwingJudgeClient,
      allowedDomains: ["env-only.example"],
      productionUrlPatterns: [],
      storageStateDirectory,
    };
    const server = new McpServer({ name: "silly-rabbit-test", version: "1.0.0" });
    registerMcpTools(server, deps);
    registerMcpNavMapTools(server, deps);
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
  }, 30_000);

  afterAll(async () => {
    await target.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  async function createProfileWithStoredLogin(): Promise<TargetProfile> {
    const profile: TargetProfile = {
      id: randomUUID(),
      name: `mcp-${randomUUID()}`,
      baseUrl: target.baseUrl,
      loginUrl: `${target.baseUrl}/login`,
      locationsPath: "/dashboard",
      allowedDomains: [target.host],
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await targetProfileRepo.create(profile);
    await seedLoginState(target, storageStateDirectory, profile.id);
    return profile;
  }

  async function waitForRun(runId: string): Promise<Run> {
    for (let attempt = 0; attempt < 400; attempt++) {
      const run = await runRepo.get(runId);
      if (run && !["PENDING", "RUNNING"].includes(run.status)) {
        return run;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`run ${runId} did not finish in time`);
  }

  it("trigger_charter_run with profileId runs authenticated via storage_state", async () => {
    const profile = await createProfileWithStoredLogin();

    const result = await client.callTool({ name: "trigger_charter_run", arguments: { charter: "test the locations flow", profileId: profile.id } });

    const final = await waitForRun((textOf(result) as { runId: string }).runId);
    expect(final.status).toBe("COMPLETED");
    expect(final.authOutcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
  }, 30_000);

  it("trigger_explorer_run with profileId attaches the stored login (expired login fails fast with the expired outcome)", async () => {
    const profile = await createProfileWithStoredLogin();
    target.revokeSessions();

    const result = await client.callTool({
      name: "trigger_explorer_run",
      arguments: { featureId: "feature", sectionDescription: "anything", targetBaseUrl: `${target.baseUrl}/dashboard`, profileId: profile.id },
    });

    const final = await waitForRun((textOf(result) as { runId: string }).runId);
    expect(final.status).toBe("FAILED");
    expect(final.authOutcome).toMatchObject({ loginStatus: "expired", method: "storage_state" });
  }, 30_000);

  it("crawl_nav_map with profileId crawls the protected page using the stored login", async () => {
    const profile = await createProfileWithStoredLogin();

    const result = await client.callTool({
      name: "crawl_nav_map",
      arguments: { targetBaseUrl: `${target.baseUrl}/dashboard`, profileId: profile.id },
    });

    expect(result.isError).toBeFalsy();
    expect((textOf(result) as NavMap).entries.map((entry) => entry.label)).toContain("Public");
  }, 30_000);

  it("trigger_session_replay_run with profileId replays authenticated via storage_state", async () => {
    const profile = await createProfileWithStoredLogin();
    const recording: SessionRecording = {
      sessionId: randomUUID(),
      targetBaseUrl: `${target.baseUrl}/dashboard`,
      recordedAt: new Date(),
      steps: [{ action: "navigate", selectorStrategy: "css", value: `${target.baseUrl}/dashboard`, timestampOffsetMs: 0 }],
    };
    await sessionRecordingRepo.create(recording);

    const result = await client.callTool({
      name: "trigger_session_replay_run",
      arguments: { sessionId: recording.sessionId, profileId: profile.id },
    });

    const { runId } = textOf(result) as { runId: string };
    let final: SessionReplayRun | null = null;
    for (let attempt = 0; attempt < 400 && !final; attempt++) {
      const current = await sessionReplayRunRepo.get(runId);
      final = current && !["PENDING", "RUNNING"].includes(current.status) ? current : null;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(final?.authOutcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
  }, 30_000);
});
