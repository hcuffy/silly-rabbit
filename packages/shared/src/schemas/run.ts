import { z } from "zod";
import { AuthOutcomeSchema } from "./authOutcome.js";
import { DEFAULT_RUN_MODE, RunModeSchema } from "./runMode.js";
import { RunStepSchema } from "./runStep.js";

export const RunSchema = z.object({
  id: z.string().uuid(),
  charter: z.string(),
  mode: RunModeSchema.default(DEFAULT_RUN_MODE),
  targetBaseUrl: z.string().url(),
  status: z.enum(["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"]),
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
  steps: z.array(RunStepSchema).optional(),
});

export type Run = z.infer<typeof RunSchema>;
