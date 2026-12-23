import { BudgetExhaustedError, type AnthropicLike, type AnthropicMessageResponse } from "@silly-rabbit/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { judgeOutcome } from "../outcomeJudge.js";

function toolUseResponse(input: unknown): AnthropicMessageResponse {
  return { content: [{ type: "tool_use", name: "submit_check_outcome", input }], usage: { input_tokens: 100, output_tokens: 50 } };
}

function fakeClient(response: AnthropicMessageResponse): AnthropicLike {
  return { messages: { create: () => Promise.resolve(response) } };
}

const BASE_INPUT = {
  description: "Submit a valid location",
  expectedOutcome: "the location appears in the table",
  ariaSnapshotMasked: '- heading "<TEXT>" [level=1]\n- table',
};

describe("judgeOutcome (explorer-spec §8.2) — distinct from runJudge, own tool/prompt", () => {
  it("a confident passed:true verdict is returned as-is", async () => {
    const client = fakeClient(toolUseResponse({ passed: true, reasoning: "row appeared", confidence: 0.9 }));
    const result = await judgeOutcome(BASE_INPUT, { clientFactory: () => client });
    expect(result).toMatchObject({ passed: true, reasoning: "row appeared", confidence: 0.9 });
    expect(result.infraError).toBeUndefined();
  });

  it("a confident passed:false verdict is returned as-is", async () => {
    const client = fakeClient(toolUseResponse({ passed: false, reasoning: "no row appeared", confidence: 0.85 }));
    const result = await judgeOutcome(BASE_INPUT, { clientFactory: () => client });
    expect(result).toMatchObject({ passed: false, reasoning: "no row appeared", confidence: 0.85 });
  });

  it("a malformed tool response degrades to a zero-confidence result, never throws", async () => {
    const client = fakeClient(toolUseResponse({ passed: "not-a-boolean" }));
    const result = await judgeOutcome(BASE_INPUT, { clientFactory: () => client });
    expect(result.confidence).toBe(0);
    expect(result.reasoning).toContain("no parseable verdict");
  });

  it("a refused/empty response degrades to a zero-confidence result, never throws", async () => {
    const client = fakeClient({ content: [], usage: { input_tokens: 50, output_tokens: 0 } });
    const result = await judgeOutcome(BASE_INPUT, { clientFactory: () => client });
    expect(result.confidence).toBe(0);
  });

  describe("infra/auth failures", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("a thrown network error is flagged distinctly, degrades to zero confidence, never throws", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const client: AnthropicLike = {
        messages: {
          create: () => {
            throw new Error("network down");
          },
        },
      };
      const result = await judgeOutcome(BASE_INPUT, { clientFactory: () => client });
      expect(result.confidence).toBe(0);
      expect(result.infraError).toBe("network down");
      expect(result.reasoning).toContain("unavailable");
    });
  });
});

describe("judgeOutcome — payload bounding and budget exhaustion", () => {
  function promptCapturingClient(): { client: AnthropicLike; prompts: string[] } {
    const prompts: string[] = [];
    return {
      prompts,
      client: {
        messages: {
          create: (parameters) => {
            prompts.push(parameters.messages[0]?.content ?? "");
            return Promise.resolve(toolUseResponse({ passed: true, reasoning: "ok", confidence: 0.9 }));
          },
        },
      },
    };
  }

  function largeTable(rowCount: number): string {
    const rows = Array.from({ length: rowCount }, (_, index) => `    - row "person ${index} <TEXT>":\n      - cell "<TEXT>"`);
    return ["- table:", ...rows].join("\n");
  }

  it("collapses long runs of identical rows before sending, and says so in the prompt", async () => {
    const { client, prompts } = promptCapturingClient();
    await judgeOutcome({ ...BASE_INPUT, ariaSnapshotMasked: largeTable(2_000) }, { clientFactory: () => client });

    const prompt = prompts[0] ?? "";
    expect(prompt).toContain("...1997 more rows");
    expect(prompt).toContain("1997 row(s) omitted");
    expect(prompt).not.toContain("person 1500");
    expect(prompt.length).toBeLessThan(2_000);
  });

  it("passes a small list through unchanged — a 10-row list is never collapsed, so every row stays verifiable", async () => {
    const { client, prompts } = promptCapturingClient();
    const smallList = ["- list:", ...Array.from({ length: 10 }, (_, index) => `  - listitem "Customer ${index}"`)].join("\n");

    await judgeOutcome({ ...BASE_INPUT, ariaSnapshotMasked: smallList }, { clientFactory: () => client });

    const prompt = prompts[0] ?? "";
    expect(prompt).toContain(smallList);
    expect(prompt).toContain('listitem "Customer 7"');
    expect(prompt).not.toContain("more listitems");
    expect(prompt).not.toContain("collapsed");
  });

  it("enforces the hard payload ceiling with truncation metadata when rows are not collapsible", async () => {
    const { client, prompts } = promptCapturingClient();
    const distinctLines = Array.from({ length: 5_000 }, (_, index) => (index % 2 === 0 ? `- heading "h ${index}"` : `- paragraph: p ${index}`)).join(
      "\n",
    );

    await judgeOutcome({ ...BASE_INPUT, ariaSnapshotMasked: distinctLines }, { clientFactory: () => client, maxPayloadCharacters: 3_000 });

    const prompt = prompts[0] ?? "";
    expect(prompt).toContain("[TRUNCATED: kept the first");
    expect(prompt.length).toBeLessThan(3_000 + 1_500);
  });

  it("bounds an enormous console-error list", async () => {
    const { client, prompts } = promptCapturingClient();
    const consoleErrors = Array.from({ length: 2_000 }, (_, index) => `TypeError: failure number ${index} at app.js`);

    await judgeOutcome({ ...BASE_INPUT, consoleErrors }, { clientFactory: () => client });

    expect(prompts[0]?.length).toBeLessThan(8_000);
    expect(prompts[0]).toContain("[TRUNCATED");
  });

  it("maps BudgetExhaustedError to a zero-confidence not-passed result instead of throwing", async () => {
    const client: AnthropicLike = {
      messages: {
        create: () => {
          throw new BudgetExhaustedError("maxLlmCalls", 3, 0.2);
        },
      },
    };

    const result = await judgeOutcome(BASE_INPUT, { clientFactory: () => client });

    expect(result.passed).toBe(false);
    expect(result.confidence).toBe(0);
    expect(result.reasoning).toContain("LLM budget cap reached");
    expect(result.infraError).toBeUndefined();
  });
});
