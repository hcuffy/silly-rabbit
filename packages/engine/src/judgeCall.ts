import type { Finding, JudgeEvidence } from "@silly-rabbit/shared";
import { z } from "zod";
import type { AnthropicMediaLike, AnthropicToolDefinition } from "./anthropicTypes.js";
import { BudgetExhaustedError } from "./budget.js";
import { buildJudgeContent, planJudgeMedia, planJudgeMediaWithoutVideo, type JudgeMediaInput, type JudgeMediaPlan } from "./judgeMedia.js";
import { findCatalogEntry } from "./llm/modelCatalog.js";
import { ProviderRequestError, providerSetupHint } from "./llm/providerErrors.js";
import { computeCostUsd, InvalidModelPricingError, UnpricedModelError, type ModelPricingTable } from "./modelPricing.js";

const MAX_TOKENS = 1024;
const VERDICT_TOOL_NAME = "submit_verdict";
const VIDEO_REJECTION_STATUSES: ReadonlySet<number> = new Set([400, 413, 415, 422]);

export interface JudgeVerdict {
  verdict: NonNullable<Finding["verdict"]>;
  severity: NonNullable<Finding["severity"]>;
  reasoning: string;
  confidence: number;
}

export interface JudgeUsage {
  llmCallsUsed: number;
  costUsd: number;
}

export interface JudgeCallResult {
  verdict: JudgeVerdict | undefined;
  usage: JudgeUsage;
  evidence: JudgeEvidence;
  infraError?: string;
  setupHint?: string;
  videoRejected?: boolean;
}

export interface JudgeModelTarget {
  model: string;
  pricing?: ModelPricingTable;
}

export interface JudgeCallRequest {
  prompt: string;
  media: JudgeMediaInput;
}

const VerdictInputSchema = z.object({
  verdict: z.enum(["REGRESSION", "INTENDED_CHANGE", "NEEDS_HUMAN"]),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
  reasoning: z.string(),
  confidence: z.number().min(0).max(1),
});

function buildTool(): AnthropicToolDefinition {
  return {
    name: VERDICT_TOOL_NAME,
    description: "Submit a structured verdict for whether a detected UI state divergence is an intended change or a regression.",
    input_schema: {
      type: "object",
      properties: {
        verdict: { type: "string", enum: ["REGRESSION", "INTENDED_CHANGE", "NEEDS_HUMAN"] },
        severity: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL"] },
        reasoning: { type: "string", description: "Short reasoning for the verdict." },
        confidence: { type: "number", description: "Calibrated confidence in [0,1]." },
      },
      required: ["verdict", "severity", "reasoning", "confidence"],
      additionalProperties: false,
    },
  };
}

function isVideoRejection(error: unknown, plan: JudgeMediaPlan): boolean {
  return (
    plan.evidence.mode === "video" &&
    error instanceof ProviderRequestError &&
    error.httpStatus !== undefined &&
    VIDEO_REJECTION_STATUSES.has(error.httpStatus)
  );
}

interface VerdictAttempt {
  request: JudgeCallRequest;
  plan: JudgeMediaPlan;
}

async function requestVerdict(attempt: VerdictAttempt, client: AnthropicMediaLike, target: JudgeModelTarget): Promise<JudgeCallResult> {
  const { request, plan } = attempt;
  const { model, pricing } = target;
  try {
    const response = await client.messages.create({
      model,
      max_tokens: MAX_TOKENS,
      tools: [buildTool()],
      tool_choice: { type: "tool", name: VERDICT_TOOL_NAME },
      messages: [{ role: "user", content: buildJudgeContent(request.prompt, plan) }],
    });

    const usage: JudgeUsage = { llmCallsUsed: 1, costUsd: computeCostUsd(model, response.usage, pricing) };
    const toolUse = response.content.find((block) => block.type === "tool_use" && block.name === VERDICT_TOOL_NAME);
    const parsed = toolUse ? VerdictInputSchema.safeParse(toolUse.input) : undefined;

    return { verdict: parsed?.success ? parsed.data : undefined, usage, evidence: plan.evidence };
  } catch (error) {
    if (error instanceof UnpricedModelError || error instanceof InvalidModelPricingError || error instanceof BudgetExhaustedError) {
      throw error;
    }
    const usage: JudgeUsage = { llmCallsUsed: 1, costUsd: 0 };
    if (isVideoRejection(error, plan)) {
      return { verdict: undefined, usage, evidence: plan.evidence, videoRejected: true };
    }
    const message = error instanceof Error ? error.message : String(error);
    const setupHint = providerSetupHint(findCatalogEntry(model)?.providerId ?? "anthropic");
    console.error(
      `judge: ${model} unavailable — this finding will show as NEEDS_HUMAN without a reasoned verdict. ` +
        `${setupHint} to enable full judging (or check network/rate-limits if it is already ` +
        `configured). Detail: ${message}`,
    );
    return { verdict: undefined, usage, evidence: plan.evidence, infraError: message, setupHint };
  }
}

export async function callJudgeModel(request: JudgeCallRequest, client: AnthropicMediaLike, target: JudgeModelTarget): Promise<JudgeCallResult> {
  const plan = await planJudgeMedia(target.model, request.media);
  const first = await requestVerdict({ request, plan }, client, target);
  if (!first.videoRejected) {
    return first;
  }
  const stillsPlan = planJudgeMediaWithoutVideo(target.model, request.media, "provider_rejected_video");
  const retry = await requestVerdict({ request, plan: stillsPlan }, client, target);
  return {
    ...retry,
    usage: { llmCallsUsed: first.usage.llmCallsUsed + retry.usage.llmCallsUsed, costUsd: first.usage.costUsd + retry.usage.costUsd },
  };
}
