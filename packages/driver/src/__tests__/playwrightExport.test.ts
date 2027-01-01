import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";
import { exportSessionToPlaywrightSpec } from "../playwrightExport/sessionSpec.js";
import type { ExportableSessionStep } from "../playwrightExport/types.js";

const PASSWORD = "correct-horse-battery";

const page = (body: string): string => `<!doctype html><html lang="en"><head><title>Shop</title></head><body>${body}</body></html>`;

function shopHtml(isRegressed: boolean): string {
  return page(`<h1>Shop</h1>
<label>Full name <input id="name"></label>
<label>Password <input id="secret" type="password"></label>
<label>Country <select><option>Germany</option><option>France</option></select></label>
<label>Gift wrap <input type="checkbox"></label>
<a href="/help" target="_blank">Help</a>
<button type="button" id="order">Order</button>
<div id="result"></div>
<script>
const order = () => {
  if (document.getElementById("secret").value !== "${PASSWORD}") return;
  document.getElementById("result").innerHTML = "<h2>${isRegressed ? "Order failed" : "Order confirmed"}</h2>";
  ${isRegressed ? "" : 'history.pushState(null, "", "/done");'}
};
document.getElementById("order").addEventListener("click", order);
document.getElementById("name").addEventListener("keydown", (event) => { if (event.key === "Enter") order(); });
</script>`);
}

const YAML_TEST = `fileType: silly-rabbit/test/v1
name: order flow
url: /
steps:
  - module: sign-in
    with: { person: Ada }
  - select: { target: Country, option: France }
  - hover: Order
  - press: { key: Enter, target: Full name }
  - press: Tab
  - assert: { visible: { role: heading, name: Order confirmed } }
  - assert: { notVisible: Order failed }
  - assert: { count: { role: button, name: Order, n: 1 } }
  - assert: { url: /done }
`;

const YAML_MODULE = `fileType: silly-rabbit/module/v1
name: sign-in
steps:
  - type: { target: Full name, value: "{{ params.person }}" }
  - type: { target: Password, value: "{{ env.SHOP_PASSWORD }}" }
`;

const step = (offset: number, partial: Omit<ExportableSessionStep, "timestampOffsetMs" | "selectorStrategy">): ExportableSessionStep => ({
  selectorStrategy: partial.cssSelector || partial.action === "navigate" ? "css" : "role",
  timestampOffsetMs: offset,
  ...partial,
});

describe("Playwright spec export", () => {
  let server: Server;
  let baseUrl: string;
  let isRegressed = false;
  let workspace: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      const help = page(`<button type="button" onclick="this.textContent='Closed'">Close help</button>`);
      response.end(request.url === "/help" ? help : shopHtml(isRegressed));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(async () => {
    isRegressed = false;
    workspace = await mkdtemp(join(tmpdir(), "silly-rabbit-export-"));
    const playwrightTest = dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json"));
    await mkdir(join(workspace, "node_modules/@playwright"), { recursive: true });
    await symlink(playwrightTest, join(workspace, "node_modules/@playwright/test"), "dir");
    vi.stubEnv("TARGET_BASE_URL", baseUrl);
    vi.stubEnv("ALLOWED_DOMAINS", new URL(baseUrl).host);
    vi.stubEnv("PROD_URL_PATTERNS", "");
    vi.stubEnv("TIMEOUT_MS", "4000");
    vi.stubEnv("INIT_CWD", workspace);
    vi.stubEnv("SHOP_PASSWORD", PASSWORD);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(workspace, { recursive: true, force: true });
  });

  function runPlaywright(): Promise<{ exitCode: number | null; output: string }> {
    const environment = { PATH: process.env.PATH, HOME: process.env.HOME, SHOP_PASSWORD: PASSWORD, TEST_PASSWORD: PASSWORD };
    const child = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "--reporter=line", "--timeout=8000"], {
      cwd: workspace,
      env: environment,
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    return new Promise((resolve) => child.on("close", (exitCode) => resolve({ exitCode, output: stripVTControlCharacters(output) })));
  }

  async function expectPassThenFail(expectedFailure: string): Promise<void> {
    const healthy = await runPlaywright();
    expect(healthy.output).toContain("1 passed");
    expect(healthy.exitCode).toBe(0);
    isRegressed = true;
    const broken = await runPlaywright();
    expect(broken.output).toContain(expectedFailure);
    expect(broken.exitCode).toBe(1);
  }

  function expectStandalone(spec: string): void {
    expect(spec).toContain('import { expect, test } from "@playwright/test";');
    expect(spec.match(/^import /gm)).toHaveLength(1);
    expect(spec).not.toContain("@silly-rabbit");
    expect(spec).not.toContain(PASSWORD);
  }

  it("exports a YAML test with modules through the CLI into a spec that passes, then fails on a regression", async () => {
    await writeFile(join(workspace, "order.yaml"), YAML_TEST);
    await writeFile(join(workspace, "sign-in.yaml"), YAML_MODULE);
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await main(["--export-playwright", "order.yaml", "--out", "specs"]);

    const spec = await readFile(join(workspace, "specs/order.spec.ts"), "utf8");
    expectStandalone(spec);
    expect(spec).toContain('page.getByRole("textbox", { name: "Full name", exact: true })');
    expect(spec).toContain('fill(requireEnvironment("SHOP_PASSWORD"))');
    expect(spec).toContain('toHaveURL(resolveUrl("/done"))');
    await expectPassThenFail("Order confirmed");
  }, 90_000);

  it("refuses to export a YAML test that does not pass", async () => {
    isRegressed = true;
    await writeFile(join(workspace, "order.yaml"), YAML_TEST);
    await writeFile(join(workspace, "sign-in.yaml"), YAML_MODULE);

    await expect(main(["--export-playwright", "order.yaml", "--out", "specs"])).rejects.toThrow(/did not pass/);
    await expect(readFile(join(workspace, "specs/order.spec.ts"))).rejects.toThrow(/ENOENT/);
  });

  it("exports a recorded session with popups and key presses into a spec that passes, then fails on a regression", async () => {
    const steps: ExportableSessionStep[] = [
      step(100, { action: "fill", role: "textbox", accessibleName: "Full name", value: "Ada" }),
      step(200, { action: "fill", role: "textbox", accessibleName: "Password", value: "[REDACTED]" }),
      step(300, { action: "select", role: "combobox", accessibleName: "Country", values: ["France"] }),
      step(400, { action: "check", role: "checkbox", accessibleName: "Gift wrap", value: "true" }),
      step(500, { action: "click", role: "link", accessibleName: "Help" }),
      step(600, { action: "click", role: "button", accessibleName: "Close help", pageIndex: 1 }),
      step(700, { action: "press", role: "textbox", accessibleName: "Full name", value: "Enter" }),
      step(710, { action: "navigate", value: `${baseUrl}/done` }),
      step(800, { action: "click", cssSelector: "#order" }),
    ];
    const recording = { targetBaseUrl: `${baseUrl}/`, steps };
    await writeFile(join(workspace, "session.json"), JSON.stringify(recording));
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await main(["--export-playwright", "session.json", "--out", "session.spec.ts"]);

    const spec = await readFile(join(workspace, "session.spec.ts"), "utf8");
    expect(spec).toBe(exportSessionToPlaywrightSpec(recording));
    expectStandalone(spec);
    expect(spec).toContain('page.getByRole("link", { name: "Help", exact: true }).click()');
    expect(spec).toContain('popup1.getByRole("button", { name: "Close help", exact: true })');
    expect(spec).toContain('toHaveURL(resolveUrl("/done"))');
    expect(spec).toContain('page.locator("#order")');
    await expectPassThenFail("/done");
  }, 90_000);
});
