import type { AuditCategoryToggles } from "./audit/auditResolution.js";
import type { Baseline, Finding, JudgeEvidence, PerformanceSummary, RunMode } from "@silly-rabbit/shared";
import type { AuditSignal, PagePerformanceSample } from "./audit/auditSignal.js";
import type { JudgeRunOptions } from "./judge.js";

export interface HttpErrorSignal {
  method: string;
  url: string;
  status: number;
}

export interface CapturedObservation {
  url: string;
  ariaSnapshot: string;
  documentTitle?: string;
  identity?: string;
  consoleErrors?: string[];
  httpErrors?: HttpErrorSignal[];
  isBlank?: boolean;
  loadFailed?: boolean;
  renderPending?: boolean;
  flaky?: boolean;
  screenshotBuffer?: Buffer;
  auditSignals?: AuditSignal[];
  isAccessibilityScanIncomplete?: boolean;
  headerCheckedRoutes?: string[];
  performanceSample?: PagePerformanceSample;
}

export interface FindingDraft {
  screenId: string;
  type: Finding["type"];
  evidence: Finding["evidence"];
  maskedSignature: string;
  beforeScreenshotPath?: string;
  severity?: Finding["severity"];
  audit?: Finding["audit"];
}

export interface EngineLoopInput {
  runId: string;
  charter: string;
  mode?: RunMode;
  observations: CapturedObservation[];
  existingBaselines: Baseline[];
  existingFindings: Finding[];
  judge: JudgeRunOptions;
  maxLlmCalls?: number;
  maxUsdPerRun?: number;
  audit?: AuditCategoryToggles;
  ignoredTextPatterns?: readonly RegExp[];
}

export interface EngineLoopOutput {
  baselines: Baseline[];
  findings: Finding[];
  flakyScreenIds: string[];
  llmCallsUsed: number;
  costUsd: number;
  judgeEvidence?: JudgeEvidence;
  performanceSummary?: PerformanceSummary;
}
