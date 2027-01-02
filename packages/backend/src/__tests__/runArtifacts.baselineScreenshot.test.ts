import { deriveFingerprint } from "@silly-rabbit/engine";
import type { Baseline } from "@silly-rabbit/shared";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { attachBaselineScreenshots, type ScreenInfo } from "../runArtifacts.js";

function screen(text: string, image: string): ScreenInfo {
  return {
    screenId: "screen",
    normalizedUrl: "https://shop.invalid/order",
    headingAnchor: "",
    observation: { url: "https://shop.invalid/order", ariaSnapshot: `- paragraph: ${text}`, screenshotBuffer: Buffer.from(image) },
  };
}

describe("attachBaselineScreenshots", () => {
  it("takes the image of the view whose text matches the baseline", async () => {
    const screenshotDirectory = await mkdtemp(join(tmpdir(), "baseline-screenshot-"));
    const { fingerprint, ariaSnapshotMasked, textSnapshot } = deriveFingerprint("- paragraph: Order confirmed");
    const baseline: Baseline = { screenId: "screen", fingerprint, ariaSnapshotMasked, textSnapshot, capturedAt: new Date(), runId: "run-1" };

    const [attached] = await attachBaselineScreenshots([baseline], [screen("Payment failed", "regressed"), screen("Order confirmed", "healthy")], {
      screenshotDirectory,
      screenshotStorageCapBytes: 1_000_000,
    });

    expect(await readFile(attached!.baselineScreenshotPath!, "utf8")).toBe("healthy");
    await rm(screenshotDirectory, { recursive: true });
  });
});
