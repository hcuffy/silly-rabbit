import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";
import { installMockTarget } from "../mock/routes.js";
import { MOCK_BASE_URL } from "../mock/constants.js";

describe("explore run trace", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser.close();
  });

  it.each(["charter", "smoke"] as const)(
    "saves a Playwright trace beside the video in %s mode",
    async (mode) => {
      const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-trace-"));

      await explore({
        charter: "test the locations flow",
        mode,
        baseUrl: MOCK_BASE_URL,
        browser,
        installRoutes: (context) => installMockTarget(context, "baseline", { recordId: "1", timestamp: "today", count: 1 }),
        recordVideo: { destinationPath: join(directory, "run.webm") },
      });

      expect((await stat(join(directory, "run.trace.zip"))).size).toBeGreaterThan(0);
    },
    60_000,
  );
});
