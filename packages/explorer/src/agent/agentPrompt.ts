import { describeAllowedActions, type AllowedActions } from "@silly-rabbit/shared";
import { describeTransition, type ActionOutcome, type AgentObservation, type AnthropicContentBlock, type BatchResult } from "@silly-rabbit/engine";

export const HISTORY_TURNS_IN_PROMPT = 6;

export interface TurnRecord {
  turn: number;
  summary: string;
}

function describeOutcome(outcome: ActionOutcome): string {
  const detail = outcome.detail ? ` (${outcome.detail})` : "";
  return `${outcome.description} -> ${outcome.status}${detail}`;
}

export function summarizeBatch(turn: number, batch: BatchResult): TurnRecord {
  const actions = batch.outcomes.map(describeOutcome).join("; ");
  return { turn, summary: `${actions} | result: ${describeTransition(batch.transition)}` };
}

export interface AgentPromptInput {
  charter: string;
  turn: number;
  maxTurns: number;
  history: readonly TurnRecord[];
  observation: AgentObservation;
  allowedActions?: AllowedActions;
}

export function buildAgentPrompt(input: AgentPromptInput): AnthropicContentBlock[] {
  const { charter, turn, maxTurns, history, observation } = input;
  const recent = history.slice(-HISTORY_TURNS_IN_PROMPT).map((record) => `turn ${record.turn}: ${record.summary}`);
  const text = [
    "You drive a web application through its accessibility tree to achieve a goal.",
    `Goal: ${charter}`,
    "Rules:",
    "- Target elements only by accessible role and name, label, placeholder or visible text exactly as shown in the snapshot. " +
      "Never invent selectors or test ids.",
    "- Return 1-5 actions per turn. They run in order and stop at the first failure or page navigation; you then see the new state.",
    "- Put every field fill before the click that submits them in the same batch.",
    "- If several elements share a name, set nth (0-based).",
    "- Never invent credentials or personal data. " + "Do not repeat an action that already failed or changed nothing; try a different approach.",
    "- Set goalReached only when the snapshot already shows the goal is satisfied, " +
      "and declare expectedEndState (urlContains and/or textVisible) so a script can verify the claim.",
    "- Set needsVision if the snapshot is not enough to decide; " + "click_at coordinates are only valid on a turn that includes a screenshot.",
    ...describeAllowedActions(input.allowedActions).map((line) => `- ${line}`),
    `Turn ${turn} of ${maxTurns}.`,
    recent.length > 0 ? `Recent turns:\n${recent.join("\n")}` : "Recent turns: none yet.",
    ...(observation.notice ? [`Notice: ${observation.notice}`] : []),
    `Current page: ${observation.url}${observation.title ? ` (title: ${observation.title})` : ""}`,
    `Accessibility snapshot${observation.aria.truncated ? " (truncated)" : ""}:`,
    observation.aria.text.trim().length > 0 ? observation.aria.text : "(empty)",
  ].join("\n");
  const blocks: AnthropicContentBlock[] = [{ type: "text", text }];
  if (observation.screenshotBase64) {
    blocks.push({ type: "image", source: { type: "base64", media_type: "image/png", data: observation.screenshotBase64 } });
  }
  return blocks;
}
