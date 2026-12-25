import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readStepScreenshotLimits } from "../stepScreenshotLimits.js";
import { saveStepScreenshot, stepScreenshotDirectory, STEP_SCREENSHOT_MAX_BYTES } from "../stepScreenshotStore.js";

function temporaryDirectory(): Promise<string> {
  return mkdtemp(join(tmpdir(), "silly-rabbit-step-store-"));
}

describe("step screenshot storage caps", () => {
  it("accepts an image at the per-step byte cap and rejects one byte more", async () => {
    const directory = await temporaryDirectory();
    const runId = randomUUID();
    const write = { runId, maxTotalBytes: 10_000_000 };

    expect(await saveStepScreenshot(directory, { ...write, stepIndex: 0, image: Buffer.alloc(STEP_SCREENSHOT_MAX_BYTES) })).toBe(true);
    expect(await saveStepScreenshot(directory, { ...write, stepIndex: 1, image: Buffer.alloc(STEP_SCREENSHOT_MAX_BYTES + 1) })).toBe(false);
    expect(await readdir(stepScreenshotDirectory(directory))).toEqual([`${runId}-0.jpg`]);
  });

  it("evicts the oldest screenshot once the total cap is exceeded", async () => {
    const directory = await temporaryDirectory();
    const runId = randomUUID();
    const write = { runId, image: Buffer.alloc(100), maxTotalBytes: 150 };
    await saveStepScreenshot(directory, { ...write, stepIndex: 0 });
    const anHourAgo = new Date(Date.now() - 3_600_000);
    await utimes(join(stepScreenshotDirectory(directory), `${runId}-0.jpg`), anHourAgo, anHourAgo);

    expect(await saveStepScreenshot(directory, { ...write, stepIndex: 1 })).toBe(true);
    expect(await readdir(stepScreenshotDirectory(directory))).toEqual([`${runId}-1.jpg`]);
  });

  it("never writes outside the step directory and never throws", async () => {
    const directory = await temporaryDirectory();
    const write = { image: Buffer.alloc(10), maxTotalBytes: 1000 };

    expect(await saveStepScreenshot(directory, { ...write, runId: "../escape", stepIndex: 0 })).toBe(false);
    expect(await saveStepScreenshot(directory, { ...write, runId: randomUUID(), stepIndex: -1 })).toBe(false);
    expect(await readdir(directory)).toEqual(["steps"]);
  });

  it("reads the per-run count and total caps from the environment", () => {
    expect(readStepScreenshotLimits({})).toEqual({ stepScreenshotMaxPerRun: 100, stepScreenshotStorageCapBytes: 200 * 1024 * 1024 });
    expect(readStepScreenshotLimits({ STEP_SCREENSHOT_MAX_PER_RUN: "0", STEP_SCREENSHOT_STORAGE_CAP_MB: "1" })).toEqual({
      stepScreenshotMaxPerRun: 0,
      stepScreenshotStorageCapBytes: 1024 * 1024,
    });
  });
});
