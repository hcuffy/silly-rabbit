import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { failure, runCli, testFile, useAuthoredTarget, writeSuite } from "./authoredHarness.js";

const PAGE = `<!doctype html><html lang="en"><head><title>Shop</title></head><body><main><h1>Shop</h1>
<p>Payment failed</p>
<label>Full name <input value="Ada"></label>
<label>Gift wrap <input type="checkbox" checked></label>
<button type="button" disabled>Ship</button>
<button type="button" onclick="fetch('/api/pay')">Load</button>
<button type="button" onclick="setTimeout(() => { throw new Error('kaboom') })">Break</button>
<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
</main></body></html>`;

describe("authored tests: failure signals and assertions", () => {
  useAuthoredTarget();
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      const status = request.url === "/api/pay" ? 500 : 200;
      response.writeHead(status, { "content-type": "text/html" });
      response.end(PAGE);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    vi.stubEnv("TARGET_BASE_URL", baseUrl);
    vi.stubEnv("ALLOWED_DOMAINS", new URL(baseUrl).host);
  });

  async function run(steps: string[], extra: string[] = []) {
    const file = testFile(steps).replace("steps:", [...extra, "steps:"].join("\n"));
    return runCli("--test", await writeSuite({ "checkout.yaml": file }));
  }

  it("fails notVisible on a partial, differently cased match and reports what was found", async () => {
    const outcome = await run(['  - assert: { notVisible: "failed" }']);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.tests[0]?.steps.at(-1)?.failure?.actual).toContain("Payment failed");
  });

  it("fails on an HTTP 500 and names it", async () => {
    const outcome = await run(["  - click: Load"]);

    expect(outcome.exitCode).toBe(1);
    expect(failure(outcome)).toContain("HTTP 500 from GET");
  });

  it("passes an HTTP 500 that the test allows", async () => {
    expect((await run(["  - click: Load"], ["allowHttpStatuses: [500]"])).exitCode).toBe(0);
  });

  it("fails on an uncaught page error unless the test allows it", async () => {
    expect(failure(await run(["  - click: Break"]))).toContain("uncaught page error: kaboom");
    process.exitCode = undefined;
    expect((await run(["  - click: Break"], ["allowPageErrors: [kaboom]"])).exitCode).toBe(0);
  });

  it("asserts value, partial text and element state", async () => {
    const outcome = await run([
      "  - assert: { value: { target: Full name, equals: Ada } }",
      "  - assert: { containsText: payment fail }",
      "  - assert: { state: { target: Gift wrap, is: checked } }",
      "  - assert: { state: { target: Ship, is: disabled } }",
    ]);

    expect(failure(outcome)).toBe("");
    expect(outcome.exitCode).toBe(0);
  });

  it.each([
    ["  - assert: { value: { target: Full name, equals: Grace } }", 'value "Ada"'],
    ["  - assert: { state: { target: Gift wrap, is: unchecked } }", "checked, enabled"],
    ["  - assert: { containsText: Order confirmed }", "Payment failed"],
  ])("reports the actual page state for %s", async (step, actual) => {
    vi.stubEnv("TIMEOUT_MS", "1500");

    expect((await run([step])).tests[0]?.steps.at(-1)?.failure?.actual).toContain(actual);
  });

  it("fails an axe assertion on a violation and honors disabled rules", async () => {
    expect(failure(await run(["  - assert: { axe: {} }"]))).toContain("image-alt");
    process.exitCode = undefined;
    expect((await run(["  - assert: { axe: { disableRules: [image-alt] } }"])).exitCode).toBe(0);
  });

  it("explains how to configure assert.ai when no provider key is set", async () => {
    for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "XAI_API_KEY", "CLAUDE_CLI_ENABLED"]) {
      vi.stubEnv(name, "");
    }

    const outcome = await run(["  - assert: { ai: the order went through }"]);

    expect(outcome.tests[0]?.steps.at(-1)?.failure?.actual).toContain("set ANTHROPIC_API_KEY");
  });
});
