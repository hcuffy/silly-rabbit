import { z } from "zod";

export const BaselineStateSchema = z.object({
  fingerprint: z.string(),
  ariaSnapshotMasked: z.string(),
});

export type BaselineState = z.infer<typeof BaselineStateSchema>;

export const BaselineSchema = z.object({
  screenId: z.string(),
  fingerprint: z.string(),
  ariaSnapshotMasked: z.string(),
  alternateStates: z.array(BaselineStateSchema).optional(),
  capturedAt: z.date(),
  runId: z.string(),
  baselineScreenshotPath: z.string().optional(),
});

export type Baseline = z.infer<typeof BaselineSchema>;
