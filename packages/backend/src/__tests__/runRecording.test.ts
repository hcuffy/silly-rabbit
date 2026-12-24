import type { CapturedObservation } from "@silly-rabbit/engine";
import { describe, expect, it } from "vitest";
import { buildRunStep } from "../runRecording.js";

const OBSERVATION = { url: "https://a.example/page", documentTitle: "Page" } as CapturedObservation;

describe("buildRunStep — videoOffsetMs", () => {
  it("carries the video offset from the observation context", () => {
    expect(buildRunStep(OBSERVATION, 2, { videoOffsetMs: 3200 })).toMatchObject({ index: 2, videoOffsetMs: 3200 });
  });

  it("keeps a zero offset, since the very first moment of the recording is a valid position", () => {
    expect(buildRunStep(OBSERVATION, 0, { videoOffsetMs: 0 })).toHaveProperty("videoOffsetMs", 0);
  });

  it("omits the field entirely when video is not being recorded", () => {
    expect(buildRunStep(OBSERVATION, 0, { blockedActions: [] })).not.toHaveProperty("videoOffsetMs");
    expect(buildRunStep(OBSERVATION, 0)).not.toHaveProperty("videoOffsetMs");
  });
});
