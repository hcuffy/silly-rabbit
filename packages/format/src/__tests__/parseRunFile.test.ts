import { describe, expect, it } from "vitest";
import { parseRabbitRun } from "../parseRunFile.js";
import { peekRabbitFileType } from "../peekFileType.js";
import { resolveRunFile } from "../runFileResolution.js";
import { expectErrors, expectOk, lines } from "./helpers.js";

const CHARTER_FILE = lines(
  "fileType: silly-rabbit/run/v1",
  "name: nightly locations",
  "mode: charter",
  "target: https://staging.example.com",
  "profile: staging",
  "charters:",
  "  - test the locations flow",
  "  - test the reports flow",
  "routes:",
  "  include: [/locations]",
  "  exclude: [/admin/**, /logout]",
  "budget: { maxLlmCalls: 10, maxUsdPerRun: 0.25, maxSteps: 20 }",
);

const SMOKE_FILE = lines("fileType: silly-rabbit/run/v1", "name: quick smoke", "mode: smoke", "target: https://staging.example.com");

function errorsFor(...content: string[]) {
  return expectErrors(parseRabbitRun({ file: "run.rabbit.yaml", source: lines(...content) }));
}

const VALID_HEAD = ["fileType: silly-rabbit/run/v1", "name: n"];

describe("parseRabbitRun", () => {
  it("parses a charter run file with every field", () => {
    const run = expectOk(parseRabbitRun({ file: "nightly.rabbit.yaml", source: CHARTER_FILE }));

    expect(run).toMatchObject({
      name: "nightly locations",
      mode: "charter",
      target: "https://staging.example.com",
      profile: "staging",
      charters: ["test the locations flow", "test the reports flow"],
      routes: { include: ["/locations"], exclude: ["/admin/**", "/logout"] },
      budget: { maxLlmCalls: 10, maxUsdPerRun: 0.25, maxSteps: 20 },
    });
  });

  it("parses a minimal smoke run file", () => {
    expect(expectOk(parseRabbitRun({ file: "s.rabbit.yaml", source: SMOKE_FILE })).mode).toBe("smoke");
  });

  it("requires an explicit mode", () => {
    const [error] = errorsFor(...VALID_HEAD, "charters: [x]");
    expect(error?.message).toMatch(/expected one of .*smoke.*charter/);
  });

  it("rejects an unknown mode", () => {
    expect(errorsFor(...VALID_HEAD, "mode: explore")[0]?.line).toBe(3);
  });

  it("charter mode requires charters, reported at the file location of the mode block", () => {
    const [error] = errorsFor(...VALID_HEAD, "mode: charter");
    expect(error?.message).toBe('missing required field "charters" for mode charter');
  });

  it("agent mode requires charters like charter mode", () => {
    const [error] = errorsFor(...VALID_HEAD, "mode: agent");
    expect(error?.message).toBe('missing required field "charters" for mode agent');
    const parsed = expectOk(
      parseRabbitRun({
        file: "run.rabbit.yaml",
        source: lines(...VALID_HEAD, "mode: agent", "charters: [sign in and open the list]"),
      }),
    );
    expect(parsed.mode).toBe("agent");
  });

  it("smoke mode rejects charters and points at the offending key", () => {
    const [error] = errorsFor(...VALID_HEAD, "mode: smoke", "charters: [x]");
    expect(error?.line).toBe(4);
    expect(error?.message).toContain("mode smoke does not take");
  });

  it("rejects an empty charters list and blank charter text", () => {
    expect(errorsFor(...VALID_HEAD, "mode: charter", "charters: []")).not.toHaveLength(0);
    expect(errorsFor(...VALID_HEAD, "mode: charter", 'charters: [""]')).not.toHaveLength(0);
  });

  it("rejects non-http targets", () => {
    expect(errorsFor(...VALID_HEAD, "mode: smoke", "target: file:///etc/passwd")).not.toHaveLength(0);
    expect(errorsFor(...VALID_HEAD, "mode: smoke", "target: not a url")).not.toHaveLength(0);
  });

  it("rejects unknown keys with their line, including allowedDomains (a run file cannot widen its own allowlist)", () => {
    const [error] = errorsFor(...VALID_HEAD, "mode: smoke", "allowedDomains: [evil.example]");
    expect(error).toMatchObject({ line: 4, message: 'unknown key "allowedDomains"' });
  });

  it("rejects the wrong fileType", () => {
    expect(errorsFor("fileType: silly-rabbit/test/v1", "name: n", "mode: smoke")[0]?.line).toBe(1);
  });

  it("rejects bad route paths and budgets", () => {
    expect(errorsFor(...VALID_HEAD, "mode: smoke", "routes: { include: [/a/*] }")).not.toHaveLength(0);
    expect(errorsFor(...VALID_HEAD, "mode: smoke", "routes: { exclude: [admin] }")).not.toHaveLength(0);
    expect(errorsFor(...VALID_HEAD, "mode: smoke", "budget: { maxLlmCalls: 0 }")).not.toHaveLength(0);
    expect(errorsFor(...VALID_HEAD, "mode: smoke", "budget: { maxUsdPerRun: -1 }")).not.toHaveLength(0);
  });

  it("reports YAML syntax errors with a line and never throws", () => {
    const [error] = errorsFor(...VALID_HEAD, "mode: [smoke");
    expect(error?.line).toBeGreaterThanOrEqual(3);
  });

  it("reports an empty file", () => {
    expect(expectErrors(parseRabbitRun({ file: "e.rabbit.yaml", source: "" }))[0]?.message).toBe("file is empty");
  });

  it("rejects an API-key-looking value without repeating it", () => {
    const [error] = errorsFor(...VALID_HEAD, "mode: charter", "charters: [sk-ant-api03-abcdefghijklmnopqrstuvwxyz]");
    expect(error?.message).toContain("looks like an API key");
    expect(error?.message).not.toContain("abcdefghijklmnopqrstuvwxyz");
  });
});

describe("resolveRunFile", () => {
  it("expands a charter file into one request per charter with the shared scope and budget", () => {
    const requests = resolveRunFile(expectOk(parseRabbitRun({ file: "n.rabbit.yaml", source: CHARTER_FILE })));

    expect(requests.map((request) => request.charter)).toEqual(["test the locations flow", "test the reports flow"]);
    for (const request of requests) {
      expect(request).toMatchObject({
        mode: "charter",
        target: "https://staging.example.com",
        profile: "staging",
        routes: { include: ["/locations"], exclude: ["/admin/**", "/logout"] },
        budget: { maxLlmCalls: 10, maxUsdPerRun: 0.25, maxSteps: 20 },
      });
    }
  });

  it("expands a smoke file into one request with a generated charter and empty scope", () => {
    const requests = resolveRunFile(expectOk(parseRabbitRun({ file: "s.rabbit.yaml", source: SMOKE_FILE })));

    expect(requests).toEqual([
      {
        mode: "smoke",
        charter: "smoke check: quick smoke",
        target: "https://staging.example.com",
        profile: undefined,
        routes: { include: [], exclude: [] },
        budget: {},
      },
    ]);
  });
});

describe("recordVideo", () => {
  it("is optional, carried through resolution, and must be a boolean", () => {
    const withoutVideo = expectOk(parseRabbitRun({ file: "run.rabbit.yaml", source: SMOKE_FILE }));
    const withVideoOff = expectOk(parseRabbitRun({ file: "run.rabbit.yaml", source: lines(SMOKE_FILE, "recordVideo: false") }));

    expect(resolveRunFile(withoutVideo)[0]?.recordVideo).toBeUndefined();
    expect(resolveRunFile(withVideoOff)[0]?.recordVideo).toBe(false);
    expect(errorsFor(...VALID_HEAD, "mode: smoke", "recordVideo: yes please")).not.toHaveLength(0);
  });
});

describe("allowedActions", () => {
  const AGENT_HEAD = [...VALID_HEAD, "mode: agent", "target: https://staging.example.com", "charters: [reach the settings page]"];

  it("is parsed for an agent run file and carried through resolution to every request", () => {
    const run = expectOk(
      parseRabbitRun({
        file: "agent.rabbit.yaml",
        source: lines(
          ...AGENT_HEAD,
          "allowedActions:",
          "  kinds: [click, fill]",
          "  targets:",
          '    - { role: button, name: "Save*" }',
          "    - { name: Search }",
        ),
      }),
    );

    const allowed = { kinds: ["click", "fill"], targets: [{ role: "button", name: "Save*" }, { name: "Search" }] };
    expect(run.allowedActions).toEqual(allowed);
    expect(resolveRunFile(run).map((request) => request.allowedActions)).toEqual([allowed]);
  });

  it("is optional and resolves to undefined", () => {
    const run = expectOk(parseRabbitRun({ file: "agent.rabbit.yaml", source: lines(...AGENT_HEAD) }));
    expect(resolveRunFile(run)[0]?.allowedActions).toBeUndefined();
  });

  it.each(["smoke", "charter"])("is rejected for mode %s instead of being silently ignored, pointing at allowedActions", (mode) => {
    const extra = mode === "charter" ? ["charters: [x]"] : [];
    const [error] = errorsFor(...VALID_HEAD, `mode: ${mode}`, ...extra, "allowedActions:", "  kinds: [click]");
    expect(error?.message).toMatch(/allowedActions only applies to mode agent/);
  });

  it.each([
    ["an empty object", ["allowedActions: {}"]],
    ["an unknown action kind", ["allowedActions:", "  kinds: [teleport]"]],
    ["an empty target", ["allowedActions:", "  targets:", "    - {}"]],
    ["an unknown key", ["allowedActions:", "  kinds: [click]", "  extra: true"]],
    ["an empty kinds list", ["allowedActions:", "  kinds: []"]],
  ])("rejects %s", (_label, allowedActionsLines) => {
    expect(errorsFor(...AGENT_HEAD, ...allowedActionsLines)).not.toHaveLength(0);
  });
});

describe("peekRabbitFileType", () => {
  it("reads the fileType of valid YAML and returns undefined for anything unreadable", () => {
    expect(peekRabbitFileType(SMOKE_FILE)).toBe("silly-rabbit/run/v1");
    expect(peekRabbitFileType("fileType: [")).toBeUndefined();
    expect(peekRabbitFileType("- a\n- b\n")).toBeUndefined();
    expect(peekRabbitFileType("name: no file type\n")).toBeUndefined();
  });
});
