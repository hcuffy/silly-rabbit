import { describe, expect, it } from "vitest";
import { buildAgentPrompt } from "../agent/agentPrompt.js";

function promptText(notice: string | undefined): string {
  const [block] = buildAgentPrompt({
    charter: "open the reports",
    turn: 2,
    maxTurns: 5,
    history: [],
    observation: {
      url: "http://app.local/",
      aria: { text: '- heading "Home"', truncated: false, estimatedTokens: 4, ambiguous: false },
      ...(notice ? { notice } : {}),
    },
  });
  return block?.type === "text" ? block.text : "";
}

describe("buildAgentPrompt notice", () => {
  it("tells the model about an action that was blocked after it had been reported", () => {
    expect(promptText('Blocked: "click admin" was sent back.')).toContain('Notice: Blocked: "click admin" was sent back.');
  });

  it("adds no notice line when there is nothing to report", () => {
    expect(promptText(undefined)).not.toContain("Notice:");
  });
});
