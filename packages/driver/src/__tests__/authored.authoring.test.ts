import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";
import { startAuthoringServer } from "./authoredAuthoringServer.js";
import { failure, runCli, testFile, writeSuite, type CliOutcome } from "./authoredHarness.js";
import type { AuthoredTargetServer } from "./authoredTargetServer.js";
import { createSpecWorkspace, runPlaywright } from "./playwrightSpecHarness.js";

const clicked = (id: string): string => `  - assert: { visible: clicked ${id} }`;

describe("authored YAML authoring power", () => {
  let server: AuthoredTargetServer;
  let artifacts: string;

  beforeAll(async () => {
    server = await startAuthoringServer();
  });

  afterAll(async () => {
    await server.close();
  });

  beforeEach(async () => {
    process.exitCode = undefined;
    artifacts = await writeSuite({});
    vi.stubEnv("TARGET_BASE_URL", server.baseUrl);
    vi.stubEnv("ALLOWED_DOMAINS", server.host);
    vi.stubEnv("PROD_URL_PATTERNS", "");
    vi.stubEnv("TIMEOUT_MS", "2000");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.exitCode = undefined;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function run(yaml: string, ...flags: string[]): Promise<CliOutcome> {
    const directory = await writeSuite({ "orders.yaml": yaml });
    return runCli("--test", directory, "--artifacts", artifacts, ...flags);
  }

  const steps = (lines: string[], header: string[] = [], url = "/"): string =>
    testFile(lines, url).replace("steps:", [...header, "steps:"].join("\n"));

  it.each(["Delete", "Place order"])("blocks %s unless the step or test opts in", async (name) => {
    const id = name === "Delete" ? "delete" : "place";

    const blocked = await run(steps([`  - click: ${name}`]));
    expect(blocked.exitCode).toBe(1);
    expect(failure(blocked)).toContain("allowDestructive: true");

    process.exitCode = undefined;
    const byStep = await run(steps([`  - click: ${name}`, "    allowDestructive: true", clicked(id)]));
    expect(failure(byStep)).toBe("");
    const byTest = await run(steps([`  - click: ${name}`, clicked(id)], ["allowDestructive: true"]));
    expect(failure(byTest)).toBe("");
    expect(byTest.exitCode).toBe(0);

    const overridden = await run(steps([`  - click: ${name}`, "    allowDestructive: false"], ["allowDestructive: true"]));
    expect(overridden.exitCode).toBe(1);
  });

  it("clicks the exact target among duplicates with nth, within and frame, and exports them", async () => {
    const yaml = steps([
      "  - click: Edit",
      "    within: { role: row, text: Order 42 }",
      clicked("edit-42"),
      "  - click: Edit",
      "    nth: 0",
      clicked("edit-41"),
      "  - click: Edit",
      '    within: { selector: "#archive" }',
      clicked("edit-old"),
      "  - click: Edit",
      "    within: { role: region, name: Archive }",
      "  - click: Edit",
      "    frame: iframe[title=Payment]",
      "  - assert: { visible: clicked framed }",
      "    frame: iframe[title=Payment]",
      "  - assert: { count: { role: button, name: Edit, n: 1 } }",
      "    within: { role: row, text: Order 41 }",
    ]);

    const outcome = await run(yaml);
    expect(failure(outcome)).toBe("");
    expect(outcome.exitCode).toBe(0);

    const workspace = await createSpecWorkspace();
    await writeFile(join(workspace, "orders.yaml"), yaml);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await main(["--export-playwright", join(workspace, "orders.yaml"), "--out", workspace]);
    const exported = await runPlaywright(workspace, {});
    expect(exported.output).toContain("1 passed");
  }, 60_000);

  it.each([
    ["an ambiguous target", "  - click: Edit", "visible elements match"],
    ["an out of range nth", "  - click: Edit\n    nth: 9", "out of range"],
    ["a missing container", "  - assert: { notVisible: Anything }\n    within: { selector: '#nowhere' }", "container is not visible"],
  ])("fails on %s", async (_label, step, message) => {
    const outcome = await run(steps([step]));

    expect(outcome.exitCode).toBe(1);
    expect(failure(outcome)).toContain(message);
  });

  it("reports a test that passes on retry as flaky", async () => {
    const yaml = steps(["  - assert: { visible: Ready }"], ["retries: 1"], "/flaky-yaml");
    const report = join(artifacts, "junit.xml");

    const outcome = await run(yaml, "--junit", report);

    expect(outcome).toMatchObject({ exitCode: 0, passed: 0, flaky: 1, failed: 0 });
    expect(outcome.tests[0]).toMatchObject({ status: "flaky", attempts: 2 });
    expect(await readFile(report, "utf8")).toContain("<flakyFailure");
  });

  it("applies --retries to tests that set none", async () => {
    const outcome = await run(steps(["  - assert: { visible: Ready }"], [], "/flaky-flag"), "--retries", "2");

    expect(outcome.tests[0]).toMatchObject({ status: "flaky", attempts: 2 });
  });

  it("saves a screenshot, trace and JUnit failure for a failing test", async () => {
    vi.stubEnv("ORDER_SECRET", "hunter2<secret>");
    const report = join(artifacts, "reports", "junit.xml");

    const outcome = await run(steps(["  - assert: { visible: '{{ env.ORDER_SECRET }}' }"]), "--junit", report);

    expect(outcome.exitCode).toBe(1);
    expect(outcome.tests[0]?.steps.at(-1)).toMatchObject({ failure: { expected: "visible" } });
    const saved = (outcome.tests[0] as { artifacts?: string[] }).artifacts ?? [];
    expect(saved.map((path) => path.split("/").at(-1)).sort()).toEqual(["failure.png", "trace.zip", "video.webm"]);
    for (const path of saved) {
      expect((await stat(path)).size).toBeGreaterThan(0);
    }
    const xml = await readFile(report, "utf8");
    expect(xml).toContain('failures="1"');
    expect(xml).toContain("step 2 (assert) failed");
    expect(xml).toContain("trace.zip");
    expect(xml).not.toContain("hunter2");
    expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toContain("trace.zip");
  });

  it("keeps nothing for a passing test by default and honours --trace always", async () => {
    await run(steps(["  - assert: { visible: Orders }"]));
    expect((await readdir(artifacts, { recursive: true })).filter((name) => /\.(zip|png|webm)$/.test(name))).toEqual([]);

    const traced = await run(steps(["  - assert: { visible: Orders }"]), "--trace", "always", "--no-video");
    expect((traced.tests[0] as { artifacts?: string[] }).artifacts).toEqual([expect.stringMatching(/trace\.zip$/)]);
  });

  it("signs in with a saved auth profile", async () => {
    const directory = await writeSuite({});
    await mkdir(directory, { recursive: true });
    const cookie = { name: "session", value: "ada", domain: "127.0.0.1", path: "/" };
    await writeFile(join(directory, "ada.json"), JSON.stringify({ cookies: [cookie], origins: [] }));
    vi.stubEnv("STORAGE_STATE_DIR", directory);

    const outcome = await run(steps(["  - assert: { visible: Signed in as Ada }"], ["authProfile: ada"], "/greeting"));

    expect(failure(outcome)).toBe("");
    expect(outcome.exitCode).toBe(0);
  });

  it("matches within.text exactly for clicks and assertions, in frames and in the export", async () => {
    const order4 = "    within: { role: row, text: Order 4 }";
    const framed = "    frame: iframe[title='Framed orders']";
    const yaml = steps(
      [
        "  - click: Edit",
        order4,
        clicked("row-4"),
        "  - assert: { visible: Open }",
        order4,
        "  - assert: { notVisible: Paid }",
        order4,
        "  - assert: { visible: Order 4 }",
        "    within: { role: listitem, text: Order 4 }",
        "  - assert: { notVisible: Order 42 }",
        "    within: { role: listitem, text: Order 4 }",
        "  - click: View",
        "    within: { role: listitem, text: Order 4 }",
        clicked("item-4"),
        "  - click: Open",
        `    within: { role: listitem, text: 'Bob''s "gift"' }`,
        clicked("quoted"),
        "  - click: Edit",
        order4,
        framed,
        "  - assert: { visible: clicked row-4 }",
        framed,
      ],
      [],
      "/similar",
    );

    const outcome = await run(yaml);
    expect(failure(outcome)).toBe("");

    const workspace = await createSpecWorkspace();
    await writeFile(join(workspace, "similar.yaml"), yaml);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await main(["--export-playwright", join(workspace, "similar.yaml"), "--out", workspace]);
    expect((await runPlaywright(workspace, {})).output).toContain("1 passed");
  }, 60_000);

  it.each([
    ["a destructive click", "/", "  - click: Delete"],
    ["a blocked navigation", "/foreign", "  - click: Leave site"],
    ["an off-allowlist navigate", "/", "  - navigate: http://blocked.invalid/"],
    ["an off-allowlist frame assertion", "/foreign", "  - assert: { visible: Edit }\n    frame: iframe[title=Foreign]"],
    ["an off-allowlist frame negative assertion", "/foreign", "  - assert: { notVisible: Nothing }\n    frame: iframe[title=Foreign]"],
  ])("never retries %s", async (_label, url, step) => {
    const outcome = await run(steps([step], ["retries: 2"], url));

    expect(outcome).toMatchObject({ exitCode: 1, flaky: 0, failed: 1 });
    expect(outcome.tests[0]).toMatchObject({ attempts: 1 });
  });

  it("keeps every result and warns when artifacts cannot be written", async () => {
    const blocker = join(artifacts, "not-a-directory");
    await writeFile(blocker, "");
    const directory = await writeSuite({
      "a.yaml": testFile(["  - assert: { visible: Missing }"]),
      "b.yaml": testFile(["  - assert: { visible: Orders }"]),
    });

    const outcome = await runCli("--test", directory, "--artifacts", blocker, "--trace", "always");

    expect(outcome).toMatchObject({ exitCode: 1, passed: 1, failed: 1 });
    expect(failure(outcome)).toContain("toBeVisible");
    expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toContain("could not save trace");
  });

  it("creates no folders when nothing is kept", async () => {
    await run(steps(["  - assert: { visible: Orders }"]));

    expect(await readdir(artifacts, { recursive: true })).toEqual([]);
  });

  it("never leaks any line of a multi-line secret", async () => {
    vi.stubEnv("MULTI_SECRET", "first-secret-line\nsecond-secret-line");

    const outcome = await run(steps(['  - click: "{{ env.MULTI_SECRET }}"']));

    const printed = [outcome.output, ...vi.mocked(console.error).mock.calls.flat().map(String)].join("\n");
    expect(outcome.exitCode).toBe(1);
    expect(printed).not.toContain("first-secret-line");
  });

  it("rejects test-only flags without --test and bad values", async () => {
    await expect(main(["--charter", "x", "--run", "y", "--retries", "1"])).rejects.toThrow(/--retries can only be used with --test/);
    await expect(run(steps(["  - wait: 1"]), "--retries", "-1")).rejects.toThrow();
    await expect(run(steps(["  - wait: 1"]), "--trace", "sometimes")).rejects.toThrow(/--trace must be one of/);
  });
});
