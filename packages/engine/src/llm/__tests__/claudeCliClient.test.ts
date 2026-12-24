import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildClaudeCliEnvironment,
  createClaudeCliClient,
  resolveCliModelAlias,
  runClaudeCliProcess,
  type ClaudeCliRunner,
} from "../claudeCliClient.js";
import { ProviderRequestError } from "../providerErrors.js";

const TOOL = { name: "submit_verdict", description: "d", input_schema: { type: "object" as const, properties: { verdict: { type: "string" } } } };

function cliOutput(
  result: string,
  usage = { input_tokens: 3, cache_creation_input_tokens: 100, cache_read_input_tokens: 7, output_tokens: 9 },
): string {
  return JSON.stringify({ type: "result", subtype: "success", is_error: false, result, usage });
}

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("createClaudeCliClient", () => {
  it("passes a fixed argument array and the prompt over stdin, never in the arguments", async () => {
    const runner = vi.fn<ClaudeCliRunner>(() => Promise.resolve(cliOutput('{"verdict":"ok"}', undefined)));
    const client = createClaudeCliClient({ executable: "claude", runner });
    const response = await client.messages.create({
      model: "claude-cli:haiku",
      max_tokens: 100,
      tools: [TOOL],
      tool_choice: { type: "tool", name: "submit_verdict" },
      messages: [{ role: "user", content: "hello $(touch /tmp/pwned) `id`" }],
    });

    const invocation = runner.mock.calls[0]?.[0];
    expect(invocation?.arguments).toEqual([
      "-p",
      "--output-format",
      "json",
      "--model",
      "haiku",
      "--tools",
      "",
      "--no-session-persistence",
      "--strict-mcp-config",
    ]);
    expect(invocation?.arguments.join(" ")).not.toContain("hello");
    expect(invocation?.input).toContain("hello $(touch /tmp/pwned)");
    expect(invocation?.input).toContain("submit_verdict");
    expect(response.content).toEqual([{ type: "tool_use", name: "submit_verdict", input: { verdict: "ok" } }]);
  });

  it("sums cached input tokens into the usage and parses fenced JSON", async () => {
    const runner = vi.fn(() => Promise.resolve(cliOutput('```json\n{"verdict":"fenced"}\n```')));
    const client = createClaudeCliClient({ runner });
    const response = await client.messages.create({
      model: "claude-cli:sonnet",
      max_tokens: 100,
      tools: [TOOL],
      tool_choice: { type: "tool", name: "submit_verdict" },
      messages: [{ role: "user", content: "x" }],
    });
    expect(response.usage).toEqual({ input_tokens: 110, output_tokens: 9 });
    expect(response.content[0]?.input).toEqual({ verdict: "fenced" });
  });

  it("returns plain text when no tool is forced", async () => {
    const client = createClaudeCliClient({ runner: () => Promise.resolve(cliOutput("plain answer")) });
    const response = await client.messages.create({ model: "claude-cli:opus", max_tokens: 10, messages: [{ role: "user", content: "x" }] });
    expect(response.content).toEqual([{ type: "text", text: "plain answer" }]);
  });

  it("rejects image input and unsupported model aliases", async () => {
    const client = createClaudeCliClient({ runner: () => Promise.resolve(cliOutput("x")) });
    await expect(
      client.messages.create({
        model: "claude-cli:haiku",
        max_tokens: 10,
        messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AA" } }] }],
      }),
    ).rejects.toThrow(/image input is not supported/);
    expect(() => resolveCliModelAlias("claude-cli:haiku; rm -rf /")).toThrow(ProviderRequestError);
  });

  it("surfaces a CLI-reported error and unparseable output as provider errors", async () => {
    const errored = createClaudeCliClient({
      runner: () => Promise.resolve(JSON.stringify({ is_error: true, result: "not logged in" })),
    });
    await expect(errored.messages.create({ model: "claude-cli:haiku", max_tokens: 1, messages: [{ role: "user", content: "x" }] })).rejects.toThrow(
      /not logged in/,
    );
    const garbled = createClaudeCliClient({ runner: () => Promise.resolve("not json") });
    await expect(garbled.messages.create({ model: "claude-cli:haiku", max_tokens: 1, messages: [{ role: "user", content: "x" }] })).rejects.toThrow(
      /expected JSON result/,
    );
  });
});

describe("runClaudeCliProcess (real execFile against a fake executable)", () => {
  async function writeFakeExecutable(source: string): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), "fake-claude-"));
    temporaryDirectories.push(directory);
    const executable = join(directory, "fake-claude.mjs");
    await writeFile(executable, `#!/usr/bin/env node\n${source}`);
    await chmod(executable, 0o755);
    return executable;
  }

  it("delivers the prompt on stdin, passes arguments verbatim and scrubs provider keys from the child environment", async () => {
    const executable = await writeFakeExecutable(
      `let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  process.stdout.write(
    JSON.stringify({
      input,
      argv: process.argv.slice(2),
      environmentKeys: Object.keys(process.env),
    }),
  );
});`,
    );
    const sensitive = {
      ANTHROPIC_API_KEY: "sk-ant-should-not-reach-child",
      OPENAI_API_KEY: "sk-openai-should-not-reach-child",
      ANTHROPIC_AUTH_TOKEN: "token-should-not-reach-child",
      SESSION_SECRET: "session-should-not-reach-child",
      MONGO_URI: "mongodb://should-not-reach-child",
      DASHBOARD_PASSWORD: "password-should-not-reach-child",
    };
    Object.assign(process.env, sensitive);
    try {
      const stdout = await runClaudeCliProcess({
        executable,
        arguments: ["-p", "$(touch pwned)", "a b"],
        input: "prompt; echo injected",
        timeoutMs: 10_000,
      });
      const observed = JSON.parse(stdout) as { input: string; argv: string[]; environmentKeys: string[] };
      expect(observed.input).toBe("prompt; echo injected");
      expect(observed.argv).toEqual(["-p", "$(touch pwned)", "a b"]);
      for (const key of Object.keys(sensitive)) {
        expect(observed.environmentKeys).not.toContain(key);
      }
      expect(observed.environmentKeys).toContain("PATH");
      await expect(readFile(join(process.cwd(), "pwned"))).rejects.toThrow();
    } finally {
      for (const key of Object.keys(sensitive)) {
        delete process.env[key];
      }
    }
  });

  it("builds the child environment from an explicit allowlist only", () => {
    const environment = buildClaudeCliEnvironment({
      PATH: "/usr/bin",
      HOME: "/home/user",
      CLAUDE_CONFIG_DIR: "/home/user/.claude",
      SESSION_SECRET: "s",
      MONGO_URI: "m",
      ANTHROPIC_AUTH_TOKEN: "t",
      CREDENTIAL_ENCRYPTION_KEY: "k",
      XAI_API_KEY: "x",
    });
    expect(environment).toEqual({ PATH: "/usr/bin", HOME: "/home/user", CLAUDE_CONFIG_DIR: "/home/user/.claude" });
  });

  it("passes proxy and CA settings so the CLI works behind corporate networks, while still excluding credentials", () => {
    const environment = buildClaudeCliEnvironment({
      PATH: "/usr/bin",
      LANG: "en_US.UTF-8",
      LC_ALL: "en_US.UTF-8",
      HTTP_PROXY: "http://proxy.internal:3128",
      HTTPS_PROXY: "http://proxy.internal:3128",
      NO_PROXY: "localhost",
      http_proxy: "http://proxy.internal:3128",
      https_proxy: "http://proxy.internal:3128",
      no_proxy: "localhost",
      NODE_EXTRA_CA_CERTS: "/etc/ssl/corp.pem",
      SSL_CERT_FILE: "/etc/ssl/cert.pem",
      ANTHROPIC_API_KEY: "sk-ant-secret",
      OPENAI_API_KEY: "sk-openai-secret",
      GITHUB_TOKEN: "ghp_secret",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
    });
    expect(environment).toEqual({
      PATH: "/usr/bin",
      LANG: "en_US.UTF-8",
      LC_ALL: "en_US.UTF-8",
      HTTP_PROXY: "http://proxy.internal:3128",
      HTTPS_PROXY: "http://proxy.internal:3128",
      NO_PROXY: "localhost",
      http_proxy: "http://proxy.internal:3128",
      https_proxy: "http://proxy.internal:3128",
      no_proxy: "localhost",
      NODE_EXTRA_CA_CERTS: "/etc/ssl/corp.pem",
      SSL_CERT_FILE: "/etc/ssl/cert.pem",
    });
  });

  it("rejects video input with a clear error and never invokes the runner", async () => {
    const runner = vi.fn<ClaudeCliRunner>(() => Promise.resolve(cliOutput("{}")));
    const client = createClaudeCliClient({ executable: "claude", runner });
    await expect(
      client.messages.create({
        model: "claude-cli:haiku",
        max_tokens: 10,
        messages: [{ role: "user", content: [{ type: "video", source: { type: "base64", media_type: "video/webm", data: "AAAA" } }] }],
      }),
    ).rejects.toThrow(expect.objectContaining({ httpStatus: 415 }) as Error);
    expect(runner).not.toHaveBeenCalled();
  });

  it("enforces the timeout", async () => {
    const executable = await writeFakeExecutable("setTimeout(() => {}, 30000);");
    await expect(runClaudeCliProcess({ executable, arguments: [], input: "", timeoutMs: 300 })).rejects.toThrow();
  });

  it("rejects when the executable does not exist", async () => {
    await expect(runClaudeCliProcess({ executable: "/nonexistent/claude-binary", arguments: [], input: "", timeoutMs: 1000 })).rejects.toThrow();
  });
});
