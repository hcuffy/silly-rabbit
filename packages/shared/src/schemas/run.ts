import { z } from "zod";
import { AgentRunSummarySchema } from "./agentAction.js";
import { AllowedActionsSchema } from "./allowedActions.js";
import { AuthOutcomeSchema } from "./authOutcome.js";
import { JudgeEvidenceSchema } from "./judgeEvidence.js";
import { LlmUsageSummarySchema, RoutingPreferenceSchema } from "./llmRouting.js";
import { DEFAULT_RUN_MODE, RunModeSchema } from "./runMode.js";
import { SafetyPauseSchema } from "./safetyPause.js";
import { PerformanceSummarySchema } from "./performanceSummary.js";
import { RecordedLoginSchema } from "./recordedLogin.js";
import { RunStepSchema } from "./runStep.js";
import { SessionRecordingStepSchema } from "./sessionRecording.js";
import { TestPillarSchema } from "./testPillar.js";

export const RUN_STATUSES = ["PENDING", "RUNNING", "AWAITING_SAFETY_CONFIRMATION", "COMPLETED", "FAILED", "CANCELLED"] as const;
export const RunStatusSchema = z.enum(RUN_STATUSES);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const RunSchema = z.object({
  id: z.string().uuid(),
  charter: z.string(),
  mode: RunModeSchema.default(DEFAULT_RUN_MODE),
  targetBaseUrl: z.string().url(),
  status: RunStatusSchema,
  phase: z.enum(["JUDGING"]).optional(),
  startedAt: z.date(),
  finishedAt: z.date().optional(),
  stepsUsed: z.number().int().min(0),
  llmCallsUsed: z.number().int().min(0),
  costUsd: z.number().min(0),
  error: z.string().optional(),
  triggeredBy: z.string().optional(),
  cycleId: z.string().uuid().optional(),
  cycleRunNumber: z.number().int().min(1).optional(),
  authOutcome: AuthOutcomeSchema.optional(),
  hasVideo: z.boolean().optional(),
  allowedActions: AllowedActionsSchema.optional(),
  judgeEvidence: JudgeEvidenceSchema.optional(),
  safetyPause: SafetyPauseSchema.optional(),
  routing: RoutingPreferenceSchema.optional(),
  llmUsage: LlmUsageSummarySchema.optional(),
  agent: AgentRunSummarySchema.optional(),
  performanceSummary: PerformanceSummarySchema.optional(),
  pillars: z.array(TestPillarSchema).optional(),
  authProfile: z.string().optional(),
  steps: z.array(RunStepSchema).optional(),
  recordedSteps: z.array(SessionRecordingStepSchema).optional(),
  recordedLogin: RecordedLoginSchema.optional(),
});

export type Run = z.infer<typeof RunSchema>;
