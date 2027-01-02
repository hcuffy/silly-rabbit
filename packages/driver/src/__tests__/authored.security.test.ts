import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { FILL_IN, failure, runSteps, testFile, useAuthoredTarget, writeSuite, type CliOutcome } from "./authoredHarness.js";

const DRIVER_DIRECTORY = fileURLToPath(new URL("../../", import.meta.url));

describe("authored test safety and reporting", () => {
  useAuthoredTarget();

  it("runs clicks and key presses under tsx, as the explore script does", async () => {
    const path = await writeSuite({
      "checkout.yaml": testFile([...FILL_IN, "  - click: Continue", "  - press: { key: Enter, target: Full name }", "  - press: Enter"]),
    });
    const { stdout } = await promisify(execFile)("pnpm", ["exec", "tsx", "src/cli.ts", "--test", path], {
      cwd: DRIVER_DIRECTORY,
      env: process.env,
    }).catch((error: { stdout: string }) => error);
    const report = JSON.parse(stdout) as Omit<CliOutcome, "exitCode" | "output">;

    expect(report.tests[0]?.steps.filter((step) => step.error)).toEqual([]);
    expect(report).toMatchObject({ passed: 1, failed: 0 });
  });

  it.each(["failed", "passed", "fail", "status"])("exits 1 for a failed test when an environment value is %s", async (value) => {
    vi.stubEnv("EXPECTED", value);

    const outcome = await runSteps(['  - assert: { visible: "{{ env.EXPECTED }}" }']);

    expect(outcome).toMatchObject({ exitCode: 1, passed: 0, failed: 1 });
    expect(outcome.tests[0]?.status).toBe("failed");
  });

  it.each([
    ["a line feed on a button", '{ key: "\\n", target: Delete account }', "not permitted"],
    ["a carriage return on a button", '{ key: "\\r", target: Delete account }', "not permitted"],
    ["NumpadEnter", "{ key: NumpadEnter, target: Delete account }", "not permitted"],
    ["a modified Enter", "{ key: Control+Enter, target: Delete account }", "not permitted"],
    ["Enter on a shadow DOM button", "{ key: Enter, target: Delete shadow }", "destructive pattern"],
    ["Enter on an option", "{ key: Enter, target: Delete option }", "destructive pattern"],
    ["Space on an option", "{ key: Space, target: Delete option }", "destructive pattern"],
  ])("refuses %s before it activates anything", async (_label, press, message) => {
    const outcome = await runSteps([`  - press: ${press}`]);

    expect(outcome.exitCode).toBe(1);
    expect(failure(outcome)).toContain(message);
  });

  it.each([
    ["a shadow DOM button", ["  - press: { key: Tab, target: Leave site }", "  - press: Enter"]],
    ["a shadow DOM form", ["  - click: Shadow field", "  - press: Enter"]],
    ["an option", ["  - press: { key: Tab, target: Delete option }", "  - press: Enter"]],
    ["an active descendant", ["  - press: { key: Home, target: Actions }", "  - press: Enter"]],
  ])("guards an untargeted Enter while focus is on %s", async (_label, steps) => {
    const outcome = await runSteps(steps);

    expect(outcome.exitCode).toBe(1);
    expect(failure(outcome)).toContain("destructive pattern");
  });

  it.each([
    ["form encoded", "Hunter2! x"],
    ["locator escaped", "Hunt'er2\\z"],
    ["quoted", 'Hunt"er <2>'],
  ])("redacts a %s credential", async (_label, secret) => {
    vi.stubEnv("TIMEOUT_MS", "1500");
    vi.stubEnv("CHECKOUT_PASSWORD", secret);

    const outcome = await runSteps([
      '  - type: { target: Passphrase, value: "{{ env.CHECKOUT_PASSWORD }}" }',
      "  - press: { key: Enter, target: Passphrase }",
      "  - assert: { url: /never }",
      '  - assert: { visible: "{{ env.CHECKOUT_PASSWORD }}" }',
    ]);
    const locatorOutcome = await runSteps(['  - assert: { visible: "{{ env.CHECKOUT_PASSWORD }}" }']);

    expect(failure(outcome)).toContain("passphrase={{ env.CHECKOUT_PASSWORD }}");
    expect(failure(locatorOutcome)).toContain("getByText('{{ env.CHECKOUT_PASSWORD }}'");
  });
});
