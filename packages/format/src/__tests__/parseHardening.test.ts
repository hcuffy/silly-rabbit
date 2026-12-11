import { describe, expect, it } from "vitest";
import { parseRabbitConfig } from "../parseConfigFile.js";
import { parseRabbitTest } from "../parseTestFile.js";
import { expectErrors, expectOk, lines } from "./helpers.js";

const HEAD = ["fileType: silly-rabbit/test/v1", "name: t"];

function testErrors(content: string[], env: Record<string, string | undefined> = {}) {
  return expectErrors(parseRabbitTest({ file: "t.rabbit.yaml", source: lines(...content), env }));
}

function configErrors(...content: string[]) {
  return expectErrors(parseRabbitConfig({ file: "rabbit.config.yaml", source: lines(...content) }));
}

describe("templating hardening", () => {
  it.each(["constructor", "__proto__", "toString", "hasOwnProperty"])("env.%s is not read from the object prototype", (name) => {
    const [error] = testErrors([...HEAD, "steps:", `  - click: "{{ env.${name} }}"`]);

    expect(error?.message).toBe(`environment variable ${name} is not set`);
  });

  it("an env value that contains a template expression is not expanded again", () => {
    const source = lines(...HEAD, "steps:", '  - click: "{{ env.A }}"');
    const result = expectOk(parseRabbitTest({ file: "t.rabbit.yaml", source, env: { A: "{{ env.B }}", B: "expanded" } }));

    expect(result.test.steps).toEqual([{ click: "{{ env.B }}" }]);
  });

  it("a missing variable inside a block literal reports the line of the expression", () => {
    const [error] = testErrors([
      ...HEAD,
      "steps:",
      "  - type:",
      "      target: Bio",
      "      value: |",
      "        first line",
      "        {{ env.NOPE }}",
    ]);

    expect(error?.line).toBe(8);
  });

  it("an unterminated expression is reported", () => {
    const [error] = testErrors([...HEAD, "steps:", '  - click: "Save {{ env.A"']);

    expect(error?.message).toContain("unterminated");
  });
});

describe("parser robustness", () => {
  it("CRLF line endings keep line numbers correct", () => {
    const source = ["fileType: silly-rabbit/test/v1", "name: t", "steps:", "  - wait: 99999"].join("\r\n");
    const [error] = expectErrors(parseRabbitTest({ file: "t.rabbit.yaml", source, env: {} }));

    expect(error?.line).toBe(4);
  });

  it("an alias bomb returns an error instead of throwing", () => {
    const content = ["l0: &l0 [x, x, x, x, x, x, x, x, x, x]"];
    for (let level = 1; level <= 7; level += 1) {
      content.push(`l${level}: &l${level} [${Array.from({ length: 10 }, () => `*l${level - 1}`).join(", ")}]`);
    }

    expect(testErrors(content)).toHaveLength(1);
    expect(configErrors(...content)).toHaveLength(1);
  });

  it("errors come back sorted by line", () => {
    const errors = testErrors(["steps:", "  - wait: 0", "name: 5"]);
    const sortedLines = errors.map((error) => error.line);

    expect(sortedLines).toEqual([...sortedLines].sort((left, right) => left - right));
  });
});

describe("value hardening", () => {
  it("a protocol-relative url is rejected", () => {
    expect(testErrors([...HEAD, "url: //evil.example/", "steps:", "  - click: A"])[0]?.line).toBe(3);
  });

  it.each(["../../etc/passwd", "a/b", ".hidden"])("module name %s is rejected", (name) => {
    expect(testErrors([...HEAD, "steps:", `  - module: ${JSON.stringify(name)}`])[0]?.line).toBe(4);
  });

  it("non-http base URLs are rejected in config", () => {
    expect(configErrors("allowedDomains: [x]", "baseUrl: file:///etc/passwd")[0]?.line).toBe(2);
    expect(configErrors("allowedDomains: [x]", "baseUrl: 'javascript:alert(1)'")[0]?.line).toBe(2);
  });
});

describe("secret scan: keys never echoed, legitimate values never flagged", () => {
  const SECRET = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";

  it("a secret in a mapping key position is rejected and not echoed", () => {
    const errors = configErrors(
      "allowedDomains: [x]",
      "providers:",
      `  ${SECRET}:`,
      "    kind: openai",
      "    apiKeyEnv: A",
      "    tiers: { fast: a, medium: b }",
    );

    expect(errors.map((error) => error.message).join("\n")).not.toContain(SECRET);
    expect(errors[0]?.line).toBe(3);
  });

  it("an unknown key whose name looks like an API key is not echoed", () => {
    const errors = configErrors("allowedDomains: [x]", `${SECRET}: 1`);

    expect(errors.map((error) => error.message).join("\n")).not.toContain(SECRET);
  });

  it.each([
    "Qwen3-VL-235B-A22B-Instruct-Q4_K_M-experimental-v2",
    "Llama-3-70B-Instruct-Turbo-Free-Endpoint-01",
    "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
    "meta-llama/Llama-3.3-70B-Instruct-Turbo",
  ])("model id %s is accepted", (model) => {
    const source = lines(
      "allowedDomains: [localhost]",
      "providers:",
      "  local:",
      "    kind: openai-compatible",
      "    baseUrl: http://localhost:1/v1",
      `    tiers: { fast: "${model}", medium: "${model}" }`,
    );

    expectOk(parseRabbitConfig({ file: "rabbit.config.yaml", source }));
  });

  it("a long URL path containing sk- is accepted", () => {
    const source = lines("allowedDomains: [example.com]", "baseUrl: https://example.com/sk-some-very-long-path-segment-with-things");

    expectOk(parseRabbitConfig({ file: "rabbit.config.yaml", source }));
  });
});
