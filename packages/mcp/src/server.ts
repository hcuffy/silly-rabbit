import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createDefaultLlmRuntime, DEFAULT_LOCAL_STORE_PATH, runCharterAgainstLocalStore } from "@silly-rabbit/driver";
import type { AnthropicLike, LlmRuntime } from "@silly-rabbit/engine";
import {
  parseAllowedDomains,
  parseProductionUrlPatterns,
  resolveAuditConfig,
  readNonNegativeInteger,
  readNonNegativeNumber,
} from "@silly-rabbit/shared";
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
  llmRuntime?: LlmRuntime;
  maxLlmCalls?: number;
  maxUsdPerRun?: number;
}

async function defaultExecuteCharter(input: CharterJobInput, options: EphemeralServerOptions): Promise<CharterJobResult> {
  const routed = await (options.llmRuntime ?? createDefaultLlmRuntime(process.env)).createRouted();
  const result = await runCharterAgainstLocalStore({
    charter: input.charter,
    mode: input.mode,
    runId: input.runId,
    statePath: options.statePath ?? DEFAULT_LOCAL_STORE_PATH,
    outputDirectory: options.outputDirectory ?? "./repro-specs",
    judgeClientFactory: options.judgeClientFactory ?? routed.clientFactory,
    judgeOptions: options.judgeClientFactory
      ? undefined
      : { sonnetModel: routed.judgeModels.standard, opusModel: routed.judgeModels.escalation, modelPricing: routed.pricing },
    baseUrl: input.targetBaseUrl,
    allowedDomains: options.allowedDomains,
    productionUrlPatterns: options.productionUrlPatterns,
    maxLlmCalls: options.maxLlmCalls,
    maxUsdPerRun: options.maxUsdPerRun,
  });
  return { ...result, llmUsage: routed.usageSummary() };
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
  resolveAuditConfig(process.env);
  return createEphemeralServer({
    allowedDomains: parseAllowedDomains(process.env.ALLOWED_DOMAINS),
    productionUrlPatterns: parseProductionUrlPatterns(process.env.PROD_URL_PATTERNS),
    maxLlmCalls: readNonNegativeInteger(process.env, "MAX_LLM_CALLS", 25),
    maxUsdPerRun: readNonNegativeNumber(process.env, "MAX_USD_PER_RUN", 1.0),
  });
}
