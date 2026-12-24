import type { JudgeEvidence } from "@silly-rabbit/shared";
import type { AnthropicMediaLike } from "./anthropicTypes.js";
import { BudgetExhaustedError } from "./budget.js";
import { callJudgeModel, type JudgeCallResult, type JudgeUsage, type JudgeVerdict } from "./judgeCall.js";
import { mergeJudgeEvidence, type JudgeMediaInput, type JudgeVideoSource } from "./judgeMedia.js";
import { buildJudgePrompt, DEFAULT_MAX_JUDGE_PAYLOAD_CHARACTERS } from "./judgePrompt.js";
import { DEFAULT_OPUS_MODEL, DEFAULT_SONNET_MODEL, resolveModelPricing, type ModelPricingTable } from "./modelPricing.js";

export type {
  AnthropicContentBlock,
  AnthropicCreateParameters,
  AnthropicLike,
  AnthropicMessageResponse,
  AnthropicToolDefinition,
  AnthropicMediaContentBlock,
  AnthropicMediaLike,
  AnthropicVideoContentBlock,
  AnthropicVisionLike,
  SafetyCheckAcknowledgement,
} from "./anthropicTypes.js";
export type { JudgeUsage, JudgeVerdict } from "./judgeCall.js";
export * from "./modelPricing.js";
export * from "./judgeMedia.js";

export interface JudgeInput {
  charter: string;
  screenId: string;
  baselineAriaSnapshotMasked: string;
  currentAriaSnapshotMasked: string;
  endStateScreenshotBase64?: string;
}

export interface JudgeOutcome extends JudgeVerdict, JudgeUsage {
  infraError?: string;
  escalatedToOpus: boolean;
  evidence?: JudgeEvidence;
}

export interface JudgeRunOptions {
  clientFactory: () => AnthropicMediaLike;
  video?: JudgeVideoSource;
  sonnetModel?: string;
  opusModel?: string;
  confidenceThreshold?: number;
  modelPricing?: ModelPricingTable;
  maxPayloadCharacters?: number;
}

export const DEFAULT_CONFIDENCE_THRESHOLD = 0.5;

function describeJudgeFailure(result: JudgeCallResult): string {
  return result.infraError
    ? `Judge unavailable — showing NEEDS_HUMAN without a reasoned verdict. Set ANTHROPIC_API_KEY to ` +
        `enable full judging (detail: ${result.infraError}).`
    : "Judge returned no parseable verdict.";
}

interface BudgetExhaustedContext {
  severity: JudgeVerdict["severity"];
  usage: JudgeUsage;
  escalatedToOpus: boolean;
  evidence?: JudgeEvidence;
}

function budgetExhaustedVerdict(error: BudgetExhaustedError, partial: BudgetExhaustedContext): JudgeOutcome {
  return {
    verdict: "NEEDS_HUMAN",
    severity: partial.severity,
    reasoning: `LLM budget cap reached for this run; not judged. ${error.message}`,
    confidence: 0,
    ...partial.usage,
    escalatedToOpus: partial.escalatedToOpus,
    evidence: partial.evidence,
  };
}

const NO_USAGE: JudgeUsage = { llmCallsUsed: 0, costUsd: 0 };

export async function runJudge(input: JudgeInput, options: JudgeRunOptions): Promise<JudgeOutcome> {
  const sonnetModel = options.sonnetModel ?? DEFAULT_SONNET_MODEL;
  const opusModel = options.opusModel ?? DEFAULT_OPUS_MODEL;
  const threshold = options.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD;
  const request = {
    prompt: buildJudgePrompt(input, options.maxPayloadCharacters ?? DEFAULT_MAX_JUDGE_PAYLOAD_CHARACTERS),
    media: { video: options.video, endStateScreenshotBase64: input.endStateScreenshotBase64 } satisfies JudgeMediaInput,
  };

  resolveModelPricing(sonnetModel, options.modelPricing);
  resolveModelPricing(opusModel, options.modelPricing);

  let sonnet: JudgeCallResult;
  try {
    sonnet = await callJudgeModel(request, options.clientFactory(), { model: sonnetModel, pricing: options.modelPricing });
  } catch (error) {
    if (error instanceof BudgetExhaustedError) {
      return budgetExhaustedVerdict(error, { severity: "MEDIUM", usage: NO_USAGE, escalatedToOpus: false });
    }
    throw error;
  }
  if (!sonnet.verdict) {
    return {
      verdict: "NEEDS_HUMAN",
      severity: "MEDIUM",
      reasoning: describeJudgeFailure(sonnet),
      confidence: 0,
      ...sonnet.usage,
      infraError: sonnet.infraError,
      escalatedToOpus: false,
      evidence: sonnet.evidence,
    };
  }
  if (sonnet.verdict.confidence >= threshold) {
    return { ...sonnet.verdict, ...sonnet.usage, escalatedToOpus: false, evidence: sonnet.evidence };
  }

  let opus: JudgeCallResult;
  try {
    opus = await callJudgeModel(request, options.clientFactory(), { model: opusModel, pricing: options.modelPricing });
  } catch (error) {
    if (error instanceof BudgetExhaustedError) {
      return budgetExhaustedVerdict(error, {
        severity: sonnet.verdict.severity,
        usage: sonnet.usage,
        escalatedToOpus: false,
        evidence: sonnet.evidence,
      });
    }
    throw error;
  }
  const combinedUsage: JudgeUsage = {
    llmCallsUsed: sonnet.usage.llmCallsUsed + opus.usage.llmCallsUsed,
    costUsd: sonnet.usage.costUsd + opus.usage.costUsd,
  };
  const evidence = mergeJudgeEvidence([sonnet.evidence, opus.evidence]);

  if (!opus.verdict) {
    const failure = describeJudgeFailure(opus);
    return {
      verdict: "NEEDS_HUMAN",
      severity: sonnet.verdict.severity,
      reasoning: `Escalated to Opus after low Sonnet confidence; ${failure.charAt(0).toLowerCase()}${failure.slice(1)}`,
      confidence: 0,
      ...combinedUsage,
      infraError: opus.infraError,
      escalatedToOpus: true,
      evidence,
    };
  }
  if (opus.verdict.confidence < threshold) {
    return { ...opus.verdict, verdict: "NEEDS_HUMAN", ...combinedUsage, escalatedToOpus: true, evidence };
  }
  return { ...opus.verdict, ...combinedUsage, escalatedToOpus: true, evidence };
}
