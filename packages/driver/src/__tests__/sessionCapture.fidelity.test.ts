import { createServer, type Server } from "node:http";
import { writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { REDACTED_PASSWORD_VALUE } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { explore } from "../explore.js";
import { exportRunToPlaywrightSpec } from "../playwrightExport/runSpec.js";
import { exportSessionToPlaywrightSpec } from "../playwrightExport/sessionSpec.js";
import { generateReproSpec } from "../reproSpec.js";
import { attachSessionCapture, type SessionCaptureHandle } from "../sessionCapture.js";
import { createSpecWorkspace, runPlaywright, type PlaywrightOutcome } from "./playwrightSpecHarness.js";

const PASSWORD = "hunter2-very-secret";

const page = (body: string): string => `<!doctype html><html lang="en"><head><title>Shop</title></head><body>${body}</body></html>`;

const LOGIN_FORM = `<label>Password <input id="secret" type="password"></label>
<button type="button" id="reveal">Show password</button>
<script>
  document.getElementById("reveal").addEventListener("click", () => {
    const field = document.getElementById("secret");
    field.type = field.type === "password" ? "text" : "password";
  });
</script>`;

const paymentPage = (isBroken: boolean): string =>
  page(`<h1>Checkout</h1>${LOGIN_FORM}
<button type="button" id="pay">Pay now</button>
<div id="result"></div>
<script>
  document.getElementById("pay").addEventListener("click", () => {
    ${isBroken ? 'console.error("boom");' : ""}
    document.getElementById("result").textContent = "${isBroken ? "Payment failed" : "Payment accepted"}";
  });
</script>`);

const LOGIN_PAGE = page(`<form action="/"><input id="email"><input id="secret" type="password"><button id="go">Sign in</button></form>`);

const RICH_PAGE = page(`<div id="host"></div>
<script>
  document.getElementById("host").attachShadow({ mode: "open" }).innerHTML =
    '<label>Nickname <input></label><label>Size <select><option>Small</option><option>Large</option></select></label>';
</script>
<label>Attachment <input type="file"></label>
<div id="editor" contenteditable="true" role="textbox" aria-label="Message"></div>
<iframe name="inner" src="/frame"></iframe>`);

describe("recorder fidelity, redaction and export", () => {
  let server: Server;
  let browser: Browser;
  let baseUrl: string;
  let isBroken = false;

  beforeAll(async () => {
    server = createServer((request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      if (request.url === "/frame") {
        response.end(page(`<button type="button">Inside frame</button>`));
        return;
      }
      const fixed: Record<string, string> = { "/rich": RICH_PAGE, "/login": LOGIN_PAGE };
      response.end(fixed[request.url ?? ""] ?? paymentPage(isBroken));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    isBroken = false;
  });

  async function record(path: string): Promise<{ recorded: Page; capture: SessionCaptureHandle }> {
    const recorded = await browser.newPage();
    const capture = await attachSessionCapture(recorded, new Date(), baseUrl);
    await recorded.goto(`${baseUrl}${path}`);
    return { recorded, capture };
  }

  async function runSpec(spec: string): Promise<PlaywrightOutcome> {
    const workspace = await createSpecWorkspace();
    await writeFile(join(workspace, "recorded.spec.ts"), spec);
    return runPlaywright(workspace, { TEST_PASSWORD: PASSWORD, TEST_LOGIN_EMAIL: "someone@example.test" });
  }

  it("redacts a password typed after it was revealed, and the export fails once payment fails", async () => {
    const { recorded, capture } = await record("/");

    await recorded.getByRole("button", { name: "Show password" }).click();
    await recorded.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await recorded.getByRole("button", { name: "Pay now" }).click();
    await recorded.getByText("Payment accepted").waitFor();
    await capture.flush();

    await vi.waitFor(() => expect(capture.getSteps().at(-1)?.outcome?.texts).toContain("Payment accepted"));
    const steps = capture.getSteps();
    expect(JSON.stringify(steps)).not.toContain(PASSWORD);
    expect(steps.find((step) => step.action === "fill")?.value).toBe(REDACTED_PASSWORD_VALUE);
    await recorded.close();

    const spec = exportSessionToPlaywrightSpec({ targetBaseUrl: `${baseUrl}/`, steps });
    expect(spec).not.toContain(PASSWORD);
    expect((await runSpec(spec)).exitCode).toBe(0);
    isBroken = true;
    expect((await runSpec(spec)).exitCode).not.toBe(0);
  }, 90_000);

  it("redacts a legacy plain-text password field on export", () => {
    const spec = exportSessionToPlaywrightSpec({
      targetBaseUrl: `${baseUrl}/`,
      steps: [{ action: "fill", selectorStrategy: "role", role: "textbox", accessibleName: "Password", value: PASSWORD, timestampOffsetMs: 0 }],
    });

    expect(spec).not.toContain(PASSWORD);
    expect(spec).toContain("TEST_PASSWORD");
  });

  it("captures shadow DOM, file, rich-text and same-origin iframe input", async () => {
    const { recorded, capture } = await record("/rich");

    await recorded.getByLabel("Nickname").fill("ace");
    await recorded.getByLabel("Size").selectOption("Large");
    await recorded.getByLabel("Attachment").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
    await recorded.getByRole("textbox", { name: "Message" }).fill("hello there");
    await recorded.frameLocator('iframe[name="inner"]').getByRole("button", { name: "Inside frame" }).click();

    await vi.waitFor(() =>
      expect(capture.getSteps()).toMatchObject([
        { action: "fill", accessibleName: "Nickname", value: "ace" },
        { action: "select", accessibleName: "Size", values: ["Large"] },
        { action: "upload", values: ["notes.txt"], mimeTypes: ["text/plain"] },
        { action: "fill", accessibleName: "Message", value: "hello there" },
        { action: "click", accessibleName: "Inside frame", frameSelectors: ['iframe[name="inner"]'] },
      ]),
    );
    const spec = exportSessionToPlaywrightSpec({ targetBaseUrl: `${baseUrl}/rich`, steps: capture.getSteps() });
    await recorded.close();
    expect((await runSpec(spec)).exitCode).toBe(0);
  }, 90_000);

  it("exports the actions of an agent run as a spec that passes, then fails on the regression", async () => {
    let recordedSteps: Parameters<typeof exportRunToPlaywrightSpec>[0]["recordedSteps"];
    await explore({
      charter: "pay",
      mode: "agent",
      baseUrl,
      browser,
      agent: {
        drive: async (session) => {
          await session.executeBatch([{ kind: "click", target: { by: "role", value: "Pay now", role: "button" } } as never]);
          await session.recordObservation();
        },
      },
      onRecordedSteps: (steps) => {
        recordedSteps = steps;
      },
    });

    const spec = exportRunToPlaywrightSpec({
      id: "agent-run",
      targetBaseUrl: baseUrl,
      status: "COMPLETED",
      mode: "agent",
      agent: { endStateVerified: true } as never,
      recordedSteps,
      hasFailedChecks: false,
    });

    expect((await runSpec(spec)).exitCode).toBe(0);
    isBroken = true;
    expect((await runSpec(spec)).exitCode).not.toBe(0);
  }, 90_000);

  it("replays login and prior steps in a repro spec", async () => {
    const finding = { type: "CONSOLE_ERROR", screenId: "checkout", evidence: { consoleMessages: ["boom"] } } as never;
    const spec = generateReproSpec({
      finding,
      url: `${baseUrl}/`,
      setup: {
        baseUrl,
        login: { loginUrl: `${baseUrl}/login`, emailSelector: "#email", passwordSelector: "#secret", submitSelector: "#go" },
        steps: [{ action: "click", selectorStrategy: "role", role: "button", accessibleName: "Pay now", timestampOffsetMs: 0 }],
      },
    });

    expect((await runSpec(spec)).exitCode).toBe(0);
    isBroken = true;
    expect((await runSpec(spec)).exitCode).not.toBe(0);
  }, 90_000);
});
