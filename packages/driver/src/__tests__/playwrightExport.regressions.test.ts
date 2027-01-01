import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";
import { launchChromium } from "../launchChromium.js";
import { attachSessionCapture } from "../sessionCapture.js";
import { createSpecWorkspace, runPlaywright } from "./playwrightSpecHarness.js";

const TOKEN = "p@ss word$9!";
const PIN = "42";

const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shop</title>
<style>.save::before { content: "\\e939"; }</style></head><body>
<h1>Shop</h1>
<label>Code <input></label>
<button class="save">Save</button>
<button>Next <span aria-hidden="true">»</span></button>
<button>Open</button><button>Open settings</button>
</body></html>`;

function yamlTest(name: string, url: string, steps: string[]): string {
  return ["fileType: silly-rabbit/test/v1", `name: ${name}`, `url: "${url}"`, "steps:", ...steps, ""].join("\n");
}

const VISIBLE_HEADING = ["  - assert: { visible: { role: heading, name: Shop } }"];

describe("Playwright spec export regressions", () => {
  let server: Server;
  let baseUrl: string;
  let workspace: string;

  beforeAll(async () => {
    server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(HTML);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(async () => {
    workspace = await createSpecWorkspace();
    vi.stubEnv("TARGET_BASE_URL", baseUrl);
    vi.stubEnv("ALLOWED_DOMAINS", new URL(baseUrl).host);
    vi.stubEnv("PROD_URL_PATTERNS", "");
    vi.stubEnv("TIMEOUT_MS", "4000");
    vi.stubEnv("INIT_CWD", workspace);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(workspace, { recursive: true, force: true });
  });

  async function exportYaml(files: Record<string, string>, source: string): Promise<void> {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(dirname(join(workspace, file)), { recursive: true });
      await writeFile(join(workspace, file), content);
    }
    await main(["--export-playwright", source, "--out", "specs"]);
  }

  async function expectSpecPasses(variables: Record<string, string> = {}): Promise<void> {
    const outcome = await runPlaywright(workspace, variables);
    expect(outcome.output).toContain("1 passed");
    expect(outcome.exitCode).toBe(0);
  }

  it("never writes URL-normalised or two-character secrets into the spec", async () => {
    vi.stubEnv("SHOP_TOKEN", TOKEN);
    vi.stubEnv("SHOP_PIN", PIN);
    const steps = [
      '  - type: { target: Code, value: "{{ env.SHOP_PIN }}" }',
      '  - navigate: "/again?token={{ env.SHOP_TOKEN }}"',
      '  - assert: { url: "/again?token={{ env.SHOP_TOKEN }}" }',
    ];

    await exportYaml({ "secrets.yaml": yamlTest("secrets", "/x?token={{ env.SHOP_TOKEN }}", steps) }, "secrets.yaml");

    const spec = await readFile(join(workspace, "specs/secrets.spec.ts"), "utf8");
    expect(spec).not.toMatch(/p@ss|word\$9|"42"/);
    expect(spec).toContain('fill(requireEnvironment("SHOP_PIN"))');
    expect(spec).toContain('requireEnvironment("SHOP_TOKEN")');
    await expectSpecPasses({ SHOP_TOKEN: TOKEN, SHOP_PIN: PIN });
  }, 90_000);

  it("exports a test whose origin comes from an env variable", async () => {
    vi.stubEnv("HOST_URL", baseUrl);

    await exportYaml({ "host.yaml": yamlTest("host", "{{ env.HOST_URL }}/x", VISIBLE_HEADING) }, "host.yaml");

    const spec = await readFile(join(workspace, "specs/host.spec.ts"), "utf8");
    expect(spec).not.toContain(baseUrl);
    await expectSpecPasses({ HOST_URL: baseUrl });
  }, 90_000);

  it("never writes TARGET_BASE_URL credentials into the spec", async () => {
    vi.stubEnv("TARGET_BASE_URL", baseUrl.replace("//", "//shopper:hunter2-pass@"));

    await exportYaml({ "login.yaml": yamlTest("login", "/x", VISIBLE_HEADING) }, "login.yaml");

    const spec = await readFile(join(workspace, "specs/login.spec.ts"), "utf8");
    expect(spec).not.toMatch(/shopper|hunter2-pass/);
    await expectSpecPasses();
  }, 90_000);

  it("honours BASE_URL on the opening page when the target has no trailing slash", async () => {
    await exportYaml({ "open.yaml": ["fileType: silly-rabbit/test/v1", "name: open", "steps:", ...VISIBLE_HEADING, ""].join("\n") }, "open.yaml");
    const requestedPaths: (string | undefined)[] = [];
    const replacement = createServer((request, response) => {
      requestedPaths.push(request.url);
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(HTML);
    });
    await new Promise<void>((resolve) => replacement.listen(0, "127.0.0.1", resolve));

    try {
      await expectSpecPasses({ BASE_URL: `http://127.0.0.1:${(replacement.address() as AddressInfo).port}` });
    } finally {
      replacement.closeAllConnections();
      await new Promise((resolve) => replacement.close(resolve));
    }

    expect(requestedPaths).toContain("/");
  }, 90_000);

  it("never overwrites one exported spec with another", async () => {
    const named = { "suite/a/x.yaml": "one", "suite/b/x.yaml": "two", "suite/c/x-2.yaml": "three" };
    const files = Object.fromEntries(Object.entries(named).map(([file, name]) => [file, yamlTest(name, "/", VISIBLE_HEADING)]));

    await exportYaml(files, "suite");

    const written = await readdir(join(workspace, "specs"));
    const specs = await Promise.all(written.map((file) => readFile(join(workspace, "specs", file), "utf8")));
    expect(written).toHaveLength(3);
    for (const name of ["one", "two", "three"]) {
      expect(specs.join("\n")).toContain(`test("${name}"`);
    }
  }, 60_000);

  it("finds targets the real recorder captured by approximate name", async () => {
    const browser = await launchChromium();
    try {
      const page = await browser.newPage();
      const capture = await attachSessionCapture(page, new Date(), baseUrl);
      await page.goto(baseUrl);
      await page.locator(".save").click();
      await page.getByRole("button", { name: "Next" }).click();
      await page.getByRole("button", { name: "Open", exact: true }).click();
      await expect.poll(() => capture.getSteps().length).toBe(3);
      await writeFile(join(workspace, "session.json"), JSON.stringify({ targetBaseUrl: baseUrl, steps: capture.getSteps() }));
    } finally {
      await browser.close();
    }

    await main(["--export-playwright", "session.json", "--out", "session.spec.ts"]);

    await expectSpecPasses();
  }, 90_000);
});
