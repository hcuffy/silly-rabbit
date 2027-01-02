import { randomUUID } from "node:crypto";
import { mkdtemp, stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCharterAgainstLocalStore } from "../charterLocalRun.js";

const HOME = `<!doctype html><title>Shop</title><main><h1>Shop</h1>
<a href="/billing">Billing</a> <a href="/reports">Reports</a> <a href="/account/delete">Delete account</a></main>`;

describe("charter mode runs free text", () => {
  const requestedPaths: string[] = [];
  const server = createServer((request, response) => {
    requestedPaths.push(request.url ?? "");
    response.writeHead(200, { "content-type": "text/html" });
    response.end(request.url === "/" ? HOME : `<!doctype html><title>Page</title><main><h1>${request.url}</h1></main>`);
  });
  let baseUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.close();
  });

  async function runCharter(charter: string, recordTrace = false) {
    requestedPaths.length = 0;
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-free-text-"));
    return runCharterAgainstLocalStore({
      charter,
      runId: randomUUID(),
      statePath: join(directory, "driver-state.json"),
      outputDirectory: directory,
      judgeClientFactory: () => {
        throw new Error("no judge for a first run");
      },
      baseUrl,
      allowedDomains: [new URL(baseUrl).host],
      recordTrace,
    });
  }

  it("follows only the safe links the charter mentions", async () => {
    const result = await runCharter("test billing, and never delete account");

    expect(result.stepsUsed).toBe(2);
    expect(requestedPaths).toContain("/billing");
    expect(requestedPaths).not.toContain("/reports");
    expect(requestedPaths).not.toContain("/account/delete");
  });

  it("visits the routes the charter names", async () => {
    const result = await runCharter("check /reports please");

    expect(result.stepsUsed).toBe(1);
    expect(requestedPaths).toContain("/reports");
    expect(requestedPaths).not.toContain("/");
  });

  it("saves a trace only when asked", async () => {
    expect((await runCharter("check /reports")).tracePath).toBeUndefined();

    const traced = await runCharter("check /reports", true);

    expect((await stat(traced.tracePath ?? "")).size).toBeGreaterThan(0);
  });
});
