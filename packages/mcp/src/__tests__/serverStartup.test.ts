import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const serverEntry = join(dirname(fileURLToPath(import.meta.url)), "../../dist/index.js");

describe("built trial MCP server", () => {
  it("starts over stdio and lists its charter tools", async () => {
    const client = new Client({ name: "startup-test", version: "0.0.0" });
    try {
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverEntry] }));
      const { tools } = await client.listTools();

      expect(tools.map((tool) => tool.name)).toContain("trigger_charter_run");
    } finally {
      await client.close();
    }
  });
});
