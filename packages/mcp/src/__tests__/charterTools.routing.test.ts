import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createLlmRuntime } from "@silly-rabbit/engine";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_MODE_UNAVAILABLE_MESSAGE, type EphemeralRunState } from "../runJobs.js";
import { createEphemeralServer } from "../server.js";

function textOf(result: unknown): unknown {
  const block = (result as { content: Array<{ text?: string }> }).content[0];
  return block?.text ? JSON.parse(block.text) : undefined;
}

describe("ephemeral MCP — provider routing and agent mode", () => {
  const clients: Client[] = [];

  afterEach(async () => {
    for (const client of clients.splice(0)) {
      await client.close();
    }
  });

  async function connect(server: ReturnType<typeof createEphemeralServer>): Promise<Client> {
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test-client", version: "0.1.0" });
    await client.connect(clientTransport);
    clients.push(client);
    return client;
  }

  it("rejects agent mode in trial mode with an explanation instead of starting a run", async () => {
    const client = await connect(createEphemeralServer({ executeCharter: () => Promise.reject(new Error("must not run")) }));
    const result = await client.callTool({ name: "trigger_charter_run", arguments: { mode: "agent", charter: "sign in" } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain(AGENT_MODE_UNAVAILABLE_MESSAGE);
  });

  it("records the provider usage summary from the routed runtime on a real smoke run of the bundled target", async () => {
    const llmRuntime = createLlmRuntime({
      environment: { ANTHROPIC_API_KEY: "sk-ant-mcp-secret-key-123" },
      anthropicClientFactory: () => ({ messages: { create: () => Promise.reject(new Error("no LLM call expected in smoke mode")) } }),
    });
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-routing-"));
    const client = await connect(
      createEphemeralServer({ llmRuntime, statePath: join(directory, "state.json"), outputDirectory: join(directory, "repro") }),
    );

    const started = textOf(await client.callTool({ name: "trigger_charter_run", arguments: { mode: "smoke" } })) as { runId: string };
    let state: EphemeralRunState | undefined;
    for (let attempt = 0; attempt < 200 && state?.status !== "COMPLETED" && state?.status !== "FAILED"; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      state = textOf(await client.callTool({ name: "get_charter_run", arguments: { runId: started.runId } })) as EphemeralRunState;
    }

    expect(state?.status).toBe("COMPLETED");
    expect(state?.llmUsage).toMatchObject({ routing: "auto", entries: [], totalInputTokens: 0 });
    expect(JSON.stringify(state)).not.toContain("sk-ant-mcp-secret-key-123");
  });
});
