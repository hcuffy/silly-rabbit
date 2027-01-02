import { z } from "zod";
import { AuthOutcomeSchema } from "./authOutcome.js";

export const SessionReplayRunSummarySchema = z.object({
  stepsExecuted: z.number().int().min(0),
  stepsDrifted: z.number().int().min(0),
  stepsErrored: z.number().int().min(0),
  stepsSkipped: z.number().int().min(0).optional(),
});

export const SessionReplayRunSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  replayMode: z.enum(["live", "mocked"]),
  status: z.enum(["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"]),
  startedAt: z.date(),
  completedAt: z.date().optional(),
  summary: SessionReplayRunSummarySchema,
  llmCallsUsed: z.number().int().min(0).default(0),
  costUsd: z.number().min(0).default(0),
  error: z.string().optional(),
  hasVideo: z.boolean().optional(),
  hasTrace: z.boolean().optional(),
  cycleId: z.string().uuid().optional(),
  replayRunNumber: z.number().int().min(1).optional(),
  authOutcome: AuthOutcomeSchema.optional(),
});

export type SessionReplayRunSummary = z.infer<typeof SessionReplayRunSummarySchema>;
export type SessionReplayRun = z.infer<typeof SessionReplayRunSchema>;
