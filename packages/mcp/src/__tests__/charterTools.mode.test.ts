import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import type { CharterJobInput } from "../runJobs.js";
import { createEphemeralServer } from "../server.js";

function textOf(result: unknown): Record<string, unknown> {
  const block = (result as { content: Array<{ text?: string }> }).content[0];
  return JSON.parse(block?.text ?? "{}") as Record<string, unknown>;
}

describe("ephemeral MCP trigger_charter_run — mode", () => {
  const clients: Client[] = [];

  afterEach(async () => {
    for (const client of clients.splice(0)) {
      await client.close();
    }
  });

  async function connect(executedInputs: CharterJobInput[]): Promise<Client> {
    const server = createEphemeralServer({
      executeCharter: (input) => {
        executedInputs.push(input);
        return Promise.resolve({ findings: [], newBaselines: 0, llmCallsUsed: 0, costUsd: 0 });
      },
    });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "0.1.0" });
    await client.connect(clientTransport);
    clients.push(client);
    return client;
  }

  it("passes an explicit smoke mode through to the job with a generated charter", async () => {
    const executedInputs: CharterJobInput[] = [];
    const client = await connect(executedInputs);

    const result = await client.callTool({ name: "trigger_charter_run", arguments: { mode: "smoke" } });

    expect(result.isError).toBeFalsy();
    expect(textOf(result).status).toBe("RUNNING");
    expect(executedInputs).toHaveLength(1);
    expect(executedInputs[0]).toMatchObject({ mode: "smoke", charter: "smoke check: bundled demo target" });
  });

  it("defaults to charter mode, keeping the caller's charter text", async () => {
    const executedInputs: CharterJobInput[] = [];
    const client = await connect(executedInputs);

    await client.callTool({ name: "trigger_charter_run", arguments: { charter: "test the locations flow" } });

    expect(executedInputs[0]).toMatchObject({ mode: "charter", charter: "test the locations flow" });
  });

  it("charter mode without a charter is a tool error and starts no job", async () => {
    const executedInputs: CharterJobInput[] = [];
    const client = await connect(executedInputs);

    const result = await client.callTool({ name: "trigger_charter_run", arguments: {} });

    expect(result.isError).toBe(true);
    expect(textOf(result).error).toMatch(/charter is required/);
    expect(executedInputs).toEqual([]);
  });
});
