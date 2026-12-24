import { z } from "zod";

export const PerformanceSummarySchema = z.object({
  pagesMeasured: z.number().int().min(0),
  worstTtfbMs: z.number().min(0).optional(),
  worstFcpMs: z.number().min(0).optional(),
  worstLcpMs: z.number().min(0).optional(),
  worstCls: z.number().min(0).optional(),
  slowRequestCount: z.number().int().min(0),
  oversizedAssetCount: z.number().int().min(0),
  failedSubresourceCount: z.number().int().min(0),
});

export type PerformanceSummary = z.infer<typeof PerformanceSummarySchema>;
