import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnthropicLike } from "@silly-rabbit/engine";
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
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

const MOCK_BASE_URL = "http://mock.local";

function throwingJudgeClient(): AnthropicLike {
  return {
    messages: {
      create: () => {
        throw new Error("judge should not be called in this test");
      },
    },
  };
}

function parseText(result: unknown): Record<string, unknown> {
  const block = (result as { content: Array<{ text?: string }> }).content[0];
  return JSON.parse(block?.text ?? "{}") as Record<string, unknown>;
}

async function waitForRun(client: Client, runId: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const body = parseText(await client.callTool({ name: "get_charter_run", arguments: { runId } }));
    if (body.status === "COMPLETED" || body.status === "FAILED") {
      return body;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not finish in time`);
}

describe("MCP trigger_charter_run — mode, routes and budget", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let client: Client;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    const deps: McpToolDeps = {
      runRepo: new RunRepo(connection.db),
      findingRepo: new FindingRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      appMapRepo: new AppMapRepo(connection.db),
      testRunRepo: new TestRunRepo(connection.db),
      learningRepo: new LearningRepo(connection.db),
      sessionRecordingRepo: new SessionRecordingRepo(connection.db),
      sessionReplayRunRepo: new SessionReplayRunRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-runmode-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-runmode-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: throwingJudgeClient,
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      installRoutes: (context) =>
        installMockTarget(context, "baseline", { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 1 } satisfies MockSeed),
    };
    const server = new McpServer({ name: "test", version: "0.0.0" });
    registerMcpTools(server, deps);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test-client", version: "0.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  }, 30_000);

  afterAll(async () => {
    await client.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it("mode smoke needs no charter, is echoed back, and the persisted run is a smoke run", async () => {
    const result = parseText(await client.callTool({ name: "trigger_charter_run", arguments: { mode: "smoke", targetBaseUrl: MOCK_BASE_URL } }));

    expect(result).toMatchObject({ status: "PENDING", mode: "smoke" });
    expect(await waitForRun(client, result.runId as string)).toMatchObject({ status: "COMPLETED", mode: "smoke", stepsUsed: 1 });
  });

  it("charter mode (default) without a charter is a tool error", async () => {
    const result = await client.callTool({ name: "trigger_charter_run", arguments: { targetBaseUrl: MOCK_BASE_URL } });

    expect((result as { isError?: boolean }).isError).toBe(true);
    expect(parseText(result).error).toMatch(/charter is required/);
  });

  it("an unsupported charter is a tool error", async () => {
    const result = await client.callTool({
      name: "trigger_charter_run",
      arguments: { charter: "test the billing flow", targetBaseUrl: MOCK_BASE_URL },
    });

    expect((result as { isError?: boolean }).isError).toBe(true);
    expect(parseText(result).error).toMatch(/charter/i);
  });

  it("routes and budget reach the run", async () => {
    const result = parseText(
      await client.callTool({
        name: "trigger_charter_run",
        arguments: {
          mode: "smoke",
          targetBaseUrl: MOCK_BASE_URL,
          routes: { include: ["/fleet/auth/platform/locations"], exclude: ["/fleet/auth/platform/locations"] },
          budget: { maxSteps: 5 },
        },
      }),
    );

    expect(await waitForRun(client, result.runId as string)).toMatchObject({ status: "COMPLETED", stepsUsed: 1 });
  });
});
