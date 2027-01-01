import type { AgentObservation, AnthropicToolDefinition, AnthropicVisionLike, SafetyCheckAcknowledgement } from "@silly-rabbit/engine";
import { AgentEndStateExpectationSchema, type AgentEndStateExpectation } from "@silly-rabbit/shared";
import { z } from "zod";

export const SUCCESS_CRITERIA_TOOL_NAME = "lock_success_criteria";
const CRITERIA_MAX_TOKENS = 500;

export interface LockedSuccessCriteria {
  readonly expectation: Readonly<AgentEndStateExpectation> | undefined;
}

export interface SuccessCriteriaRequest {
  client: AnthropicVisionLike;
  model: string;
  charter: string;
  startPage: AgentObservation;
  acknowledged: readonly SafetyCheckAcknowledgement[];
}

function buildSuccessCriteriaTool(): AnthropicToolDefinition {
  const schema = Object.fromEntries(
    Object.entries(z.toJSONSchema(AgentEndStateExpectationSchema, { io: "input" })).filter(([key]) => key !== "$schema"),
  );
  return {
    name: SUCCESS_CRITERIA_TOOL_NAME,
    description: "Fix the conditions a script will check to decide whether the goal was reached.",
    input_schema: { ...schema, type: "object" },
  };
}

function buildSuccessCriteriaPrompt(charter: string, startPage: AgentObservation): string {
  return [
    "Define how a script will decide that a goal in a web application was reached. No action has been taken yet.",
    `Goal: ${charter}`,
    "Rules:",
    "- These conditions are locked now and cannot be changed after the application responds.",
    "- textVisible must be the complete accessible name or text of one element that appears only on success. Partial text does not match.",
    "- urlContains must be whole path or query segments of the address shown on success.",
    "- Never use a condition that a failure or error page would also meet.",
    "- Omit a condition you cannot predict.",
    `Start page: ${startPage.url}${startPage.title ? ` (title: ${startPage.title})` : ""}`,
    "Accessibility snapshot of the start page:",
    startPage.aria.text,
  ].join("\n");
}

export async function lockSuccessCriteria(request: SuccessCriteriaRequest): Promise<LockedSuccessCriteria> {
  const { client, model, charter, startPage, acknowledged } = request;
  const response = await client.messages.create({
    ...(acknowledged.length > 0 ? { acknowledgedSafetyChecks: acknowledged } : {}),
    model,
    max_tokens: CRITERIA_MAX_TOKENS,
    tools: [buildSuccessCriteriaTool()],
    tool_choice: { type: "tool", name: SUCCESS_CRITERIA_TOOL_NAME },
    messages: [{ role: "user", content: [{ type: "text", text: buildSuccessCriteriaPrompt(charter, startPage) }] }],
  });
  const toolUse = response.content.find((block) => block.type === "tool_use" && block.name === SUCCESS_CRITERIA_TOOL_NAME);
  const parsed = toolUse?.type === "tool_use" ? AgentEndStateExpectationSchema.safeParse(toolUse.input) : undefined;
  return Object.freeze({ expectation: parsed?.success ? Object.freeze(parsed.data) : undefined });
}
