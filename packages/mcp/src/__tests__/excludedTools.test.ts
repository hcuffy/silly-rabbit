import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EXCLUDED_TOOL_NAMES } from "../excludedTools.js";
import { FULL_INSTALL_MESSAGE } from "../runJobs.js";
import { createEphemeralServer } from "../server.js";

function textOf(result: { content: Array<{ type: string; text?: string }> }): unknown {
  const block = result.content[0];
  return block?.text ? JSON.parse(block.text) : undefined;
}

describe("ephemeral MCP excluded tools", () => {
  let client: Client;

  beforeAll(async () => {
    const server = createEphemeralServer({
      executeCharter: () => Promise.resolve({ findings: [], newBaselines: 0, llmCallsUsed: 0, costUsd: 0 }),
    });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "test-client", version: "0.1.0" });
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await client.close();
  });

  it("registers charter tools plus every production tool name", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name).sort();
    expect(names).toEqual(["get_charter_run", "trigger_charter_run", ...EXCLUDED_TOOL_NAMES].sort());
  });

  it.each([...EXCLUDED_TOOL_NAMES])("%s returns isError pointing at the full install", async (name) => {
    const result = await client.callTool({ name, arguments: {} });
    expect(result.isError).toBe(true);
    expect(textOf(result as never)).toEqual({ error: FULL_INSTALL_MESSAGE });
  });
});
