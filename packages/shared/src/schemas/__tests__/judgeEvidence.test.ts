import { describe, expect, it } from "vitest";
import { DEFAULT_JUDGE_VIDEO_MAX_BYTES, JudgeEvidenceSchema, parseJudgeVideoMaxBytes } from "../judgeEvidence.js";

describe("JudgeEvidenceSchema", () => {
  it("accepts a video and a stills record with a fallback reason", () => {
    expect(JudgeEvidenceSchema.safeParse({ mode: "video", model: "gpt-6.3-astra", videoBytes: 1024 }).success).toBe(true);
    expect(JudgeEvidenceSchema.safeParse({ mode: "stills", stillsAttached: true, fallbackReason: "video_over_cap" }).success).toBe(true);
  });

  it("rejects an unknown mode or fallback reason", () => {
    expect(JudgeEvidenceSchema.safeParse({ mode: "audio" }).success).toBe(false);
    expect(JudgeEvidenceSchema.safeParse({ mode: "stills", fallbackReason: "because" }).success).toBe(false);
  });
});

describe("parseJudgeVideoMaxBytes", () => {
  it("defaults to 20 MiB when unset or blank", () => {
    expect(DEFAULT_JUDGE_VIDEO_MAX_BYTES).toBe(20 * 1024 * 1024);
    expect(parseJudgeVideoMaxBytes(undefined)).toBe(DEFAULT_JUDGE_VIDEO_MAX_BYTES);
    expect(parseJudgeVideoMaxBytes("  ")).toBe(DEFAULT_JUDGE_VIDEO_MAX_BYTES);
  });

  it("accepts a positive integer", () => {
    expect(parseJudgeVideoMaxBytes("1048576")).toBe(1_048_576);
  });

  it.each(["0", "-5", "1.5", "abc", "1e400"])("rejects %s with a message naming the variable", (raw) => {
    expect(() => parseJudgeVideoMaxBytes(raw)).toThrow(/JUDGE_VIDEO_MAX_BYTES/);
  });
});
