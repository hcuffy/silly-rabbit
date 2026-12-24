import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startVideoRecording } from "../videoRecording.js";

describe("video recording elapsedMs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is undefined until the recorded page exists, so setup before it never skews offsets", async () => {
    const recording = await startVideoRecording({ destinationPath: join(tmpdir(), "elapsed-unused.webm") });
    vi.advanceTimersByTime(5000);

    expect(recording.elapsedMs()).toBeUndefined();
  });

  it("counts whole milliseconds from when the recorded page was tracked", async () => {
    const recording = await startVideoRecording({ destinationPath: join(tmpdir(), "elapsed-unused.webm") });
    vi.advanceTimersByTime(5000);
    recording.trackPage({} as Page);
    expect(recording.elapsedMs()).toBe(0);

    vi.advanceTimersByTime(14_250);

    expect(recording.elapsedMs()).toBe(14_250);
  });
});
