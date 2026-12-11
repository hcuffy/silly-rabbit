import { describe, expect, it } from "vitest";
import { parseRabbitConfig } from "../parseConfigFile.js";
import { expectErrors, expectOk, lines } from "./helpers.js";

const SPEC_CONFIG = lines(
  "baseUrl: http://localhost:5173",
  "allowedDomains: [localhost]",
  "provider: anthropic-default",
  "providers:",
  "  anthropic-default:",
  "    kind: anthropic",
  "    apiKeyEnv: ANTHROPIC_API_KEY",
  "    tiers: { fast: model-a, medium: model-b }",
  "  local:",
  "    kind: openai-compatible",
  "    baseUrl: http://localhost:11434/v1",
  "    apiKeyEnv: OLLAMA_API_KEY",
  "    tiers: { fast: qwen3-vl, medium: qwen3-vl }",
  "    prices: { qwen3-vl: { input: 0, output: 0 } }",
  "budget: { maxUsdPerRun: 1.00, maxLlmCalls: 50, maxSteps: 200 }",
);

function errorsFor(...content: string[]) {
  return expectErrors(parseRabbitConfig({ file: "rabbit.config.yaml", source: lines(...content) }));
}

describe("parseRabbitConfig", () => {
  it("parses the spec example", () => {
    const config = expectOk(parseRabbitConfig({ file: "rabbit.config.yaml", source: SPEC_CONFIG }));

    expect(config.provider).toBe("anthropic-default");
    expect(config.providers?.["local"]?.prices?.["qwen3-vl"]).toEqual({ input: 0, output: 0 });
    expect(config.budget).toEqual({ maxUsdPerRun: 1, maxLlmCalls: 50, maxSteps: 200 });
  });

  it("allowedDomains is required and must not be empty", () => {
    expect(errorsFor("baseUrl: http://localhost")[0]?.message).toBe('missing required field "allowedDomains"');
    expect(errorsFor("allowedDomains: []")[0]?.line).toBe(1);
  });

  it.each(["*.com", "*.io", "*"])("allowedDomains rejects the top-level wildcard %s", (pattern) => {
    const [error] = errorsFor(`allowedDomains: ["${pattern}"]`);

    expect(error?.line).toBe(1);
  });

  it("allowedDomains accepts a wildcard under a registrable domain", () => {
    expectOk(
      parseRabbitConfig({ file: "rabbit.config.yaml", source: lines('allowedDomains: ["*.example.com"]', "baseUrl: https://app.example.com") }),
    );
  });

  it("baseUrl host must be covered by allowedDomains", () => {
    const [error] = errorsFor("allowedDomains: [example.com]", "baseUrl: https://other.test/");

    expect(error?.line).toBe(2);
    expect(error?.message).toContain('"other.test"');
  });

  it("a wildcard does not cover the bare parent domain or lookalike suffixes", () => {
    expect(errorsFor('allowedDomains: ["*.example.com"]', "baseUrl: https://example.com")[0]?.line).toBe(2);
    expect(errorsFor('allowedDomains: ["*.example.com"]', "baseUrl: https://evilexample.com")[0]?.line).toBe(2);
  });

  it("allowedDomains entries must be bare domains", () => {
    const [error] = errorsFor("allowedDomains:", "  - https://example.com/path");

    expect(error?.line).toBe(2);
  });

  it.each([
    "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
    "sk-proj-abcdefghijklmnopqrstuvwxyz",
    "AIzaSyA1234567890abcdefghijklmnopqrstuv",
    "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF",
  ])("a value that looks like an API key is rejected without echoing it: %s", (secret) => {
    const [error] = errorsFor(
      "allowedDomains: [localhost]",
      "providers:",
      "  main:",
      "    kind: openai",
      `    apiKeyEnv: ${secret}`,
      "    tiers: { fast: a, medium: b }",
    );

    expect(error).toMatchObject({ line: 5 });
    expect(error?.message).toContain("looks like an API key");
    expect(error?.message).not.toContain(secret);
  });

  it("a key named apiKey points the user to apiKeyEnv", () => {
    const [error] = errorsFor(
      "allowedDomains: [localhost]",
      "providers:",
      "  main:",
      "    kind: openai",
      "    apiKey: short",
      "    apiKeyEnv: OPENAI_API_KEY",
      "    tiers: { fast: a, medium: b }",
    );

    expect(error?.message).toContain("apiKeyEnv");
  });

  it("apiKeyEnv must be a variable name", () => {
    const [error] = errorsFor(
      "allowedDomains: [localhost]",
      "providers:",
      "  main:",
      "    kind: openai",
      "    apiKeyEnv: not a name",
      "    tiers: { fast: a, medium: b }",
    );

    expect(error?.message).toContain("NAME of an environment variable");
  });

  it("provider must exist under providers", () => {
    const [error] = errorsFor("allowedDomains: [localhost]", "provider: missing");

    expect(error).toMatchObject({ line: 2 });
    expect(error?.message).toContain('"missing" is not defined');
  });

  it("openai-compatible needs baseUrl; anthropic and openai need apiKeyEnv", () => {
    const [compatible] = errorsFor("allowedDomains: [x]", "providers:", "  a:", "    kind: openai-compatible", "    tiers: { fast: a, medium: b }");
    const [anthropic] = errorsFor("allowedDomains: [x]", "providers:", "  a:", "    kind: anthropic", "    tiers: { fast: a, medium: b }");

    expect(compatible?.message).toContain("baseUrl");
    expect(anthropic?.message).toContain("apiKeyEnv");
  });

  it("budget values must be positive", () => {
    expect(errorsFor("allowedDomains: [x]", "budget: { maxSteps: 0 }")[0]?.line).toBe(2);
    expect(errorsFor("allowedDomains: [x]", "budget: { maxUsdPerRun: -1 }")[0]?.line).toBe(2);
  });

  it("prices must be non-negative numbers", () => {
    const [error] = errorsFor(
      "allowedDomains: [x]",
      "providers:",
      "  a:",
      "    kind: openai-compatible",
      "    baseUrl: http://localhost:1/v1",
      "    tiers: { fast: m, medium: m }",
      "    prices: { m: { input: -1, output: 0 } }",
    );

    expect(error?.line).toBe(7);
  });
});
