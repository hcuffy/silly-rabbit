import {
  BudgetExhaustedError,
  boundPayload,
  DEFAULT_SONNET_MODEL,
  redactReadableSnapshot,
  type AnthropicLike,
  delimitUntrustedContent,
  describeModelProviderSetup,
  UNTRUSTED_CONTENT_NOTICE,
} from "@silly-rabbit/engine";
import { z } from "zod";
import type { ToolInputSchema } from "./anthropicToolSchema.js";
import { collapseSiblingRows } from "./siblingRowCollapse.js";

export interface OutcomeJudgeInput {
  description: string;
  expectedOutcome: string;
  ariaSnapshot: string;
  consoleErrors?: string[];
  secrets?: readonly string[];
}

export interface OutcomeJudgeResult {
  passed: boolean;
  reasoning: string;
  confidence: number;
}

export interface OutcomeJudgeOptions {
  clientFactory: () => AnthropicLike;
  model?: string;
  maxPayloadCharacters?: number;
}

const OUTCOME_TOOL_NAME = "submit_check_outcome";
const MAX_TOKENS = 1024;
export const DEFAULT_MAX_OUTCOME_PAYLOAD_CHARACTERS = 24_000;
const MAX_CONSOLE_ERROR_CHARACTERS = 4_000;

const OutcomeInputSchema = z.object({
  passed: z.boolean(),
  reasoning: z.string(),
  confidence: z.number().min(0).max(1),
});

function buildTool(): { name: string; description: string; input_schema: ToolInputSchema } {
  return {
    name: OUTCOME_TOOL_NAME,
    description: "Submit whether the observed evidence matches this check's expected outcome.",
    input_schema: {
      type: "object",
      properties: {
        passed: { type: "boolean", description: "Whether the expected outcome actually happened." },
        reasoning: { type: "string", description: "Short reasoning for the verdict." },
        confidence: { type: "number", description: "Calibrated confidence in [0,1]." },
      },
      required: ["passed", "reasoning", "confidence"],
      additionalProperties: false,
    },
  };
}

function describeCollapse(collapsedRowCount: number): string {
  return collapsedRowCount > 0
    ? ` Long runs of structurally identical sibling rows were collapsed (${collapsedRowCount} row(s) omitted; "...N more" lines mark them).`
    : "";
}

function buildPrompt(input: OutcomeJudgeInput, maxPayloadCharacters: number): string {
  const snapshot = redactReadableSnapshot(input.ariaSnapshot, input.secrets);
  const collapsed = snapshot.length > maxPayloadCharacters ? collapseSiblingRows(snapshot) : { text: snapshot, collapsedRowCount: 0 };
  const boundedSnapshot = boundPayload(collapsed.text, maxPayloadCharacters);
  const consoleErrorText =
    input.consoleErrors && input.consoleErrors.length > 0 ? redactReadableSnapshot(input.consoleErrors.join("; "), input.secrets) : undefined;
  return [
    redactReadableSnapshot(`Check performed: ${input.description}`, input.secrets),
    redactReadableSnapshot(`Expected outcome: ${input.expectedOutcome}`, input.secrets),
    `Observed accessibility-tree state after performing the check (secrets redacted).${describeCollapse(collapsed.collapsedRowCount)}`,
    UNTRUSTED_CONTENT_NOTICE,
    delimitUntrustedContent(boundedSnapshot.text),
    consoleErrorText
      ? `Console errors observed:\n${delimitUntrustedContent(boundPayload(consoleErrorText, MAX_CONSOLE_ERROR_CHARACTERS).text)}`
      : "No console errors observed.",
    "Decide whether the expected outcome actually happened, and submit your verdict via the tool.",
  ].join("\n\n");
}

export async function judgeOutcome(input: OutcomeJudgeInput, options: OutcomeJudgeOptions): Promise<OutcomeJudgeResult & { infraError?: string }> {
  const model = options.model ?? DEFAULT_SONNET_MODEL;

  try {
    const response = await options.clientFactory().messages.create({
      model,
      max_tokens: MAX_TOKENS,
      tools: [buildTool()],
      tool_choice: { type: "tool", name: OUTCOME_TOOL_NAME },
      messages: [{ role: "user", content: buildPrompt(input, options.maxPayloadCharacters ?? DEFAULT_MAX_OUTCOME_PAYLOAD_CHARACTERS) }],
    });

    const toolUse = response.content.find((block) => block.type === "tool_use" && block.name === OUTCOME_TOOL_NAME);
    const parsed = toolUse ? OutcomeInputSchema.safeParse(toolUse.input) : undefined;
    if (parsed?.success) {
      return { ...parsed.data, reasoning: redactReadableSnapshot(parsed.data.reasoning, input.secrets) };
    }

    return { passed: false, reasoning: "Outcome judge returned no parseable verdict.", confidence: 0 };
  } catch (error) {
    if (error instanceof BudgetExhaustedError) {
      return { passed: false, reasoning: `LLM budget cap reached for this run; outcome not judged. ${error.message}`, confidence: 0 };
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `outcome judge: ${model} unavailable — this check will show as NEEDS_HUMAN without a reasoned verdict. ` +
        `${describeModelProviderSetup(model)} to enable full judging (or check network/rate-limits if it is already ` +
        `configured). Detail: ${message}`,
    );
    return {
      passed: false,
      reasoning:
        `Outcome judge unavailable — showing NEEDS_HUMAN without a reasoned verdict. ` +
        `${describeModelProviderSetup(model)} to enable full judging (detail: ${message}).`,
      confidence: 0,
      infraError: message,
    };
  }
}
