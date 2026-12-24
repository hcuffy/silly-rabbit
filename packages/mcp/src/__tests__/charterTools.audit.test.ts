import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Finding, PerformanceSummary } from "@silly-rabbit/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createEphemeralServer } from "../server.js";

const PERFORMANCE_SUMMARY: PerformanceSummary = {
  pagesMeasured: 1,
  worstTtfbMs: 950,
  worstLcpMs: 3000,
  slowRequestCount: 1,
  oversizedAssetCount: 0,
  failedSubresourceCount: 0,
};

const SECURITY_FINDING: Finding = {
  id: "8d6b5d1a-5c3e-4f3a-9d57-2f7a1c4b9e10",
  runId: "run-1",
  screenId: "screen-1",
  type: "SECURITY",
  severity: "MEDIUM",
  audit: { rule: "csp-missing", origin: "https://dev.example", summary: "Content-Security-Policy header is missing on https://dev.example" },
  evidence: {},
  dedupKey: "dedup-1",
  status: "NEW",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

async function connectClient(server: ReturnType<typeof createEphemeralServer>): Promise<Client> {
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-client", version: "0.1.0" });
  await client.connect(clientTransport);
  return client;
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): Record<string, unknown> {
  return JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;
}

describe("ephemeral MCP get_charter_run — audit results", () => {
  const clients: Client[] = [];

  afterEach(async () => {
    for (const client of clients.splice(0)) {
      await client.close();
    }
  });

  it("returns security findings and the performanceSummary of a completed trial run", async () => {
    const server = createEphemeralServer({
      executeCharter: () =>
        Promise.resolve({ findings: [SECURITY_FINDING], newBaselines: 1, llmCallsUsed: 0, costUsd: 0, performanceSummary: PERFORMANCE_SUMMARY }),
    });
    const client = await connectClient(server);
    clients.push(client);

    const started = textOf((await client.callTool({ name: "trigger_charter_run", arguments: { mode: "smoke" } })) as never);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const result = textOf((await client.callTool({ name: "get_charter_run", arguments: { runId: started.runId } })) as never);

    expect(result.status).toBe("COMPLETED");
    expect(result.performanceSummary).toEqual(PERFORMANCE_SUMMARY);
    expect((result.findings as Finding[])[0]).toMatchObject({ type: "SECURITY", audit: { rule: "csp-missing" } });
  });
});
