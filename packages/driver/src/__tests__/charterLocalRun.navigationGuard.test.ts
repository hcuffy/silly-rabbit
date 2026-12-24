import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCharterAgainstLocalStore } from "../charterLocalRun.js";

describe("local and trial MCP runs enforce the network-level navigation guard", () => {
  let server: Server;
  let directory: string;
  let port: number;
  let forbiddenRequests = 0;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "silly-rabbit-local-guard-"));
    server = createServer((request, response) => {
      if (request.headers.host?.startsWith("localhost")) {
        forbiddenRequests += 1;
        response.end("forbidden");
        return;
      }
      response.writeHead(302, { location: `http://localhost:${port}/` }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });

  it("fails the run instead of following a redirect off the allowlist", async () => {
    const run = runCharterAgainstLocalStore({
      charter: "check the home page",
      mode: "smoke",
      runId: "redirect-guard",
      statePath: join(directory, "state.json"),
      outputDirectory: directory,
      judgeClientFactory: () => {
        throw new Error("judge must not be called");
      },
      baseUrl: `http://127.0.0.1:${port}`,
      allowedDomains: [`127.0.0.1:${port}`],
    });

    await expect(run).rejects.toThrow("ERR_BLOCKED_BY_CLIENT");
    expect(forbiddenRequests).toBe(0);
  });
});
