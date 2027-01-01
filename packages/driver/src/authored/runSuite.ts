import { launchChromium } from "../launchChromium.js";
import { createResultRedactor } from "./redact.js";
import { runTest, type RunTestOptions } from "./runTest.js";
import type { ExecutedTest, TestSuite } from "./types.js";

export type RunSuiteOptions = Omit<RunTestOptions, "browser" | "modules">;

export async function runSuite(suite: TestSuite, options: RunSuiteOptions): Promise<ExecutedTest[]> {
  const redact = createResultRedactor(suite.secrets);
  const browser = await launchChromium();
  try {
    const results: ExecutedTest[] = [];
    for (const loaded of suite.tests) {
      results.push(redact(await runTest(loaded, { ...options, browser, modules: suite.modules })));
    }
    return results;
  } finally {
    await browser.close();
  }
}
