import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnthropicLike } from "@silly-rabbit/engine";
import type { Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { registerMcpCancelDeleteTools } from "../mcpCancelDeleteTools.js";
import type { McpToolDeps } from "../mcpTools.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { LearningRepo } from "../repos/learningRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called in this test");
      },
    },
  };
}

describe("MCP delete_run — recorded video cleanup", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let client: Client;
  let runRepo: RunRepo;
  let videoDirectory: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    videoDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-video-"));
    runRepo = new RunRepo(connection.db);
    const deps: McpToolDeps = {
      runRepo,
      findingRepo: new FindingRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      appMapRepo: new AppMapRepo(connection.db),
      testRunRepo: new TestRunRepo(connection.db),
      learningRepo: new LearningRepo(connection.db),
      sessionRecordingRepo: new SessionRecordingRepo(connection.db),
      sessionReplayRunRepo: new SessionReplayRunRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-video-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-video-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      videoDirectory,
      judgeClientFactory: throwingJudgeClient,
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
    };
    const server = new McpServer({ name: "silly-rabbit-test", version: "1.0.0" });
    registerMcpCancelDeleteTools(server, deps);
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(clientTransport);
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  it("delete_run with force removes the run and its <id>.webm, leaving other videos alone", async () => {
    const run: Run = {
      id: randomUUID(),
      charter: "smoke check: video",
      mode: "smoke",
      targetBaseUrl: "http://mock.local",
      status: "COMPLETED",
      startedAt: new Date(),
      stepsUsed: 1,
      llmCallsUsed: 0,
      costUsd: 0,
      hasVideo: true,
    };
    const bystanderId = randomUUID();
    await runRepo.create(run);
    await writeFile(join(videoDirectory, `${run.id}.webm`), "webm-bytes");
    await writeFile(join(videoDirectory, `${bystanderId}.webm`), "webm-bytes");

    const result = await client.callTool({ name: "delete_run", arguments: { runId: run.id, force: true } });

    expect(result.isError).toBeFalsy();
    expect(await runRepo.get(run.id)).toBeNull();
    const remaining = await readdir(videoDirectory);
    expect(remaining).not.toContain(`${run.id}.webm`);
    expect(remaining).toContain(`${bystanderId}.webm`);
  });
});
