import { describe, expect, it, vi } from "vitest";
import {
  computeCostUsd,
  DEFAULT_OPUS_MODEL,
  DEFAULT_SONNET_MODEL,
  InvalidModelPricingError,
  runJudge,
  UnpricedModelError,
  type AnthropicLike,
  type AnthropicMessageResponse,
} from "../judge.js";
import { assertRunModelsPriced } from "../preflight.js";

function toolUseResponse(input: unknown, usage: { input_tokens: number; output_tokens: number }): AnthropicMessageResponse {
  return { content: [{ type: "tool_use", name: "submit_verdict", input }], usage };
}

function fakeClient(responses: AnthropicMessageResponse[]): AnthropicLike {
  const queue = [...responses];
  return {
    messages: {
      create: () => {
        const next = queue.shift();
        if (!next) {
          throw new Error("fakeClient: no more canned responses");
        }
        return Promise.resolve(next);
      },
    },
  };
}

const BASE_INPUT = {
  charter: "test the locations flow",
  screenId: "screen-1",
  baselineAriaSnapshotMasked: '- heading "Locations" [level=1]',
  currentAriaSnapshotMasked: '- heading "Locations" [level=1]\n- text "extra"',
};

describe("fail-closed cost pricing (HEN-159)", () => {
  const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 };

  it("computeCostUsd prices a known model from the bundled table", () => {
    expect(computeCostUsd(DEFAULT_SONNET_MODEL, usage)).toBe(18);
  });

  it("computeCostUsd throws UnpricedModelError naming the model for an unknown model", () => {
    expect(() => computeCostUsd("mystery-model", usage)).toThrow(UnpricedModelError);
    expect(() => computeCostUsd("mystery-model", usage)).toThrow(/"mystery-model".*modelPricing/);
  });

  it("computeCostUsd uses an override price for an otherwise-unknown model", () => {
    expect(computeCostUsd("mystery-model", usage, { "mystery-model": { inputPerMTok: 1, outputPerMTok: 2 } })).toBe(3);
  });

  it("an override price takes precedence over the bundled price", () => {
    expect(computeCostUsd(DEFAULT_SONNET_MODEL, usage, { [DEFAULT_SONNET_MODEL]: { inputPerMTok: 1, outputPerMTok: 1 } })).toBe(2);
  });

  it("runJudge with an unpriced model throws before any client call is made", async () => {
    const create = vi.fn();
    const clientFactory = vi.fn(() => ({ messages: { create } }));

    await expect(runJudge(BASE_INPUT, { clientFactory, sonnetModel: "mystery-model" })).rejects.toThrow(UnpricedModelError);

    expect(clientFactory).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("runJudge checks the escalation model too, so a run never fails mid-way on the Opus price", async () => {
    const create = vi.fn();
    await expect(runJudge(BASE_INPUT, { clientFactory: () => ({ messages: { create } }), opusModel: "mystery-opus" })).rejects.toThrow(
      /mystery-opus/,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("runJudge with an override price for the unknown model runs and reports a non-zero cost", async () => {
    const client = fakeClient([
      toolUseResponse({ verdict: "REGRESSION", severity: "HIGH", reasoning: "x", confidence: 0.9 }, { input_tokens: 1_000_000, output_tokens: 0 }),
    ]);
    const result = await runJudge(BASE_INPUT, {
      clientFactory: () => client,
      sonnetModel: "mystery-model",
      opusModel: DEFAULT_OPUS_MODEL,
      modelPricing: { "mystery-model": { inputPerMTok: 7, outputPerMTok: 1 } },
    });

    expect(result.costUsd).toBe(7);
  });

  it.each(["constructor", "__proto__", "toString"])("prototype key %s as a model name is treated as unpriced, never NaN", (model) => {
    expect(() => computeCostUsd(model, usage)).toThrow(UnpricedModelError);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])("an override price of %s is rejected", (bad) => {
    expect(() => computeCostUsd("mystery-model", usage, { "mystery-model": { inputPerMTok: bad, outputPerMTok: 1 } })).toThrow(
      InvalidModelPricingError,
    );
  });
});

describe("assertRunModelsPriced", () => {
  it("passes for the bundled run models", () => {
    expect(() => assertRunModelsPriced()).not.toThrow();
  });

  it("throws UnpricedModelError before any run for an unknown model", () => {
    expect(() => assertRunModelsPriced(undefined, [DEFAULT_SONNET_MODEL, "mystery-model"])).toThrow(UnpricedModelError);
  });

  it("accepts an unknown model that has an override price", () => {
    expect(() => assertRunModelsPriced({ "mystery-model": { inputPerMTok: 1, outputPerMTok: 2 } }, ["mystery-model"])).not.toThrow();
  });
});
