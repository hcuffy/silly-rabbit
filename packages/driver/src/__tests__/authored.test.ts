import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutedTest } from "../authored/types.js";
import { loadSuite } from "../authored/loadSuite.js";
import { runSuite } from "../authored/runSuite.js";
import { main } from "../cli.js";
import { startAuthoredTargetServer, type AuthoredTargetServer } from "./authoredTargetServer.js";

interface CliOutcome {
  exitCode: number;
  passed: number;
  failed: number;
  tests: ExecutedTest[];
  output: string;
}

const REPOSITORY_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

const FILL_IN = ["  - type: { target: Full name, value: Ada }", "  - select: { target: Country, option: France }"];

function testFile(steps: string[], url = "/"): string {
  return ["fileType: silly-rabbit/test/v1", "name: checkout", `url: ${url}`, "steps:", ...steps, ""].join("\n");
}

function moduleFile(name: string, steps: string[]): string {
  return ["fileType: silly-rabbit/module/v1", `name: ${name}`, "steps:", ...steps, ""].join("\n");
}

async function writeSuite(files: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-authored-"));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(directory, name)), { recursive: true });
    await writeFile(join(directory, name), content);
  }
  return directory;
}

describe("authored YAML tests", () => {
  let server: AuthoredTargetServer;

  beforeAll(async () => {
    server = await startAuthoredTargetServer();
  });

  afterAll(async () => {
    await server.close();
  });

  beforeEach(() => {
    process.exitCode = undefined;
    vi.stubEnv("TARGET_BASE_URL", server.baseUrl);
    vi.stubEnv("ALLOWED_DOMAINS", server.host);
    vi.stubEnv("PROD_URL_PATTERNS", "");
    vi.stubEnv("TIMEOUT_MS", "4000");
    vi.stubEnv("INIT_CWD", REPOSITORY_ROOT);
  });

  afterEach(() => {
    process.exitCode = undefined;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function runCli(...argv: string[]): Promise<CliOutcome> {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await main(argv);
    const output = String(log.mock.calls.at(-1)?.[0]);
    log.mockRestore();
    const report = JSON.parse(output) as Omit<CliOutcome, "exitCode" | "output">;
    return { ...report, output, exitCode: Number(process.exitCode ?? 0) };
  }

  async function runSteps(steps: string[], url?: string): Promise<CliOutcome> {
    return runCli("--test", await writeSuite({ "checkout.yaml": testFile(steps, url) }));
  }

  function failure(outcome: CliOutcome): string {
    return outcome.tests[0]?.steps.find((step) => step.status === "failed")?.error ?? outcome.tests[0]?.error ?? "";
  }

  it("passes a multi-step test with modules and parameters and records resolved locators", async () => {
    const directory = await writeSuite({
      "checkout.yaml": testFile([
        "  - assert: { notVisible: Order confirmed }",
        "  - module: fill-in",
        "    with: { person: Ada, country: France }",
        "  - hover: Continue",
        "  - click: Continue",
        "  - press: { key: Tab, target: Full name }",
        "  - wait: 50",
        "  - assert: { visible: { role: heading, name: Order confirmed } }",
        "  - assert: { visible: Ada from France }",
        "  - assert: { url: /done }",
      ]),
      "modules/fill-in.yaml": moduleFile("fill-in", [
        "  - module: type-name",
        '    with: { person: "{{ params.person }}" }',
        '  - select: { target: Country, option: "{{ params.country }}" }',
        "  - assert: { count: { role: button, name: Continue, n: 1 } }",
      ]),
      "modules/type-name.yaml": moduleFile("type-name", ['  - type: { target: Full name, value: "{{ params.person }}" }']),
    });

    const outcome = await runCli("--test", directory);

    expect(failure(outcome)).toBe("");
    expect(outcome).toMatchObject({ exitCode: 0, passed: 1, failed: 0 });
    const steps = outcome.tests[0]?.steps ?? [];
    expect(steps.every((step) => step.status === "passed")).toBe(true);
    const typed = steps.find((step) => step.kind === "type");
    expect(typed?.origin).toEqual({ section: "steps", modules: ["fill-in", "type-name"] });
    expect(typed?.action).toEqual({ type: { target: "Full name", value: "Ada" } });
    expect(typed?.locator).toEqual({ strategy: "role", role: "textbox", name: "Full name", exact: true, visibleOnly: true });
    expect(steps[0]).toMatchObject({ kind: "navigate", url: `${server.baseUrl}/`, origin: { section: "url" } });
  });

  it("submits with the Enter key", async () => {
    const outcome = await runSteps([...FILL_IN, "  - press: { key: Enter, target: Full name }", "  - assert: { url: /done }"]);

    expect(outcome.exitCode).toBe(0);
  });

  it("waits for elements that render late", async () => {
    const outcome = await runSteps(["  - click: Late button", "  - assert: { visible: Late result }"], "/delayed");

    expect(failure(outcome)).toBe("");
    expect(outcome.exitCode).toBe(0);
  });

  it.each([
    ["changed text", "  - assert: { visible: Payment failed }"],
    ["wrong url", "  - assert: { url: /elsewhere }"],
    ["wrong count", "  - assert: { count: { role: listitem, name: Item, n: 0 } }\n  - assert: { count: { role: button, name: Twin, n: 3 } }"],
    ["element still visible", "  - assert: { notVisible: Order confirmed }"],
    ["unknown role", "  - assert: { notVisible: { role: buton, name: Continue } }"],
    ["unconfigured AI verifier", "  - assert: { ai: the order went through }"],
    ["missing click target", "  - click: Nowhere"],
    ["ambiguous click target", "  - click: Twin"],
    ["partial name", "  - click: Contin"],
    ["destructive click", "  - click: Delete account"],
    ["off-allowlist navigation", "  - navigate: https://blocked.invalid/"],
    ["off-allowlist link", "  - click: Leave site"],
  ])("fails with exit code 1 on %s and skips later steps", async (_label, step) => {
    vi.stubEnv("TIMEOUT_MS", "1500");

    const outcome = await runSteps(["  - click: Continue", step, "  - wait: 10"]);

    expect(outcome).toMatchObject({ exitCode: 1, passed: 0, failed: 1 });
    expect(failure(outcome)).not.toBe("");
    expect(outcome.tests[0]?.steps.at(-1)?.status).toBe("skipped");
  });

  it("fails on a module cycle with the chain in the message", async () => {
    const directory = await writeSuite({
      "checkout.yaml": testFile(["  - module: first"]),
      "first.yaml": moduleFile("first", ["  - module: second"]),
      "second.yaml": moduleFile("second", ["  - module: first"]),
    });

    const outcome = await runCli("--test", directory);

    expect(outcome.exitCode).toBe(1);
    expect(failure(outcome)).toBe("module cycle detected: first -> second -> first");
  });

  it.each([
    ["missing", "  - module: greet", "needs parameter"],
    ["unused", "  - module: greet\n    with: { person: Ada, typo: x }", "does not use parameter"],
  ])("fails on a %s module parameter", async (_label, step, message) => {
    const directory = await writeSuite({
      "checkout.yaml": testFile([step]),
      "greet.yaml": moduleFile("greet", ['  - click: "{{ params.person }}"']),
    });

    expect(failure(await runCli("--test", directory))).toContain(message);
  });

  it("never reports environment values", async () => {
    vi.stubEnv("CHECKOUT_PASSWORD", "hunter2-secret");

    const outcome = await runSteps([
      '  - type: { target: Password, value: "{{ env.CHECKOUT_PASSWORD }}" }',
      '  - assert: { visible: "{{ env.CHECKOUT_PASSWORD }}" }',
    ]);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.output).not.toContain("hunter2-secret");
    expect(outcome.tests[0]?.steps[1]?.action).toEqual({ type: { target: "Password", value: "{{ env.CHECKOUT_PASSWORD }}" } });
  });

  it("uses an injected AI verifier and fails closed on a negative verdict", async () => {
    const path = await writeSuite({ "checkout.yaml": testFile(["  - assert: { ai: the checkout form is shown }"]) });
    const suite = await loadSuite({ path, workingDirectory: path, environment: {} });
    const options = {
      baseUrl: server.baseUrl,
      allowedHosts: [server.host],
      productionUrlPatterns: [],
      timeoutMs: 2000,
      navigationTimeoutMs: 5000,
    };

    const accepted = await runSuite(suite, {
      ...options,
      aiVerifier: ({ ariaSnapshot }) => Promise.resolve({ passed: ariaSnapshot.includes("Checkout"), reason: "heading present" }),
    });
    const rejected = await runSuite(suite, { ...options, aiVerifier: () => Promise.resolve({ passed: false, reason: "no form" }) });

    expect(accepted[0]?.status).toBe("passed");
    expect(rejected[0]?.steps.at(-1)?.error).toContain("no form");
  });

  it("runs the sample tests folder against the bundled mock target when --test has no path", async () => {
    vi.stubEnv("TARGET_BASE_URL", "");
    vi.stubEnv("ALLOWED_DOMAINS", "");

    const outcome = await runCli("--test");

    expect(failure(outcome)).toBe("");
    expect(outcome).toMatchObject({ exitCode: 0, passed: 1 });
  });

  it("rejects an empty or invalid suite instead of passing", async () => {
    const empty = await writeSuite({});
    const typo = await writeSuite({ "checkout.yaml": testFile(["  - clik: Continue"]) });

    await expect(main(["--test", empty])).rejects.toThrow(/no test files/);
    await expect(main(["--test", typo])).rejects.toThrow(/unknown step "clik"/);
    await expect(main(["--test", empty, "--charter", "x"])).rejects.toThrow(/cannot be combined/);
  });
});
