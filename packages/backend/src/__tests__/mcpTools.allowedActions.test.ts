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

const SCRIPTED_GOAL = { reasoning: "done", goalReached: true, expectedEndState: { textVisible: "Never shown" } };

describe("MCP trigger_charter_run — allowedActions", () => {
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
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-allowed-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-allowed-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: () => ({ messages: { create: () => Promise.reject(new Error("unused")) } }),
      llmRuntime: createLlmRuntime({
        environment: { ANTHROPIC_API_KEY: "sk-ant-mcp-allowed-secret" },
        anthropicClientFactory: () => ({
          messages: {
            create: () =>
              Promise.resolve({
                content: [{ type: "tool_use", name: "submit_turn", input: SCRIPTED_GOAL }],
                usage: { input_tokens: 10, output_tokens: 5 },
              }),
          },
        }),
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

  function parsed(result: unknown): { runId?: string; error?: string } {
    return JSON.parse((result as { content: Array<{ text: string }> }).content[0]?.text ?? "{}") as { runId?: string; error?: string };
  }

  it("persists allowedActions on an agent run started through MCP", async () => {
    const allowedActions = { kinds: ["click"], targets: [{ role: "link", name: "Locations" }] };
    const result = await client.callTool({
      name: "trigger_charter_run",
      arguments: { mode: "agent", charter: "open the list", targetBaseUrl: MOCK_BASE_URL, allowedActions },
    });

    expect(result.isError).toBeFalsy();
    const { runId } = parsed(result);
    expect((await runRepo.get(runId ?? ""))?.allowedActions).toEqual(allowedActions);
    for (let attempt = 0; attempt < 200; attempt++) {
      const status = (await runRepo.get(runId ?? ""))?.status;
      if (status === "COMPLETED" || status === "FAILED") {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });

  it.each(["smoke", "charter"])("returns an error for allowedActions on a %s run and creates no run", async (mode) => {
    const before = (await runRepo.list({ limit: 100, offset: 0 })).total;
    const result = await client.callTool({
      name: "trigger_charter_run",
      arguments: { mode, charter: "test the locations flow", targetBaseUrl: MOCK_BASE_URL, allowedActions: { kinds: ["click"] } },
    });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/allowedActions only applies to mode agent/);
    expect((await runRepo.list({ limit: 100, offset: 0 })).total).toBe(before);
  });

  it("rejects a malformed allowlist before starting anything", async () => {
    const before = (await runRepo.list({ limit: 100, offset: 0 })).total;
    const result = await client.callTool({
      name: "trigger_charter_run",
      arguments: { mode: "agent", charter: "x", targetBaseUrl: MOCK_BASE_URL, allowedActions: { kinds: ["teleport"] } },
    });

    expect(result.isError).toBe(true);
    expect((await runRepo.list({ limit: 100, offset: 0 })).total).toBe(before);
  });
});
