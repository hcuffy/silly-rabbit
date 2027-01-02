import { launchChromium } from "@silly-rabbit/driver";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startRunEvidence } from "../runEvidence.js";

const RUN_ID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

describe("run evidence trace", () => {
  it("stores a replay trace readable by its owner only", async () => {
    const directory = join(await mkdtemp(join(tmpdir(), "silly-rabbit-evidence-")), "videos");
    const browser = await launchChromium();
    try {
      const evidence = await startRunEvidence(RUN_ID, { videoDirectory: directory });
      const context = await browser.newContext(evidence.contextOptions);
      evidence.trackPage(await context.newPage());
      await evidence.startTrace(context);

      const files = await evidence.finish(context);

      expect(files.hasTrace).toBe(true);
      expect((await stat(join(directory, `${RUN_ID}.trace.zip`))).mode & 0o777).toBe(0o600);
      expect((await stat(directory)).mode & 0o777).toBe(0o700);
    } finally {
      await browser.close();
    }
  }, 60_000);
});
