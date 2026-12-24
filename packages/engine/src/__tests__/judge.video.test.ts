import { describe, expect, it, vi } from "vitest";
import {
  runJudge,
  type AnthropicMediaContentBlock,
  type AnthropicMediaLike,
  type AnthropicMessageResponse,
  type JudgeVideoAttachment,
  type JudgeVideoSource,
} from "../judge.js";
import { mergeJudgeEvidence } from "../judgeMedia.js";
import { catalogPricingTable } from "../llm/modelCatalog.js";
import { ProviderRequestError } from "../llm/providerErrors.js";

const ASTRA = "gpt-6.3-astra";
const SONNET = "claude-sonnet-4-6";
const PRICING = catalogPricingTable();
const SCREENSHOT = "c2NyZWVuc2hvdA==";

const VIDEO: JudgeVideoAttachment = { kind: "available", video: { mediaType: "video/webm", base64Data: "AAAA", sizeBytes: 3 } };

const INPUT = {
  charter: "test the locations flow",
  screenId: "screen-1",
  baselineAriaSnapshotMasked: '- heading "Locations" [level=1]',
  currentAriaSnapshotMasked: '- heading "Locations" [level=1]\n- text "extra"',
};

function verdictResponse(confidence: number): AnthropicMessageResponse {
  return {
    content: [{ type: "tool_use", name: "submit_verdict", input: { verdict: "REGRESSION", severity: "HIGH", reasoning: "r", confidence } }],
    usage: { input_tokens: 100, output_tokens: 50 },
  };
}

interface RecordedCall {
  model: string;
  content: string | AnthropicMediaContentBlock[];
}

function recordingClient(replies: Array<AnthropicMessageResponse | Error>): { client: AnthropicMediaLike; calls: RecordedCall[] } {
  const queue = [...replies];
  const calls: RecordedCall[] = [];
  return {
    calls,
    client: {
      messages: {
        create: (parameters) => {
          calls.push({ model: parameters.model, content: parameters.messages[0]?.content ?? "" });
          const next = queue.shift();
          if (!next) {
            return Promise.reject(new Error("recordingClient: no more replies"));
          }
          return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
        },
      },
    },
  };
}

function blockTypes(content: RecordedCall["content"]): string[] {
  return typeof content === "string" ? ["string"] : content.map((block) => block.type);
}

function options(client: AnthropicMediaLike, overrides: { sonnetModel?: string; opusModel?: string; video?: JudgeVideoSource } = {}) {
  return { clientFactory: () => client, modelPricing: PRICING, ...overrides };
}

describe("runJudge — video evidence", () => {
  it("sends the recorded video before the prompt to a video-capable model and records video evidence", async () => {
    const { client, calls } = recordingClient([verdictResponse(0.9)]);
    const result = await runJudge(INPUT, options(client, { sonnetModel: ASTRA, video: VIDEO }));

    expect(blockTypes(calls[0]?.content ?? "")).toEqual(["video", "text"]);
    const block = (calls[0]?.content as AnthropicMediaContentBlock[])[0];
    expect(block).toEqual({ type: "video", source: { type: "base64", media_type: "video/webm", data: "AAAA" } });
    expect(result.evidence).toEqual({ mode: "video", model: ASTRA, videoBytes: 3 });
  });

  it("falls back to text-only stills when the model cannot take video, without loading the video at all", async () => {
    const loader = vi.fn(() => Promise.resolve(VIDEO));
    const { client, calls } = recordingClient([verdictResponse(0.9)]);
    const result = await runJudge(INPUT, options(client, { sonnetModel: "claude-cli:sonnet", video: loader }));

    expect(loader).not.toHaveBeenCalled();
    expect(calls[0]?.content).toEqual(expect.any(String));
    expect(result.evidence).toEqual({
      mode: "stills",
      model: "claude-cli:sonnet",
      stillsAttached: false,
      fallbackReason: "model_without_video_support",
    });
  });

  it("falls back with no_video when the run has no recording", async () => {
    const { client } = recordingClient([verdictResponse(0.9)]);
    const result = await runJudge(INPUT, options(client, { sonnetModel: ASTRA }));
    expect(result.evidence).toMatchObject({ mode: "stills", fallbackReason: "no_video" });
  });

  it.each(["video_over_cap", "video_unreadable", "no_video"] as const)("passes the loader's %s reason through to the evidence", async (reason) => {
    const { client, calls } = recordingClient([verdictResponse(0.9)]);
    const result = await runJudge(INPUT, options(client, { sonnetModel: ASTRA, video: { kind: "unavailable", reason } }));

    expect(result.evidence).toMatchObject({ mode: "stills", model: ASTRA, fallbackReason: reason });
    expect(blockTypes(calls[0]?.content ?? "")).not.toContain("video");
  });

  it("treats a loader that throws as video_unreadable instead of failing the judgment", async () => {
    const { client } = recordingClient([verdictResponse(0.9)]);
    const result = await runJudge(INPUT, options(client, { sonnetModel: ASTRA, video: () => Promise.reject(new Error("disk gone")) }));

    expect(result.verdict).toBe("REGRESSION");
    expect(result.evidence).toMatchObject({ mode: "stills", fallbackReason: "video_unreadable" });
  });

  it("attaches the end-state screenshot as a still when the model can see images, and notes it in the evidence", async () => {
    const { client, calls } = recordingClient([verdictResponse(0.9)]);
    const result = await runJudge({ ...INPUT, endStateScreenshotBase64: SCREENSHOT }, options(client, { sonnetModel: SONNET }));

    expect(blockTypes(calls[0]?.content ?? "")).toEqual(["image", "text"]);
    expect(result.evidence).toMatchObject({ mode: "stills", stillsAttached: true, fallbackReason: "no_video" });
  });

  it("does not attach a screenshot to a model that cannot see images", async () => {
    const { client, calls } = recordingClient([verdictResponse(0.9)]);
    const result = await runJudge({ ...INPUT, endStateScreenshotBase64: SCREENSHOT }, options(client, { sonnetModel: "claude-cli:sonnet" }));

    expect(calls[0]?.content).toEqual(expect.any(String));
    expect(result.evidence?.stillsAttached).toBe(false);
  });

  it("escalates from a stills-only standard model to the video-capable judge model and reports that video was used", async () => {
    const { client, calls } = recordingClient([verdictResponse(0.2), verdictResponse(0.95)]);
    const result = await runJudge(INPUT, options(client, { sonnetModel: SONNET, opusModel: ASTRA, video: VIDEO }));

    expect(calls.map((call) => call.model)).toEqual([SONNET, ASTRA]);
    expect(blockTypes(calls[0]?.content ?? "")).toEqual(["string"]);
    expect(blockTypes(calls[1]?.content ?? "")).toEqual(["video", "text"]);
    expect(result.escalatedToOpus).toBe(true);
    expect(result.evidence).toMatchObject({ mode: "video", model: ASTRA });
    expect(result.llmCallsUsed).toBe(2);
  });

  it("retries once without the video, and says so, when the provider rejects the video payload", async () => {
    const rejection = new ProviderRequestError("openai", "request failed with HTTP 413", 413);
    const { client, calls } = recordingClient([rejection, verdictResponse(0.9)]);
    const result = await runJudge(INPUT, options(client, { sonnetModel: ASTRA, video: VIDEO }));

    expect(calls).toHaveLength(2);
    expect(blockTypes(calls[0]?.content ?? "")).toContain("video");
    expect(blockTypes(calls[1]?.content ?? "")).not.toContain("video");
    expect(result.verdict).toBe("REGRESSION");
    expect(result.infraError).toBeUndefined();
    expect(result.llmCallsUsed).toBe(2);
    expect(result.evidence).toMatchObject({ mode: "stills", fallbackReason: "provider_rejected_video" });
  });

  it("does not retry without video on an unrelated provider failure", async () => {
    const outage = new ProviderRequestError("openai", "request failed with HTTP 503", 503);
    const { client, calls } = recordingClient([outage]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runJudge(INPUT, options(client, { sonnetModel: ASTRA, video: VIDEO }));

    expect(calls).toHaveLength(1);
    expect(result.verdict).toBe("NEEDS_HUMAN");
    expect(result.infraError).toContain("503");
    expect(result.evidence).toMatchObject({ mode: "video" });
  });

  it("explains a video-capable model's fallback, not the earlier model's lack of support, when escalation could not use the video", async () => {
    const { client } = recordingClient([verdictResponse(0.2), verdictResponse(0.95)]);
    const result = await runJudge(
      INPUT,
      options(client, { sonnetModel: SONNET, opusModel: ASTRA, video: { kind: "unavailable", reason: "video_over_cap" } }),
    );

    expect(result.evidence).toMatchObject({ mode: "stills", model: ASTRA, fallbackReason: "video_over_cap" });
  });
});

describe("mergeJudgeEvidence", () => {
  it("prefers video over any fallback", () => {
    const merged = mergeJudgeEvidence([
      { mode: "stills", fallbackReason: "no_video" },
      { mode: "video", model: ASTRA, videoBytes: 5 },
    ]);
    expect(merged).toMatchObject({ mode: "video", videoBytes: 5 });
  });

  it("prefers a specific fallback reason over model_without_video_support", () => {
    const merged = mergeJudgeEvidence([
      { mode: "stills", fallbackReason: "model_without_video_support" },
      { mode: "stills", fallbackReason: "provider_rejected_video" },
    ]);
    expect(merged?.fallbackReason).toBe("provider_rejected_video");
  });

  it("falls back to model_without_video_support when nothing more specific exists, and ignores undefined entries", () => {
    expect(mergeJudgeEvidence([undefined, { mode: "stills", fallbackReason: "model_without_video_support" }])?.fallbackReason).toBe(
      "model_without_video_support",
    );
    expect(mergeJudgeEvidence([undefined, undefined])).toBeUndefined();
    expect(mergeJudgeEvidence([])).toBeUndefined();
  });
});
