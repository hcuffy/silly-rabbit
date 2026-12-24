import type { Finding, LlmUsageSummary, PerformanceSummary, RunMode } from "@silly-rabbit/shared";

export const TRIAL_MODE_LABEL = "trial mode — local file store, no Mongo; history only lasts as long as this store file";

export const FULL_INSTALL_MESSAGE =
  "This tool requires the full Silly Rabbit install (Mongo + `.env`) — " +
  "see README's 'Configure your real target' section. Ephemeral mode supports trigger_charter_run only.";

export const BUSY_MESSAGE = "A charter run is already in progress in this session. Poll get_charter_run or wait for it to finish.";

export const AGENT_MODE_UNAVAILABLE_MESSAGE =
  "Agent mode is not available in trial mode. It needs the full Silly Rabbit install (dashboard backend); " +
  "trial mode supports smoke and charter runs.";

export const ALLOWED_ACTIONS_UNAVAILABLE_MESSAGE =
  "allowedActions only applies to agent mode, which is not available in trial mode; smoke and charter runs execute fixed scripted steps, " +
  "so the allowlist would never be enforced. Use the full Silly Rabbit install for agent runs.";

export type EphemeralRunStatus = "RUNNING" | "COMPLETED" | "FAILED";

export interface TrialFinding extends Finding {
  trialMode: string;
}

export interface EphemeralRunState {
  runId: string;
  status: EphemeralRunStatus;
  findings?: TrialFinding[];
  newBaselines?: number;
  llmCallsUsed?: number;
  costUsd?: number;
  llmUsage?: LlmUsageSummary;
  performanceSummary?: PerformanceSummary;
  error?: string;
}

export interface CharterJobInput {
  charter: string;
  mode?: RunMode;
  runId: string;
  targetBaseUrl?: string;
}

export interface CharterJobResult {
  findings: Finding[];
  newBaselines: number;
  llmCallsUsed: number;
  costUsd: number;
  llmUsage?: LlmUsageSummary;
  performanceSummary?: PerformanceSummary;
}

export function annotateTrialFindings(findings: Finding[]): TrialFinding[] {
  return findings.map((finding) => ({ ...finding, trialMode: TRIAL_MODE_LABEL }));
}

export class RunJobRegistry {
  private readonly jobs = new Map<string, EphemeralRunState>();

  get(runId: string): EphemeralRunState | undefined {
    return this.jobs.get(runId);
  }

  hasRunningJob(): boolean {
    for (const job of this.jobs.values()) {
      if (job.status === "RUNNING") {
        return true;
      }
    }
    return false;
  }

  start(runId: string): void {
    this.jobs.set(runId, { runId, status: "RUNNING" });
  }

  complete(runId: string, result: CharterJobResult): void {
    this.jobs.set(runId, {
      runId,
      status: "COMPLETED",
      findings: annotateTrialFindings(result.findings),
      newBaselines: result.newBaselines,
      llmCallsUsed: result.llmCallsUsed,
      costUsd: result.costUsd,
      llmUsage: result.llmUsage,
      performanceSummary: result.performanceSummary,
    });
  }

  fail(runId: string, error: unknown): void {
    this.jobs.set(runId, {
      runId,
      status: "FAILED",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
