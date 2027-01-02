import { readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";
import { exportSessionToPlaywrightSpec } from "../playwrightExport/sessionSpec.js";
import type { ExportableSessionStep } from "../playwrightExport/types.js";
import { createSpecWorkspace, runPlaywright } from "./playwrightSpecHarness.js";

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
  - assert: { value: { target: Country, equals: France } }
  - assert: { state: { target: Gift wrap, is: unchecked } }
  - assert: { containsText: order confirm }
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
      if (request.url === "/list") {
        const order = `<button type="button" onclick="location.href='/orders/${Date.now()}'">Order</button>`;
        response.end(page(`<h1>Orders</h1>${order}${order}`));
        return;
      }
      if (request.url === "/rows") {
        const row = (name: string, onClick: string) =>
          `<li data-testid="row-${name.toLowerCase()}"><span>${name}</span><button onclick="${onClick}">Add</button></li>`;
        response.end(page(`<h1>Rows</h1><ul>${row("Apple", "")}${row("Banana", "location.href='/orders/5'")}</ul>`));
        return;
      }
      if (request.url === "/polling") {
        response.end(page('<h1>Live</h1><button>Order</button><script>setInterval(() => fetch("/tick"), 300)</script>'));
        return;
      }
      if (request.url?.startsWith("/orders/")) {
        response.end(page(isRegressed ? "<h1>Order</h1><p>Payment failed</p>" : "<h1>Order</h1>"));
        return;
      }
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
    workspace = await createSpecWorkspace();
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

  async function expectPassThenFail(expectedFailure: string): Promise<void> {
    const healthy = await runPlaywright(workspace, { SHOP_PASSWORD: PASSWORD, TEST_PASSWORD: PASSWORD });
    expect(healthy.output).toContain("1 passed");
    expect(healthy.exitCode).toBe(0);
    isRegressed = true;
    const broken = await runPlaywright(workspace, { SHOP_PASSWORD: PASSWORD, TEST_PASSWORD: PASSWORD });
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
    expect(spec).toContain('findRecorded(page.getByRole("link", { name: "Help", exact: true })');
    expect(spec).toContain('findRecorded(popup1.getByRole("button", { name: "Close help", exact: true })');
    expect(spec).toContain('toHaveURL(resolveUrl("/done"))');
    expect(spec).toContain('page.locator("#order")');
    await expectPassThenFail("/done");
  }, 90_000);

  const recordThenVisitOrder = (target: Partial<ExportableSessionStep>): ExportableSessionStep[] => [
    step(0, { action: "click", role: "button", accessibleName: "Add", ...target }),
    step(100, { action: "navigate", value: `${baseUrl}/orders/111` }),
  ];

  it("replays a repeated button by its recorded index and a new record id, and fails when the page shows an error", async () => {
    const steps = recordThenVisitOrder({ accessibleName: "Order", matchIndex: 1 });
    const spec = exportSessionToPlaywrightSpec({ targetBaseUrl: `${baseUrl}/list`, steps });
    await writeFile(join(workspace, "orders.spec.ts"), spec);

    expect(spec).toContain("exact: true }).nth(1)");
    expect(spec).not.toContain("first()).click");
    await expectPassThenFail("toHaveCount");
  }, 90_000);

  it.each([
    ["container label", { containerLabel: "Banana" }],
    ["test id", { testId: "row-banana" }],
  ])(
    "picks a repeated button by its %s",
    async (_name, context) => {
      const spec = exportSessionToPlaywrightSpec({ targetBaseUrl: `${baseUrl}/rows`, steps: recordThenVisitOrder(context) });
      await writeFile(join(workspace, "add.spec.ts"), spec);

      expect((await runPlaywright(workspace, {})).output).toContain("1 passed");
    },
    60_000,
  );

  it("fails on an ambiguous repeated button", async () => {
    const spec = exportSessionToPlaywrightSpec({ targetBaseUrl: `${baseUrl}/rows`, steps: recordThenVisitOrder({}) });
    await writeFile(join(workspace, "add.spec.ts"), spec);

    expect((await runPlaywright(workspace, {})).output).toContain("strict mode violation");
  }, 60_000);

  it.each([{ testId: "row-banana" }, { containerLabel: "Banana" }])("does not fall back to the recorded index when %o was recorded", (context) => {
    const spec = exportSessionToPlaywrightSpec({ targetBaseUrl: baseUrl, steps: recordThenVisitOrder({ ...context, matchIndex: 1 }) });

    expect(spec).not.toContain(".nth(1)");
  });

  it("never accepts a word where a numeric record id was recorded", () => {
    const spec = exportSessionToPlaywrightSpec({ targetBaseUrl: baseUrl, steps: recordThenVisitOrder({}) });
    const pattern = new RegExp(JSON.parse(/new RegExp\(("[^"]+")\)/.exec(spec)?.[1] ?? '""') as string);

    expect(pattern.test("/orders/222")).toBe(true);
    expect(pattern.test("/orders/add")).toBe(false);
  });

  it("finishes on a page that keeps polling", async () => {
    const steps = [step(0, { action: "click", role: "button", accessibleName: "Order" })];
    await writeFile(join(workspace, "poll.spec.ts"), exportSessionToPlaywrightSpec({ targetBaseUrl: `${baseUrl}/polling`, steps }));

    expect((await runPlaywright(workspace, {})).output).toContain("1 passed");
  }, 60_000);
});
