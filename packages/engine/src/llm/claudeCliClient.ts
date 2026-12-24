import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { z } from "zod";
import type { AnthropicMediaLike, AnthropicMessageResponse } from "../judge.js";
import { DEFAULT_REQUEST_TIMEOUT_MS } from "./openAiCompatibleClient.js";
import { parseJsonSafely } from "./parseJsonSafely.js";
import { ProviderRequestError } from "./providerErrors.js";
import { redactSecrets } from "./secretRedaction.js";

export const CLAUDE_CLI_MODEL_PREFIX = "claude-cli:";
const ALLOWED_MODEL_ALIASES = new Set(["haiku", "sonnet", "opus"]);
const UNSUPPORTED_MEDIA_TYPE_STATUS = 415;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
export const CLAUDE_CLI_ENVIRONMENT_ALLOWLIST: readonly string[] = [
  "PATH",
  "HOME",
  "USER",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "CLAUDE_CONFIG_DIR",
  "TERM",
  "SHELL",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "http_proxy",
  "https_proxy",
  "no_proxy",
];

export interface ClaudeCliInvocation {
  executable: string;
  arguments: readonly string[];
  input: string;
  timeoutMs: number;
}

export type ClaudeCliRunner = (invocation: ClaudeCliInvocation) => Promise<string>;

export interface ClaudeCliClientOptions {
  executable?: string;
  runner?: ClaudeCliRunner;
  timeoutMs?: number;
}

const CliResultSchema = z.object({
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
    })
    .optional(),
});

export function buildClaudeCliEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const key of CLAUDE_CLI_ENVIRONMENT_ALLOWLIST) {
    const value = source[key];
    if (value !== undefined) {
      environment[key] = value;
    }
  }
  return environment;
}

export const runClaudeCliProcess: ClaudeCliRunner = (invocation) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      invocation.executable,
      [...invocation.arguments],
      { timeout: invocation.timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, cwd: tmpdir(), env: buildClaudeCliEnvironment() },
      (error, stdout) => {
        if (error) {
          reject(new Error(error.message));
          return;
        }
        resolve(stdout);
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(invocation.input);
  });

export function resolveCliModelAlias(model: string): string {
  const alias = model.startsWith(CLAUDE_CLI_MODEL_PREFIX) ? model.slice(CLAUDE_CLI_MODEL_PREFIX.length) : model;
  if (!ALLOWED_MODEL_ALIASES.has(alias)) {
    throw new ProviderRequestError("claude-cli", `unsupported model alias "${alias}"`);
  }
  return alias;
}

type CreateParameters = Parameters<AnthropicMediaLike["messages"]["create"]>[0];

function flattenPrompt(parameters: CreateParameters): string {
  const parts = parameters.messages.map((message) => {
    if (typeof message.content === "string") {
      return message.content;
    }
    if (message.content.some((block) => block.type === "video")) {
      throw new ProviderRequestError("claude-cli", "video input is not supported", UNSUPPORTED_MEDIA_TYPE_STATUS);
    }
    if (message.content.some((block) => block.type === "image")) {
      throw new ProviderRequestError("claude-cli", "image input is not supported");
    }
    return message.content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
  });
  const tool = parameters.tools?.find((candidate) => candidate.name === parameters.tool_choice?.name);
  if (!tool) {
    return parts.join("\n\n");
  }
  return [
    ...parts,
    `Respond with ONLY one JSON object (no markdown fences, no prose) that conforms to this JSON schema, the input of the "${tool.name}" tool:`,
    JSON.stringify(tool.input_schema),
  ].join("\n\n");
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start === -1 || end <= start) {
    return undefined;
  }
  return parseJsonSafely(unfenced.slice(start, end + 1));
}

function toResponse(result: z.infer<typeof CliResultSchema>, toolName: string | undefined): AnthropicMessageResponse {
  const text = result.result ?? "";
  const usage = result.usage ?? {};
  const inputTokens = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  const content: AnthropicMessageResponse["content"] = toolName
    ? [{ type: "tool_use", name: toolName, input: extractJsonObject(text) }]
    : [{ type: "text", text }];
  return { content, usage: { input_tokens: inputTokens, output_tokens: usage.output_tokens ?? 0 } };
}

export function createClaudeCliClient(options: ClaudeCliClientOptions = {}): AnthropicMediaLike {
  const executable = options.executable ?? "claude";
  const run = options.runner ?? runClaudeCliProcess;

  return {
    messages: {
      create: async (parameters) => {
        const alias = resolveCliModelAlias(parameters.model);
        const prompt = flattenPrompt(parameters);
        const stdout = await run({
          executable,
          arguments: ["-p", "--output-format", "json", "--model", alias, "--tools", "", "--no-session-persistence", "--strict-mcp-config"],
          input: prompt,
          timeoutMs: options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
        }).catch((error: unknown) => {
          throw new ProviderRequestError("claude-cli", redactSecrets(error instanceof Error ? error.message : String(error), []));
        });
        const parsed = CliResultSchema.safeParse(parseJsonSafely(stdout));
        if (!parsed.success) {
          throw new ProviderRequestError("claude-cli", "output was not the expected JSON result");
        }
        if (parsed.data.is_error) {
          throw new ProviderRequestError("claude-cli", redactSecrets(parsed.data.result ?? "the CLI reported an error", []));
        }
        return toResponse(parsed.data, parameters.tool_choice?.name);
      },
    },
  };
}
