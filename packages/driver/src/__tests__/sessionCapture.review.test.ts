import { writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { REDACTED_PASSWORD_VALUE, type SessionRecordingStep } from "@silly-rabbit/shared";
import { MongoClient } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { explore } from "../explore.js";
import { runExportCommand } from "../playwrightExport/exportCommand.js";
import { exportRunToPlaywrightSpec } from "../playwrightExport/runSpec.js";
import { exportSessionToPlaywrightSpec } from "../playwrightExport/sessionSpec.js";
import { attachSessionCapture, type SessionCaptureHandle } from "../sessionCapture.js";
import { createSpecWorkspace, runPlaywright, type PlaywrightOutcome } from "./playwrightSpecHarness.js";

const PASSWORD = "hunter2-very-secret";

const page = (body: string): string => `<!doctype html><html lang="en"><head><title>Shop</title></head><body>${body}</body></html>`;

const opener = (content: string): string =>
  page(`<button type="button" id="open">Open</button><main id="main"></main>
<script>
  document.getElementById("open").addEventListener("click", () => {
    document.getElementById("main").innerHTML = ${JSON.stringify(content)};
  });
</script>`);

const HEADING_PAGES: Record<string, string> = {
  "/modal": page(`<div id="background"><h1>Background title</h1></div><button type="button" id="open">Open</button>
<script>
  document.getElementById("open").addEventListener("click", () => {
    document.getElementById("background").setAttribute("aria-hidden", "true");
    document.body.insertAdjacentHTML("beforeend", "<div role='dialog'><h2>Dialog title</h2></div>");
  });
</script>`),
  "/hidden-span": opener(`<h1>Order placed <span aria-hidden="true">icon</span></h1>`),
  "/divs": opener(`<h1><div>Hello</div><div>World</div></h1>`),
  "/labelled": opener(`<h1 aria-label="Main title">Welcome</h1>`),
  "/icon-font": opener(`<style>.fa::before { content: "\\f007"; }</style><h1><i class="fa"></i> Customers</h1>`),
  "/generated": opener(`<style>h1::before { content: "★ "; }</style><h1>Customers</h1>`),
  "/line-break": opener(`<h1>Hello<br>World</h1>`),
};

const SHADOW_REVEAL = page(`<div id="host"></div>
<script>
  const root = document.getElementById("host").attachShadow({ mode: "open" });
  root.innerHTML = '<label>Geheimnis <input id="wert" type="password"></label><label><input type="checkbox"> anzeigen</label>';
  root.querySelector("[type=checkbox]").addEventListener("change", (event) => {
    root.getElementById("wert").type = event.target.checked ? "text" : "password";
  });
</script>`);

const PRESS_REVEAL = page(`<label>Geheimnis <input id="wert" type="password"></label><button type="button" id="peek">Peek</button>
<script>
  document.getElementById("peek").addEventListener("pointerdown", () => {
    document.getElementById("wert").type = "text";
  });
</script>`);

const LOGIN_PAGE = page(`<input id="email"><input id="secret" type="password"><button type="button" id="go">Sign in</button>
<script>
  document.getElementById("go").addEventListener("click", () => {
    document.cookie = "session=yes; path=/";
    location.href = "/members";
  });
</script>`);

const MEMBERS_PAGE = page(`<button type="button" id="pay">Pay now</button><div id="result"></div>
<script>
  document.getElementById("pay").addEventListener("click", () => {
    document.getElementById("result").textContent = "Payment accepted";
  });
</script>`);

describe("recording and export review findings", () => {
  let server: Server;
  let browser: Browser;
  let baseUrl: string;

  beforeAll(async () => {
    const pages: Record<string, string> = { ...HEADING_PAGES, "/shadow": SHADOW_REVEAL, "/press": PRESS_REVEAL, "/login": LOGIN_PAGE };
    server = createServer((request, response) => {
      const path = (request.url ?? "").split("?")[0] ?? "";
      if (path === "/members" && !request.headers.cookie?.includes("session=yes")) {
        response.writeHead(302, { location: "/login" }).end();
        return;
      }
      response.writeHead(200, { "content-type": "text/html" });
      response.end(pages[path] ?? MEMBERS_PAGE);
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

  it.each(Object.keys(HEADING_PAGES))(
    "exports heading assertions that pass on the unchanged page %s",
    async (path) => {
      const { recorded, capture } = await record(path);
      await recorded.getByRole("button", { name: "Open" }).click();
      await capture.flush();
      await vi.waitFor(() => expect(capture.getSteps().at(-1)?.outcome?.headings.length).toBeGreaterThan(0));
      const steps = capture.getSteps();
      await recorded.close();

      const outcome = await runSpec(exportSessionToPlaywrightSpec({ targetBaseUrl: `${baseUrl}${path}`, steps }));

      expect(outcome.output).toContain("1 passed");
    },
    90_000,
  );

  it.each([
    { path: "/shadow", reveal: (recorded: Page) => recorded.getByRole("checkbox").check() },
    { path: "/press", reveal: (recorded: Page) => recorded.getByRole("button", { name: "Peek" }).click() },
  ])(
    "redacts a password revealed on $path",
    async ({ path, reveal }) => {
      const { recorded, capture } = await record(path);
      await reveal(recorded);
      await recorded.getByLabel("Geheimnis").fill(PASSWORD);

      await vi.waitFor(() => expect(capture.getSteps().some((step) => step.action === "fill")).toBe(true));
      expect(JSON.stringify(capture.getSteps())).not.toContain(PASSWORD);
      expect(capture.getSteps().find((step) => step.action === "fill")?.value).toBe(REDACTED_PASSWORD_VALUE);
      await recorded.close();
    },
    30_000,
  );

  it("keeps sensitive query values out of recorded agent steps", async () => {
    let steps: SessionRecordingStep[] = [];
    await explore({
      charter: "callback",
      mode: "agent",
      baseUrl,
      browser,
      agent: {
        drive: async (session) => {
          await session.executeBatch([{ kind: "navigate", path: "/cb?access_token=TOKENLEAK" }]);
          await session.recordObservation();
        },
      },
      onRecordedSteps: (recorded) => {
        steps = recorded;
      },
    });

    expect(steps.map((step) => step.action)).toContain("navigate");
    expect(JSON.stringify(steps)).not.toContain("TOKENLEAK");
  }, 60_000);

  it("logs in before replaying the steps of an exported authenticated run", async () => {
    const spec = exportRunToPlaywrightSpec({
      id: "authenticated-run",
      targetBaseUrl: `${baseUrl}/members`,
      status: "COMPLETED",
      mode: "charter",
      recordedSteps: [{ action: "click", selectorStrategy: "role", role: "button", accessibleName: "Pay now", timestampOffsetMs: 0 }],
      recordedLogin: { login: { loginUrl: `${baseUrl}/login`, emailSelector: "#email", passwordSelector: "#secret", submitSelector: "#go" } },
      hasFailedChecks: false,
    });

    const outcome = await runSpec(spec);

    expect(outcome.output).toContain("1 passed");
  }, 90_000);

  it("refuses to export from the command line a run with a recurring failed check", async () => {
    const mongod = await MongoMemoryServer.create();
    const client = await MongoClient.connect(mongod.getUri());
    const runId = "5fd5dfc1-1d64-4c2e-b798-9c09d3ad6735";
    const database = client.db("silly-rabbit");
    await database.collection<{ _id: string }>("runs").insertOne({
      _id: runId,
      targetBaseUrl: baseUrl,
      status: "COMPLETED",
      mode: "charter",
      recordedSteps: [{ action: "click", selectorStrategy: "role", role: "button", accessibleName: "Pay now", timestampOffsetMs: 0 }],
    } as never);
    await database.collection("findings").insertOne({ runId: "earlier-run", runIds: ["earlier-run", runId], type: "BEHAVIOR_CHECK_FAILED" });

    const exported = runExportCommand({
      source: runId,
      out: "unused",
      workingDirectory: await createSpecWorkspace(),
      environment: { MONGO_URI: `${mongod.getUri()}silly-rabbit` },
    });

    await expect(exported).rejects.toThrow("did not pass");
    await client.close();
    await mongod.stop();
  }, 60_000);
});
