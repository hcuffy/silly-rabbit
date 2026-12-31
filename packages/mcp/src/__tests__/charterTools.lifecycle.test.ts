import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { access, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEphemeralServer } from "../server.js";
import type { EphemeralRunState } from "../runJobs.js";

interface ToolReply {
  isError: boolean;
  text: string;
}

describe("ephemeral MCP run lifecycle through an in-memory client", () => {
  let client: Client;
  let statePath: string;
  let judgeCalls = 0;

  beforeAll(async () => {
    statePath = join(await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-lifecycle-")), "driver-state.json");
    const server = createEphemeralServer({
      statePath,
      outputDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-mcp-lifecycle-out-")),
      judgeClientFactory: () => ({
        messages: {
          create: () => {
            judgeCalls += 1;
            throw new Error("no provider may be called");
          },
        },
      }),
    });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "test-client", version: "0.1.0" });
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await client.close();
  });

  async function call(name: string, toolArguments: Record<string, unknown>): Promise<ToolReply> {
    const result = await client.callTool({ name, arguments: toolArguments });
    const [block] = result.content as { text?: string }[];
    return { isError: result.isError === true, text: block?.text ?? "" };
  }

  async function runToEnd(toolArguments: Record<string, unknown>): Promise<EphemeralRunState> {
    const started = await call("trigger_charter_run", toolArguments);
    expect(started.isError).toBe(false);
    const { runId } = JSON.parse(started.text) as { runId: string };
    for (let attempt = 0; attempt < 600; attempt++) {
      const polled = JSON.parse((await call("get_charter_run", { runId })).text) as EphemeralRunState;
      if (polled.status !== "RUNNING") {
        return polled;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`run ${runId} never left RUNNING`);
  }

  it("runs the bundled demo twice on temporary storage, learning its baseline once", async () => {
    const first = await runToEnd({ charter: "test the locations flow" });
    const second = await runToEnd({ charter: "test the locations flow" });

    expect(first).toMatchObject({ status: "COMPLETED", newBaselines: 1, llmCallsUsed: 0, costUsd: 0 });
    expect(second).toMatchObject({ status: "COMPLETED", newBaselines: 0, llmCallsUsed: 0 });
    expect(second.runId).not.toBe(first.runId);
    await expect(access(statePath)).resolves.toBeUndefined();
    expect(judgeCalls).toBe(0);
  });

  it.each(["9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d", "", "../../etc/passwd", "__proto__"])(
    "reports the unknown run id %j as a tool error",
    async (runId) => {
      const reply = await call("get_charter_run", { runId });

      expect(reply.isError).toBe(true);
      expect(reply.text).toContain("run not found");
    },
  );

  it.each([
    ["trigger_charter_run", { mode: "bogus" }],
    ["trigger_charter_run", { charter: 7 }],
    ["trigger_charter_run", { mode: "smoke", targetBaseUrl: "not a url" }],
    ["trigger_charter_run", { charter: "x", allowedActions: "click" }],
    ["trigger_charter_run", {}],
    ["trigger_charter_run", { charter: "" }],
    ["trigger_charter_run", { charter: "   " }],
    ["get_charter_run", {}],
    ["get_charter_run", { runId: 7 }],
  ])("returns invalid input to %s as a tool error and starts nothing: %j", async (name, toolArguments) => {
    const reply = await call(name, toolArguments);

    expect(reply.isError).toBe(true);
    expect(reply.text).not.toContain("RUNNING");
    expect((await runToEnd({ mode: "smoke" })).status).toBe("COMPLETED");
  });

  it.each(["https://not-allowed.example", "file:///etc/hostname"])("fails a run against %s without visiting it", async (targetBaseUrl) => {
    const failed = await runToEnd({ mode: "smoke", targetBaseUrl });

    expect(failed.status).toBe("FAILED");
    expect(failed.error).toContain("allowlist");
    expect(failed.findings).toBeUndefined();
  });
});
