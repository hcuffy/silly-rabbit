import { describe, expect, it } from "vitest";
import { RunStepSchema } from "../schemas/runStep.js";

const BASE_STEP = { index: 0, url: "https://a.example/", observedAt: new Date(), consoleErrorCount: 0, httpErrorCount: 0 };

describe("RunStepSchema.videoOffsetMs", () => {
  it("stays optional so legacy steps without it still parse", () => {
    const parsed = RunStepSchema.parse(BASE_STEP);

    expect(parsed).not.toHaveProperty("videoOffsetMs");
  });

  it.each([0, 1, 14_250])("accepts the nonnegative integer %d", (videoOffsetMs) => {
    expect(RunStepSchema.parse({ ...BASE_STEP, videoOffsetMs }).videoOffsetMs).toBe(videoOffsetMs);
  });

  it.each([-1, 1.5, Number.NaN, "14"])("rejects %s", (videoOffsetMs) => {
    expect(RunStepSchema.safeParse({ ...BASE_STEP, videoOffsetMs }).success).toBe(false);
  });
});
