import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createEphemeralServer } from "../server.js";
import { ALLOWED_ACTIONS_UNAVAILABLE_MESSAGE, BUSY_MESSAGE, TRIAL_MODE_LABEL, type CharterJobResult } from "../runJobs.js";

function textOf(result: { content: Array<{ type: string; text?: string }> }): unknown {
  const block = result.content[0];
  return block?.text ? JSON.parse(block.text) : undefined;
}

async function connectClient(server: ReturnType<typeof createEphemeralServer>): Promise<Client> {
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-client", version: "0.1.0" });
  await client.connect(clientTransport);
  return client;
}

function emptyResult(): CharterJobResult {
  return { findings: [], newBaselines: 1, llmCallsUsed: 0, costUsd: 0 };
}

describe("ephemeral MCP charter tools", () => {
  const clients: Client[] = [];

  afterEach(async () => {
    for (const client of clients.splice(0)) {
      await client.close();
    }
  });

  it("trigger_charter_run returns RUNNING immediately without waiting for the job", async () => {
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const server = createEphemeralServer({
      executeCharter: async () => {
        await blocked;
        return emptyResult();
      },
    });
    const client = await connectClient(server);
    clients.push(client);

    const started = await client.callTool({
      name: "trigger_charter_run",
      arguments: { charter: "test the locations flow" },
    });
    const body = textOf(started as never) as { runId: string; status: string };
    expect(started.isError).toBeFalsy();
    expect(body.status).toBe("RUNNING");
    expect(body.runId).toMatch(/^[0-9a-f-]{36}$/i);
    release();
  });

  it("trigger_charter_run refuses allowedActions in ephemeral mode and never starts a job", async () => {
    let started = false;
    const server = createEphemeralServer({
      executeCharter: () => {
        started = true;
        return Promise.resolve(emptyResult());
      },
    });
    const client = await connectClient(server);
    clients.push(client);

    const refused = await client.callTool({
      name: "trigger_charter_run",
      arguments: { charter: "test the locations flow", allowedActions: { kinds: ["click"] } },
    });

    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain(ALLOWED_ACTIONS_UNAVAILABLE_MESSAGE);
    expect(started).toBe(false);
  });

  it("get_charter_run returns COMPLETED findings each carrying trialMode", async () => {
    const finding = {
      id: randomUUID(),
      runId: "pending",
      screenId: "screen-1",
      type: "CONSOLE_ERROR" as const,
      evidence: { consoleMessages: ["boom"] },
      dedupKey: "dedup-1",
      status: "NEW" as const,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
    };
    const server = createEphemeralServer({
      executeCharter: () =>
        Promise.resolve({
          findings: [finding],
          newBaselines: 0,
          llmCallsUsed: 0,
          costUsd: 0,
        }),
    });
    const client = await connectClient(server);
    clients.push(client);

    const started = await client.callTool({
      name: "trigger_charter_run",
      arguments: { charter: "test the locations flow" },
    });
    const { runId } = textOf(started as never) as { runId: string };

    let body: { status: string; findings?: Array<{ trialMode?: string }> } = { status: "RUNNING" };
    for (let attempt = 0; attempt < 50 && body.status === "RUNNING"; attempt++) {
      const polled = await client.callTool({ name: "get_charter_run", arguments: { runId } });
      body = textOf(polled as never) as typeof body;
    }
    expect(body.status).toBe("COMPLETED");
    expect(body.findings?.[0]?.trialMode).toBe(TRIAL_MODE_LABEL);
  });

  it("get_charter_run on an unknown runId returns isError", async () => {
    const server = createEphemeralServer({ executeCharter: () => Promise.resolve(emptyResult()) });
    const client = await connectClient(server);
    clients.push(client);
    const result = await client.callTool({ name: "get_charter_run", arguments: { runId: randomUUID() } });
    expect(result.isError).toBe(true);
    expect(textOf(result as never)).toEqual({ error: "run not found" });
  });

  it("a second trigger while a run is RUNNING returns isError", async () => {
    let release: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const server = createEphemeralServer({
      executeCharter: async () => {
        await blocked;
        return emptyResult();
      },
    });
    const client = await connectClient(server);
    clients.push(client);

    await client.callTool({ name: "trigger_charter_run", arguments: { charter: "first" } });
    const second = await client.callTool({ name: "trigger_charter_run", arguments: { charter: "second" } });
    expect(second.isError).toBe(true);
    expect(textOf(second as never)).toEqual({ error: BUSY_MESSAGE });
    release();
  });

  it("a thrown executeCharter lands FAILED, not stuck RUNNING", async () => {
    const server = createEphemeralServer({
      executeCharter: () => Promise.reject(new Error("chromium exploded")),
    });
    const client = await connectClient(server);
    clients.push(client);
    const started = await client.callTool({
      name: "trigger_charter_run",
      arguments: { charter: "test the locations flow" },
    });
    const { runId } = textOf(started as never) as { runId: string };

    let body: { status: string; error?: string } = { status: "RUNNING" };
    for (let attempt = 0; attempt < 50 && body.status === "RUNNING"; attempt++) {
      const polled = await client.callTool({ name: "get_charter_run", arguments: { runId } });
      body = textOf(polled as never) as typeof body;
    }
    expect(body.status).toBe("FAILED");
    expect(body.error).toBe("chromium exploded");
  });
});
