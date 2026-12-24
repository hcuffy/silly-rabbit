import type { AnthropicToolDefinition } from "@silly-rabbit/engine";
import { AgentTurnSchema, type AgentTurn } from "@silly-rabbit/shared";
import { z } from "zod";

export const AGENT_TURN_TOOL_NAME = "submit_turn";

export function buildAgentTurnTool(): AnthropicToolDefinition {
  const schema = Object.fromEntries(Object.entries(z.toJSONSchema(AgentTurnSchema, { io: "input" })).filter(([key]) => key !== "$schema"));
  return {
    name: AGENT_TURN_TOOL_NAME,
    description: "Submit the next batch of 1-5 sequential browser actions, or report that the goal is reached.",
    input_schema: { ...schema, type: "object" },
  };
}

export function parseAgentTurn(response: { content: Array<{ type: string; name?: string; input?: unknown }> }): AgentTurn | undefined {
  const toolUse = response.content.find((block) => block.type === "tool_use" && block.name === AGENT_TURN_TOOL_NAME);
  const parsed = toolUse ? AgentTurnSchema.safeParse(toolUse.input) : undefined;
  return parsed?.success ? parsed.data : undefined;
}
