import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEphemeralServer } from "../server.js";
import { TRIAL_MODE_LABEL } from "../runJobs.js";

function textOf(result: { content: Array<{ type: string; text?: string }> }): unknown {
  const block = result.content[0];
  return block?.text ? JSON.parse(block.text) : undefined;
}

describe("ephemeral MCP charter tools against the bundled mock (no Mongo)", () => {
  let client: Client;

  beforeAll(async () => {
    const stateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-ephemeral-"));
    const outputDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-ephemeral-out-"));
    const server = createEphemeralServer({
      statePath: join(stateDirectory, "driver-state.json"),
      outputDirectory,
    });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "test-client", version: "0.1.0" });
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await client.close();
  });

  it("trigger then poll reaches COMPLETED against the mock target with Mongo unused", async () => {
    const started = await client.callTool({
      name: "trigger_charter_run",
      arguments: { charter: "test the locations flow" },
    });
    const { runId, status } = textOf(started as never) as { runId: string; status: string };
    expect(status).toBe("RUNNING");

    let body: { status: string; newBaselines?: number; findings?: Array<{ trialMode?: string }> } = {
      status: "RUNNING",
    };
    for (let attempt = 0; attempt < 200 && body.status === "RUNNING"; attempt++) {
      const polled = await client.callTool({ name: "get_charter_run", arguments: { runId } });
      body = textOf(polled as never) as typeof body;
      if (body.status === "RUNNING") {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    expect(body.status).toBe("COMPLETED");
    expect(body.newBaselines).toBe(1);
    for (const finding of body.findings ?? []) {
      expect(finding.trialMode).toBe(TRIAL_MODE_LABEL);
    }
  });
});
