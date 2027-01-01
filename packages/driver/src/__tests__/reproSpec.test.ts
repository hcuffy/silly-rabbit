import { deriveFingerprint } from "@silly-rabbit/engine";
import type { Finding } from "@silly-rabbit/shared";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateReproSpec } from "../reproSpec.js";

const playwrightCli = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");
const packageDirectory = fileURLToPath(new URL("../..", import.meta.url));

const healthyPage = `<h1>Locations</h1>
<p>Updated 2027-01-01T10:15:00Z, 5 minutes ago, 08:35Uhr</p>
<p>Total 1.234,50 for id 123e4567-e89b-12d3-a456-426614174000</p>
<div role="status">Saved</div>
<ul><li><a href="/north">North: 12 vehicles</a></li></ul>
<label><input type="checkbox" checked> Active</label>
<button>Add location</button>`;

const states = {
  STATE_DIVERGENCE: { healthy: healthyPage, broken: healthyPage.replace("<button>Add location</button>", "") },
  CONSOLE_ERROR: { healthy: "<h1>Ok</h1>", broken: "<h1>Ok</h1><script>console.error('boom')</script>" },
  HTTP_ERROR: { healthy: "<h1>Ok</h1>", broken: "<h1>Ok</h1><script>fetch('/missing')</script>" },
  BLANK_SCREEN: { healthy: "<h1>Ok</h1>", broken: "" },
} as const;

function findingOf(type: Finding["type"], evidence: Finding["evidence"] = {}): Finding {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    runId: "run-1",
    screenId: "abc123",
    type,
    evidence,
    dedupKey: "dedup-1",
    status: "NEW",
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("generateReproSpec", () => {
  let server: Server;
  let baseUrl: string;
  let directory: string;
  let body = "";

  beforeAll(async () => {
    server = createServer((request, response) => {
      response.writeHead(request.url === "/missing" ? 404 : 200, { "content-type": "text/html" });
      response.end(`<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">${body}`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    directory = await mkdtemp(join(packageDirectory, ".repro-run-"));
  });

  afterAll(async () => {
    server.close();
    await rm(directory, { recursive: true, force: true });
  });

  async function specPasses(spec: string, pageBody: string): Promise<boolean> {
    body = pageBody;
    await writeFile(join(directory, "generated.spec.ts"), spec, "utf8");
    const playwrightArguments = [playwrightCli, "test", "--reporter=line", "--output=results"];
    return new Promise((resolve) => {
      execFile(process.execPath, playwrightArguments, { cwd: directory }, (error, stdout) => resolve(!error && stdout.includes("1 passed")));
    });
  }

  async function healthyBaseline(): Promise<string> {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(healthyPage);
      return deriveFingerprint(await page.ariaSnapshot({ boxes: true })).ariaSnapshotMasked;
    } finally {
      await browser.close();
    }
  }

  it.each(Object.entries(states))("%s spec fails on the broken page and passes on the fixed page", { timeout: 60_000 }, async (type, pages) => {
    const evidence = type === "STATE_DIVERGENCE" ? { ariaSnapshotBefore: await healthyBaseline(), ariaSnapshot: "- heading" } : {};
    const spec = generateReproSpec({ finding: findingOf(type as Finding["type"], evidence), url: baseUrl });

    expect(spec).not.toContain("@silly-rabbit/");
    expect(await specPasses(spec, pages.broken)).toBe(false);
    expect(await specPasses(spec, pages.healthy)).toBe(true);
  });

  it("marks a finding with no checkable healthy state as fixme instead of passing it", () => {
    const spec = generateReproSpec({ finding: findingOf("BEHAVIOR_CHECK_FAILED"), url: baseUrl });

    expect(spec).toContain("test.fixme(");
    expect(spec).not.toContain("@silly-rabbit/");
  });
});
