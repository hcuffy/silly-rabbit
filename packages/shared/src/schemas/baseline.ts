import { z } from "zod";

export const BaselineStateSchema = z.object({
  fingerprint: z.string(),
  ariaSnapshotMasked: z.string(),
  textSnapshot: z.string().optional(),
  entityKey: z.string().optional(),
});

export type BaselineState = z.infer<typeof BaselineStateSchema>;

export const BaselineSchema = z.object({
  screenId: z.string(),
  pageId: z.string().optional(),
  fingerprint: z.string(),
  ariaSnapshotMasked: z.string(),
  textSnapshot: z.string().optional(),
  entityKey: z.string().optional(),
  alternateStates: z.array(BaselineStateSchema).optional(),
  capturedAt: z.date(),
  runId: z.string(),
  baselineScreenshotPath: z.string().optional(),
});

export type Baseline = z.infer<typeof BaselineSchema>;
