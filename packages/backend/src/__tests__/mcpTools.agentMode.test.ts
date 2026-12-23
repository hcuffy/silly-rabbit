import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createLlmRuntime } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { registerMcpTools, type McpToolDeps } from "../mcpTools.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { LearningRepo } from "../repos/learningRepo.js";
import { NavMapRepo } from "../repos/navMapRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

const MOCK_BASE_URL = "http://mock.local";

function seedFor(): MockSeed {
  return { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 7 };
}

describe("MCP trigger_charter_run — agent mode and routing", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let client: Client;
  let runRepo: RunRepo;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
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
      navMapRepo: new NavMapRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-agent-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-agent-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: () => ({ messages: { create: () => Promise.reject(new Error("unused")) } }),
      llmRuntime: createLlmRuntime({
        environment: {},
        anthropicClientFactory: () => ({ messages: { create: () => Promise.reject(new Error("unused")) } }),
      }),
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      installRoutes: (context) => installMockTarget(context, "baseline", seedFor()),
    };
    const server = new McpServer({ name: "test", version: "0.0.0" });
    registerMcpTools(server, deps);
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "test-client", version: "0.0.0" });
    await client.connect(clientTransport);
  }, 30_000);

  afterAll(async () => {
    await client.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it("requires a charter for agent mode", async () => {
    const result = await client.callTool({ name: "trigger_charter_run", arguments: { mode: "agent", targetBaseUrl: MOCK_BASE_URL } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("charter is required when mode is agent");
  });

  it("rejects an agent run up front when no provider is configured, without creating a run", async () => {
    const runsBefore = (await runRepo.list({ limit: 100, offset: 0 })).total;
    const result = await client.callTool({
      name: "trigger_charter_run",
      arguments: { mode: "agent", charter: "open the list", targetBaseUrl: MOCK_BASE_URL, routing: "auto" },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("agent mode needs at least one configured LLM provider");
    expect((await runRepo.list({ limit: 100, offset: 0 })).total).toBe(runsBefore);
  });

  it("rejects an unconfigured provider up front like POST /runs, in any mode", async () => {
    const runsBefore = (await runRepo.list({ limit: 100, offset: 0 })).total;
    const result = await client.callTool({
      name: "trigger_charter_run",
      arguments: { mode: "smoke", targetBaseUrl: MOCK_BASE_URL, routing: "openai" },
    });
    expect(result.isError).toBe(true);
    const body = JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? "{}") as { error: string };
    expect(body.error).toBe('provider "openai" is not configured on this server');
    expect((await runRepo.list({ limit: 100, offset: 0 })).total).toBe(runsBefore);
  });

  it("still accepts routing auto for a non-agent run when no provider is configured", async () => {
    const result = await client.callTool({
      name: "trigger_charter_run",
      arguments: { mode: "smoke", targetBaseUrl: MOCK_BASE_URL, routing: "auto" },
    });
    expect(result.isError).toBeFalsy();
    const { runId } = JSON.parse((result.content as Array<{ text: string }>)[0]?.text ?? "{}") as { runId: string };
    let status = "";
    for (let attempt = 0; attempt < 200 && status !== "FAILED" && status !== "COMPLETED"; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      status = (await runRepo.get(runId))?.status ?? "";
    }
    expect(status).toBe("COMPLETED");
  });

  it("rejects an unknown routing preference", async () => {
    const result = await client.callTool({
      name: "trigger_charter_run",
      arguments: { mode: "smoke", targetBaseUrl: MOCK_BASE_URL, routing: "gemini" },
    });
    expect(result.isError).toBe(true);
  });
});
