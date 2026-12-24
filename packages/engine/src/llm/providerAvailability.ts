import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ProviderId } from "@silly-rabbit/shared";

const execFileAsync = promisify(execFile);
const CLI_PROBE_TIMEOUT_MS = 10_000;
const CLI_PROBE_CACHE_MS = 60_000;

export interface ProviderCredentials {
  anthropicApiKey?: string;
  openAiApiKey?: string;
  xaiApiKey?: string;
  claudeCliEnabled: boolean;
  claudeCliExecutable: string;
}

export const UNVERIFIED_LOGIN_NOTE = "Installed, login not verified";

export type ClaudeCliAvailability = boolean | "unverified";
export type ClaudeCliProbe = (executable: string) => Promise<ClaudeCliAvailability>;

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function readProviderCredentials(environment: NodeJS.ProcessEnv): ProviderCredentials {
  return {
    anthropicApiKey: nonEmpty(environment.ANTHROPIC_API_KEY),
    openAiApiKey: nonEmpty(environment.OPENAI_API_KEY),
    xaiApiKey: nonEmpty(environment.XAI_API_KEY),
    claudeCliEnabled: environment.CLAUDE_CLI_ENABLED === "true",
    claudeCliExecutable: nonEmpty(environment.CLAUDE_CLI_PATH) ?? "claude",
  };
}

function readLoggedIn(output: string): boolean | undefined {
  try {
    const parsed: unknown = JSON.parse(output);
    const loggedIn = typeof parsed === "object" && parsed !== null && "loggedIn" in parsed ? parsed.loggedIn : undefined;
    return typeof loggedIn === "boolean" ? loggedIn : undefined;
  } catch {
    return undefined;
  }
}

async function probeClaudeLogin(executable: string): Promise<ClaudeCliAvailability> {
  try {
    const { stdout } = await execFileAsync(executable, ["auth", "status"], { timeout: CLI_PROBE_TIMEOUT_MS });
    return readLoggedIn(stdout) ?? "unverified";
  } catch (error) {
    const stdout = error instanceof Error && "stdout" in error ? String(error.stdout) : "";
    return readLoggedIn(stdout) ?? "unverified";
  }
}

export const probeClaudeCli: ClaudeCliProbe = async (executable) => {
  try {
    await execFileAsync(executable, ["--version"], { timeout: CLI_PROBE_TIMEOUT_MS });
  } catch {
    return false;
  }
  return probeClaudeLogin(executable);
};

export function createCachedProbe(probe: ClaudeCliProbe, now: () => number = Date.now): ClaudeCliProbe {
  let cached: { executable: string; available: ClaudeCliAvailability; checkedAt: number } | undefined;
  return async (executable) => {
    if (cached && cached.executable === executable && now() - cached.checkedAt < CLI_PROBE_CACHE_MS) {
      return cached.available;
    }
    const available = await probe(executable);
    cached = { executable, available, checkedAt: now() };
    return available;
  };
}

export async function detectConfiguredProviders(credentials: ProviderCredentials, probe: ClaudeCliProbe): Promise<ProviderId[]> {
  const configured: ProviderId[] = [];
  if (credentials.claudeCliEnabled && (await probe(credentials.claudeCliExecutable)) !== false) {
    configured.push("claude-cli");
  }
  if (credentials.anthropicApiKey) {
    configured.push("anthropic");
  }
  if (credentials.openAiApiKey) {
    configured.push("openai");
  }
  if (credentials.xaiApiKey) {
    configured.push("xai");
  }
  return configured;
}
