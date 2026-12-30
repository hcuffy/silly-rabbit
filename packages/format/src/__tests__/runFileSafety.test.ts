import { lowerBudgetCap } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { describeFormatError, type FormatError } from "../errors.js";
import { parseRabbitRun } from "../parseRunFile.js";
import { resolveRunFile } from "../runFileResolution.js";
import { expectErrors, expectOk, lines } from "./helpers.js";

const FILE = "nightly.rabbit.yaml";
const HEAD = ["fileType: silly-rabbit/run/v1", "name: n"];
const SMOKE = [...HEAD, "mode: smoke"];

function errorsFor(...content: string[]): FormatError[] {
  return expectErrors(parseRabbitRun({ file: FILE, source: lines(...content) }));
}

function locations(errors: FormatError[]): [number, number][] {
  return errors.map((error) => [error.line, error.column]);
}

describe("parseRabbitRun — malformed YAML", () => {
  it.each([
    ["an unclosed flow sequence", [...SMOKE, "routes: { include: [/a }"], 4],
    ["a tab used for indentation", [...SMOKE, "budget:", "\tmaxSteps: 1"], 5],
    ["an unterminated quote where the file ends", [...SMOKE, 'profile: "open'], 5],
    ["a duplicated key", [...SMOKE, "name: again"], 4],
    ["a second document", [...SMOKE, "---", "name: other"], 4],
  ])("reports %s with the file and line", (_label, content, line) => {
    const [error] = errorsFor(...content);

    expect(error).toMatchObject({ file: FILE, line });
    expect(error?.column).toBeGreaterThanOrEqual(1);
    expect(describeFormatError(error!)).toMatch(new RegExp(`^${FILE}:${line}:\\d+: \\S`));
  });

  it("points at an alias whose anchor does not exist", () => {
    const [error] = errorsFor(...SMOKE, "profile: *missing");

    expect(error).toMatchObject({ line: 4, column: 10 });
    expect(error?.message).toContain("missing");
  });

  it("refuses an alias expansion bomb instead of expanding it", () => {
    const expand = (name: string, previous: string): string => `${name}: &${name} [${Array<string>(9).fill(`*${previous}`).join(", ")}]`;

    const errors = errorsFor(
      "fileType: silly-rabbit/run/v1",
      "name: n",
      "mode: charter",
      "a: &a [x, x, x, x, x, x, x, x, x]",
      expand("b", "a"),
      expand("c", "b"),
      "charters: *c",
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain("alias");
  });

  it.each([
    ["a list", "- smoke"],
    ["a bare scalar", "smoke"],
    ["only a comment", "# nothing here"],
  ])("rejects %s as the whole document", (_label, content) => {
    expect(errorsFor(content)[0]).toMatchObject({ file: FILE, line: 1 });
  });
});

describe("parseRabbitRun — unknown keys", () => {
  it.each([
    ["at the top level", [...SMOKE, "retries: 3"], { location: [4, 1], key: "retries" }],
    ["inside budget", [...SMOKE, "budget:", "  maxSteps: 1", "  maxConcurrentRuns: 9"], { location: [6, 3], key: "maxConcurrentRuns" }],
    ["inside routes", [...SMOKE, "routes:", "  allow: [/a]"], { location: [5, 3], key: "allow" }],
    ["named __proto__", [...SMOKE, "__proto__: { polluted: true }"], { location: [4, 1], key: "__proto__" }],
    ["written as a merge key", [...SMOKE, "<<: { mode: charter }"], { location: [4, 1], key: "<<" }],
  ])("rejects a key %s at its own position", (_label, content, { location, key }) => {
    const errors = errorsFor(...content);

    expect(locations(errors)).toEqual([location]);
    expect(errors[0]?.message).toContain(`unknown key "${key}"`);
    expect({}).not.toHaveProperty("polluted");
  });

  it("reports every unknown key in source order", () => {
    const errors = errorsFor(...SMOKE, "zeta: 1", "alpha: 2");

    expect(errors.map((error) => [error.line, error.message])).toEqual([
      [4, 'unknown key "zeta"'],
      [5, 'unknown key "alpha"'],
    ]);
  });
});

describe("parseRabbitRun — mode fields", () => {
  it("reports every field that contradicts smoke mode, each at its own line", () => {
    const errors = errorsFor(...SMOKE, "charters: [a]", "allowedActions:", "  kinds: [click]");

    expect(errors.map((error) => error.line)).toEqual([4, 6]);
    expect(errors[0]?.message).toContain('mode smoke does not take "charters"');
    expect(errors[1]?.message).toContain("allowedActions only applies to mode agent");
  });

  it.each(["charter", "agent"])("names the missing charters for mode %s", (mode) => {
    const errors = errorsFor(...HEAD, `mode: ${mode}`);

    expect(errors).toEqual([{ file: FILE, line: 1, column: 1, message: `missing required field "charters" for mode ${mode}` }]);
  });

  it.each([
    ["a single string", "charters: just one"],
    ["a null", "charters:"],
    ["a number entry", "charters: [1]"],
  ])("rejects charters given as %s, on the charters line", (_label, charters) => {
    expect(errorsFor(...HEAD, "mode: charter", charters)[0]?.line).toBe(4);
  });

  it("rejects more charters than one run file may start", () => {
    const tooMany = Array.from({ length: 21 }, (_value, index) => `  - charter ${index}`);

    expect(errorsFor(...HEAD, "mode: charter", "charters:", ...tooMany)[0]?.line).toBe(5);
  });
});

describe("parseRabbitRun — budgets and operator caps", () => {
  const OPERATOR_CAPS = { maxLlmCalls: 5, maxUsdPerRun: 0.5, maxSteps: 10 };

  it.each([
    ["above", "budget: { maxLlmCalls: 500, maxUsdPerRun: 100, maxSteps: 1000 }", OPERATOR_CAPS],
    ["below", "budget: { maxLlmCalls: 1, maxUsdPerRun: 0.1, maxSteps: 2 }", { maxLlmCalls: 1, maxUsdPerRun: 0.1, maxSteps: 2 }],
  ])("can only lower an operator cap when the file asks for a value %s it", (_label, budgetLine, effective) => {
    const [request] = resolveRunFile(expectOk(parseRabbitRun({ file: FILE, source: lines(...SMOKE, budgetLine) })));

    expect({
      maxLlmCalls: lowerBudgetCap(OPERATOR_CAPS.maxLlmCalls, request?.budget.maxLlmCalls),
      maxUsdPerRun: lowerBudgetCap(OPERATOR_CAPS.maxUsdPerRun, request?.budget.maxUsdPerRun),
      maxSteps: lowerBudgetCap(OPERATOR_CAPS.maxSteps, request?.budget.maxSteps),
    }).toEqual(effective);
  });

  it.each(["maxUsdPerRun: .inf", "maxUsdPerRun: .nan", "maxSteps: 1e308", "maxLlmCalls: 2.5", 'maxLlmCalls: "3"', "maxSteps: null"])(
    "rejects a budget that would not bound the run: %s",
    (setting) => {
      expect(errorsFor(...SMOKE, "budget:", `  ${setting}`)[0]?.line).toBe(5);
    },
  );

  it.each(["MAX_USD_PER_RUN: 100", "allowedDomains: [evil.example]", "productionUrlPatterns: []", "disableSafetyGuards: true"])(
    "offers no way to change an operator setting: %s",
    (setting) => {
      expect(errorsFor(...SMOKE, setting)[0]?.message).toContain("unknown key");
    },
  );
});

describe("parseRabbitRun — safe loading", () => {
  it.each(["!!js/function 'process.exit(1)'", "!!python/object:os.system 'id'"])("reads a custom tag as inert text: %s", (tagged) => {
    const run = expectOk(parseRabbitRun({ file: FILE, source: lines(...SMOKE, `profile: ${tagged}`) }));

    expect(typeof run.profile).toBe("string");
  });
});
