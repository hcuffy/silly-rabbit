import { z } from "zod";
import { AgentActionKindSchema } from "./agentAction.js";

export const BlockedActionRecordSchema = z.object({
  kind: AgentActionKindSchema,
  description: z.string(),
  reason: z.string(),
});

export const RunStepSchema = z.object({
  index: z.number().int().min(0),
  url: z.string(),
  title: z.string().optional(),
  observedAt: z.date(),
  consoleErrorCount: z.number().int().min(0),
  httpErrorCount: z.number().int().min(0),
  blockedActions: z.array(BlockedActionRecordSchema).optional(),
  videoOffsetMs: z.number().int().nonnegative().optional(),
  hasScreenshot: z.boolean().optional(),
  flaky: z.boolean().optional(),
});

export type BlockedActionRecord = z.infer<typeof BlockedActionRecordSchema>;
export type RunStep = z.infer<typeof RunStepSchema>;
