import type { JudgeEvidence, JudgeVideoFallbackReason } from "@silly-rabbit/shared";
import type { AnthropicMediaContentBlock } from "./anthropicTypes.js";
import { findCatalogEntry } from "./llm/modelCatalog.js";

export const JUDGE_VIDEO_MEDIA_TYPE = "video/webm";

export interface JudgeVideoEvidence {
  mediaType: typeof JUDGE_VIDEO_MEDIA_TYPE;
  base64Data: string;
  sizeBytes: number;
}

export type JudgeVideoAttachment = { kind: "available"; video: JudgeVideoEvidence } | { kind: "unavailable"; reason: JudgeVideoFallbackReason };

export type JudgeVideoLoader = () => Promise<JudgeVideoAttachment>;
export type JudgeVideoSource = JudgeVideoAttachment | JudgeVideoLoader;

export interface JudgeMediaInput {
  video?: JudgeVideoSource;
  endStateScreenshotBase64?: string;
}

export interface JudgeMediaPlan {
  blocks: AnthropicMediaContentBlock[];
  evidence: JudgeEvidence;
}

function planStills(model: string, media: JudgeMediaInput, fallbackReason: JudgeVideoFallbackReason): JudgeMediaPlan {
  const canSeeImages = findCatalogEntry(model)?.supportsVision === true;
  const screenshot = canSeeImages ? media.endStateScreenshotBase64 : undefined;
  return {
    blocks: screenshot ? [{ type: "image", source: { type: "base64", media_type: "image/png", data: screenshot } }] : [],
    evidence: { mode: "stills", model, stillsAttached: screenshot !== undefined, fallbackReason },
  };
}

function loadSafely(loader: JudgeVideoLoader): Promise<JudgeVideoAttachment> {
  return loader().catch((): JudgeVideoAttachment => ({ kind: "unavailable", reason: "video_unreadable" }));
}

export function memoizeJudgeVideoSource(source: JudgeVideoSource | undefined): JudgeVideoLoader | undefined {
  if (source === undefined) {
    return undefined;
  }
  if (typeof source !== "function") {
    return () => Promise.resolve(source);
  }
  let pending: Promise<JudgeVideoAttachment> | undefined;
  return () => {
    pending ??= loadSafely(source);
    return pending;
  };
}

export async function planJudgeMedia(model: string, media: JudgeMediaInput): Promise<JudgeMediaPlan> {
  const source = media.video;
  if (source === undefined) {
    return planStills(model, media, "no_video");
  }
  if (findCatalogEntry(model)?.supportsVideo !== true) {
    return planStills(model, media, "model_without_video_support");
  }
  const attachment = typeof source === "function" ? await loadSafely(source) : source;
  if (attachment.kind === "unavailable") {
    return planStills(model, media, attachment.reason);
  }
  const { video } = attachment;
  return {
    blocks: [{ type: "video", source: { type: "base64", media_type: video.mediaType, data: video.base64Data } }],
    evidence: { mode: "video", model, videoBytes: video.sizeBytes },
  };
}

export function planJudgeMediaWithoutVideo(model: string, media: JudgeMediaInput, reason: JudgeVideoFallbackReason): JudgeMediaPlan {
  return planStills(model, media, reason);
}

export function buildJudgeContent(prompt: string, plan: JudgeMediaPlan): string | AnthropicMediaContentBlock[] {
  return plan.blocks.length === 0 ? prompt : [...plan.blocks, { type: "text", text: prompt }];
}

export function mergeJudgeEvidence(evidences: readonly (JudgeEvidence | undefined)[]): JudgeEvidence | undefined {
  const present = evidences.filter((evidence): evidence is JudgeEvidence => evidence !== undefined);
  return (
    present.find((evidence) => evidence.mode === "video") ??
    present.find((evidence) => evidence.fallbackReason !== undefined && evidence.fallbackReason !== "model_without_video_support") ??
    present.find((evidence) => evidence.fallbackReason !== undefined) ??
    present[0]
  );
}
