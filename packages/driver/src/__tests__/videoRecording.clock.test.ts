import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startVideoRecording } from "../videoRecording.js";

const STARTED_AT = 1_000_000;
const REQUEST = { destinationPath: join(tmpdir(), "silly-rabbit-clock-test.webm") };
const PAGE = { video: () => null } as unknown as Page;

describe("startVideoRecording — elapsedMs", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports nothing until a page is tracked, then the time since tracking, never below zero", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(STARTED_AT);
    const recording = await startVideoRecording(REQUEST);
    expect(recording.elapsedMs()).toBeUndefined();

    recording.trackPage(PAGE);
    clock.mockReturnValue(STARTED_AT + 2500);
    expect(recording.elapsedMs()).toBe(2500);

    clock.mockReturnValue(STARTED_AT - 500);
    expect(recording.elapsedMs()).toBe(0);

    await recording.finalize();
  });
});
