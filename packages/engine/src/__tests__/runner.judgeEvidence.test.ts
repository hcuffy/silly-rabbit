import { describe, expect, it, vi } from "vitest";
import type { AnthropicMediaLike, AnthropicMessageResponse, JudgeVideoAttachment } from "../judge.js";
import { catalogPricingTable } from "../llm/modelCatalog.js";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation, EngineLoopInput } from "../types.js";

const VIDEO: JudgeVideoAttachment = { kind: "available", video: { mediaType: "video/webm", base64Data: "AAAA", sizeBytes: 3 } };

function observation(url: string, ariaSnapshot: string, screenshot?: string): CapturedObservation {
  return { url, ariaSnapshot, ...(screenshot ? { screenshotBuffer: Buffer.from(screenshot) } : {}) };
}

const VERDICT: AnthropicMessageResponse = {
  content: [{ type: "tool_use", name: "submit_verdict", input: { verdict: "REGRESSION", severity: "HIGH", reasoning: "r", confidence: 0.9 } }],
  usage: { input_tokens: 10, output_tokens: 5 },
};

function client(): { instance: AnthropicMediaLike; models: string[] } {
  const models: string[] = [];
  return {
    models,
    instance: {
      messages: {
        create: (parameters) => {
          models.push(parameters.model);
          return Promise.resolve(VERDICT);
        },
      },
    },
  };
}

async function divergingLoop(judge: EngineLoopInput["judge"], screenshots = false) {
  const urls = ["https://dev.example/a", "https://dev.example/b"];
  const baseline = await runEngineLoop({
    runId: "run-1",
    charter: "c",
    observations: urls.map((url) => observation(url, '- heading "Page"')),
    existingBaselines: [],
    existingFindings: [],
    judge,
  });
  return runEngineLoop({
    runId: "run-2",
    charter: "c",
    observations: urls.map((url) => observation(url, '- heading "Page"\n- text "changed"', screenshots ? "png" : undefined)),
    existingBaselines: baseline.baselines,
    existingFindings: [],
    judge,
  });
}

describe("runEngineLoop — run-level judge evidence", () => {
  it("loads the recording once for the whole run and reports video evidence when a video-capable model judged", async () => {
    const loader = vi.fn(() => Promise.resolve(VIDEO));
    const { instance } = client();
    const output = await divergingLoop({
      clientFactory: () => instance,
      sonnetModel: "gpt-6.3-astra",
      modelPricing: catalogPricingTable(),
      video: loader,
    });

    expect(output.findings.filter((finding) => finding.type === "STATE_DIVERGENCE")).toHaveLength(2);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(output.judgeEvidence).toEqual({ mode: "video", model: "gpt-6.3-astra", videoBytes: 3 });
  });

  it("reports stills with the fallback reason and never reads the recording for a model without video support", async () => {
    const loader = vi.fn(() => Promise.resolve(VIDEO));
    const { instance } = client();
    const output = await divergingLoop({ clientFactory: () => instance, modelPricing: catalogPricingTable(), video: loader }, true);

    expect(loader).not.toHaveBeenCalled();
    expect(output.judgeEvidence).toMatchObject({ mode: "stills", stillsAttached: true, fallbackReason: "model_without_video_support" });
  });

  it("reports no evidence when no divergence reached the judge", async () => {
    const { instance } = client();
    const output = await runEngineLoop({
      runId: "run-1",
      charter: "c",
      observations: [observation("https://dev.example/a", '- heading "Page"')],
      existingBaselines: [],
      existingFindings: [],
      judge: { clientFactory: () => instance, video: VIDEO },
    });
    expect(output.judgeEvidence).toBeUndefined();
  });
});
