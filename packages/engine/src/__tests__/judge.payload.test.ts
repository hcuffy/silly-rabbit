import { describe, expect, it } from "vitest";
import { BudgetExhaustedError } from "../budget.js";
import { runJudge, type AnthropicLike, type AnthropicMessageResponse } from "../judge.js";

function toolUseResponse(input: unknown, usage = { input_tokens: 100, output_tokens: 50 }): AnthropicMessageResponse {
  return { content: [{ type: "tool_use", name: "submit_verdict", input }], usage };
}

const BASE_INPUT = {
  charter: "test the locations flow",
  screenId: "screen-1",
  baselineAriaSnapshotMasked: '- heading "Locations" [level=1]',
  currentAriaSnapshotMasked: '- heading "Locations" [level=1]\n- text "extra"',
};

describe("runJudge — payload bounding and budget exhaustion", () => {
  function capturingClient(responses: AnthropicMessageResponse[]): { client: AnthropicLike; prompts: string[] } {
    const queue = [...responses];
    const prompts: string[] = [];
    return {
      prompts,
      client: {
        messages: {
          create: (parameters) => {
            prompts.push(parameters.messages[0]?.content ?? "");
            const next = queue.shift();
            return next ? Promise.resolve(next) : Promise.reject(new Error("no more canned responses"));
          },
        },
      },
    };
  }

  const confident = toolUseResponse({ verdict: "REGRESSION", severity: "HIGH", reasoning: "r", confidence: 0.9 });
  const unsure = toolUseResponse({ verdict: "INTENDED_CHANGE", severity: "LOW", reasoning: "r", confidence: 0.1 });

  function bigTree(label: string): string {
    return Array.from({ length: 4_000 }, (_, index) => `- row "${label} ${index}"`).join("\n");
  }

  it("sends a diff of the changed lines, not both full trees", async () => {
    const { client, prompts } = capturingClient([confident]);
    const baseline = `${bigTree("stable")}\n- button "Save"`;
    const current = `${bigTree("stable")}\n- button "Submit"`;

    await runJudge({ ...BASE_INPUT, baselineAriaSnapshotMasked: baseline, currentAriaSnapshotMasked: current }, { clientFactory: () => client });

    const prompt = prompts[0] ?? "";
    expect(prompt).toContain('-- button "Save"');
    expect(prompt).toContain('+- button "Submit"');
    expect(prompt).not.toContain("stable 2000");
    expect(prompt.length).toBeLessThan(2_000);
  });

  it("enforces the hard payload ceiling and says so when the diff itself is too large", async () => {
    const { client, prompts } = capturingClient([confident]);

    await runJudge(
      { ...BASE_INPUT, baselineAriaSnapshotMasked: bigTree("old"), currentAriaSnapshotMasked: bigTree("new") },
      { clientFactory: () => client, maxPayloadCharacters: 5_000 },
    );

    const prompt = prompts[0] ?? "";
    expect(prompt).toContain("[TRUNCATED: payload ceiling 5000 characters");
    expect(prompt).toContain('-- row "old 0"');
    expect(prompt).toContain('+- row "new 0"');
    expect(prompt.length).toBeLessThan(5_000 + 1_500);
  });

  it("returns a NEEDS_HUMAN verdict, with zero usage, when the budget is already exhausted before the Sonnet call", async () => {
    const client: AnthropicLike = {
      messages: {
        create: () => {
          throw new BudgetExhaustedError("maxLlmCalls", 5, 0.1);
        },
      },
    };

    const result = await runJudge(BASE_INPUT, { clientFactory: () => client });

    expect(result.verdict).toBe("NEEDS_HUMAN");
    expect(result.confidence).toBe(0);
    expect(result.llmCallsUsed).toBe(0);
    expect(result.infraError).toBeUndefined();
    expect(result.reasoning).toContain("LLM budget cap reached");
  });

  it("keeps Sonnet's usage and severity and does not escalate when the budget runs out before the Opus call", async () => {
    const queue = [unsure];
    const client: AnthropicLike = {
      messages: {
        create: () => {
          const next = queue.shift();
          if (!next) {
            throw new BudgetExhaustedError("maxUsdPerRun", 1, 1);
          }
          return Promise.resolve(next);
        },
      },
    };

    const result = await runJudge(BASE_INPUT, { clientFactory: () => client });

    expect(result.verdict).toBe("NEEDS_HUMAN");
    expect(result.severity).toBe("LOW");
    expect(result.escalatedToOpus).toBe(false);
    expect(result.llmCallsUsed).toBe(1);
    expect(result.costUsd).toBeGreaterThan(0);
  });
});
