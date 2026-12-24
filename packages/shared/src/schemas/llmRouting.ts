import { z } from "zod";

export const PROVIDER_IDS = ["anthropic", "openai", "xai", "claude-cli"] as const;
export const MODEL_TIERS = ["fast", "standard", "judge"] as const;

export const ProviderIdSchema = z.enum(PROVIDER_IDS);
export const ModelTierSchema = z.enum(MODEL_TIERS);
export const RoutingPreferenceSchema = z.enum(["auto", ...PROVIDER_IDS]);

export const DEFAULT_ROUTING_PREFERENCE = "auto";

export type ProviderId = z.infer<typeof ProviderIdSchema>;
export type ModelTier = z.infer<typeof ModelTierSchema>;
export type RoutingPreference = z.infer<typeof RoutingPreferenceSchema>;

export const LlmUsageEntrySchema = z.object({
  providerId: ProviderIdSchema,
  model: z.string(),
  calls: z.number().int().min(0),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  costUsd: z.number().min(0),
});

export const LlmUsageSummarySchema = z.object({
  routing: RoutingPreferenceSchema,
  entries: z.array(LlmUsageEntrySchema),
  totalInputTokens: z.number().int().min(0),
  totalOutputTokens: z.number().int().min(0),
});

export type LlmUsageEntry = z.infer<typeof LlmUsageEntrySchema>;
export type LlmUsageSummary = z.infer<typeof LlmUsageSummarySchema>;

export const ProviderModelStatusSchema = z.object({
  tier: ModelTierSchema,
  model: z.string(),
  supportsVision: z.boolean(),
  supportsVideo: z.boolean(),
});

export const ProviderStatusSchema = z.object({
  id: ProviderIdSchema,
  configured: z.boolean(),
  note: z.string().optional(),
  models: z.array(ProviderModelStatusSchema),
});

export const ProviderSelectionSchema = z.object({
  providerId: ProviderIdSchema,
  model: z.string(),
  tier: ModelTierSchema,
});

export const ProvidersStatusSchema = z.object({
  providers: z.array(ProviderStatusSchema),
  configuredProviderIds: z.array(ProviderIdSchema),
  availableTiers: z.array(ModelTierSchema),
  recommendedDefault: ProviderSelectionSchema.nullable(),
  videoJudgeReady: z.boolean(),
});

export type ProviderModelStatus = z.infer<typeof ProviderModelStatusSchema>;
export type ProviderStatus = z.infer<typeof ProviderStatusSchema>;
export type ProviderSelection = z.infer<typeof ProviderSelectionSchema>;
export type ProvidersStatus = z.infer<typeof ProvidersStatusSchema>;

export function sumUsageTokens(entries: readonly LlmUsageEntry[]): { totalInputTokens: number; totalOutputTokens: number } {
  return {
    totalInputTokens: entries.reduce((total, entry) => total + entry.inputTokens, 0),
    totalOutputTokens: entries.reduce((total, entry) => total + entry.outputTokens, 0),
  };
}
