import { z } from "zod";

export const JUDGE_EVIDENCE_MODES = ["video", "stills"] as const;
export const JUDGE_VIDEO_FALLBACK_REASONS = [
  "no_video",
  "video_over_cap",
  "video_unreadable",
  "model_without_video_support",
  "provider_rejected_video",
] as const;

export const JudgeEvidenceModeSchema = z.enum(JUDGE_EVIDENCE_MODES);
export const JudgeVideoFallbackReasonSchema = z.enum(JUDGE_VIDEO_FALLBACK_REASONS);

export const JudgeEvidenceSchema = z.object({
  mode: JudgeEvidenceModeSchema,
  model: z.string().optional(),
  videoBytes: z.number().int().min(0).optional(),
  stillsAttached: z.boolean().optional(),
  fallbackReason: JudgeVideoFallbackReasonSchema.optional(),
});

export type JudgeEvidenceMode = z.infer<typeof JudgeEvidenceModeSchema>;
export type JudgeVideoFallbackReason = z.infer<typeof JudgeVideoFallbackReasonSchema>;
export type JudgeEvidence = z.infer<typeof JudgeEvidenceSchema>;

export const DEFAULT_JUDGE_VIDEO_MAX_BYTES = 20 * 1024 * 1024;

export const JUDGE_VIDEO_MAX_BYTES_ENVIRONMENT_VARIABLE = "JUDGE_VIDEO_MAX_BYTES";

export function parseJudgeVideoMaxBytes(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return DEFAULT_JUDGE_VIDEO_MAX_BYTES;
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${JUDGE_VIDEO_MAX_BYTES_ENVIRONMENT_VARIABLE} must be a positive integer number of bytes, got "${trimmed}"`);
  }
  return parsed;
}
