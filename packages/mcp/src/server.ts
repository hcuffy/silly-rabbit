import Anthropic from "@anthropic-ai/sdk";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DEFAULT_LOCAL_STORE_PATH, runCharterAgainstLocalStore } from "@silly-rabbit/driver";
import type { AnthropicLike } from "@silly-rabbit/engine";
import { parseAllowedDomains, parseProductionUrlPatterns } from "@silly-rabbit/shared";
import { registerCharterTools, type CharterToolDeps } from "./charterTools.js";
import { registerExcludedTools } from "./excludedTools.js";
import { type CharterJobInput, type CharterJobResult, RunJobRegistry } from "./runJobs.js";

export interface EphemeralServerOptions {
  executeCharter?: (input: CharterJobInput) => Promise<CharterJobResult>;
  statePath?: string;
  outputDirectory?: string;
  allowedDomains?: readonly string[];
  productionUrlPatterns?: readonly RegExp[];
  judgeClientFactory?: () => AnthropicLike;
  maxLlmCalls?: number;
  maxUsdPerRun?: number;
}

function defaultExecuteCharter(input: CharterJobInput, options: EphemeralServerOptions): Promise<CharterJobResult> {
  let judgeClient: Anthropic | undefined;
  const judgeClientFactory = options.judgeClientFactory ?? (() => (judgeClient ??= new Anthropic()));
  return runCharterAgainstLocalStore({
    charter: input.charter,
    mode: input.mode,
    runId: input.runId,
    statePath: options.statePath ?? DEFAULT_LOCAL_STORE_PATH,
    outputDirectory: options.outputDirectory ?? "./repro-specs",
    judgeClientFactory,
    baseUrl: input.targetBaseUrl,
    allowedDomains: options.allowedDomains,
    productionUrlPatterns: options.productionUrlPatterns,
    maxLlmCalls: options.maxLlmCalls,
    maxUsdPerRun: options.maxUsdPerRun,
  });
}

export function createEphemeralServer(options: EphemeralServerOptions = {}): McpServer {
  const jobs = new RunJobRegistry();
  const executeCharter = options.executeCharter ?? ((input) => defaultExecuteCharter(input, options));
  const deps: CharterToolDeps = { jobs, executeCharter };
  const server = new McpServer({ name: "silly-rabbit-mcp", version: "0.1.0" });
  registerCharterTools(server, deps);
  registerExcludedTools(server);
  return server;
}

export function createEphemeralServerFromEnvironment(): McpServer {
  return createEphemeralServer({
    allowedDomains: parseAllowedDomains(process.env.ALLOWED_DOMAINS),
    productionUrlPatterns: parseProductionUrlPatterns(process.env.PROD_URL_PATTERNS),
    maxLlmCalls: Number(process.env.MAX_LLM_CALLS ?? 25),
    maxUsdPerRun: Number(process.env.MAX_USD_PER_RUN ?? 1.0),
  });
}
