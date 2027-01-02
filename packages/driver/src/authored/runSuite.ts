import dayjs from "dayjs";
import { basename, extname, join } from "node:path";
import { launchChromium } from "../launchChromium.js";
import { createResultRedactor } from "./redact.js";
import { runTest, type RunTestOptions } from "./runTest.js";
import type { ExecutedTest, FailedAttempt, LoadedTest, TestSuite } from "./types.js";

export type RunSuiteOptions = Omit<RunTestOptions, "browser" | "modules"> & { retries?: number };

interface RetryRequest {
  loaded: LoadedTest;
  options: RunTestOptions;
  retries: number;
  artifactsDirectory?: string;
}

function describeFailure(result: ExecutedTest): string {
  const step = result.steps.find((entry) => entry.status === "failed");
  return step ? `step ${step.index + 1} (${step.kind}): ${step.error}` : (result.error ?? "unknown failure");
}

async function runWithRetries(request: RetryRequest): Promise<ExecutedTest> {
  const { loaded, options, retries, artifactsDirectory } = request;
  const startedAt = performance.now();
  const failedAttempts: FailedAttempt[] = [];
  const saved: string[] = [];
  const warnings: string[] = [];
  for (let attempt = 1; ; attempt++) {
    const artifacts = options.artifacts &&
      artifactsDirectory !== undefined && { ...options.artifacts, directory: join(artifactsDirectory, `attempt-${attempt}`) };
    const result = await runTest(loaded, { ...options, artifacts: artifacts || undefined });
    saved.push(...(result.artifacts ?? []));
    warnings.push(...(result.warnings ?? []));
    if (result.status === "passed" || result.isSafetyViolation || attempt > retries) {
      const status = result.status === "passed" && failedAttempts.length > 0 ? "flaky" : result.status;
      const durationMs = Math.round(performance.now() - startedAt);
      return { ...result, status, attempts: attempt, failedAttempts, artifacts: saved, warnings, durationMs };
    }
    failedAttempts.push({ attempt, error: describeFailure(result) });
  }
}

export async function runSuite(suite: TestSuite, options: RunSuiteOptions): Promise<ExecutedTest[]> {
  const redact = createResultRedactor(suite.secrets);
  const { retries = 0, ...testOptions } = options;
  const runDirectory = testOptions.artifacts && join(testOptions.artifacts.directory, dayjs().format("YYYYMMDD-HHmmss-SSS"));
  const browser = await launchChromium();
  try {
    const results: ExecutedTest[] = [];
    for (const [index, loaded] of suite.tests.entries()) {
      const slug = basename(loaded.file, extname(loaded.file)).replaceAll(/[^\w.-]+/g, "-");
      const result = await runWithRetries({
        loaded,
        options: { ...testOptions, browser, modules: suite.modules },
        retries: loaded.test.retries ?? retries,
        artifactsDirectory: runDirectory && join(runDirectory, `${index + 1}-${slug}`),
      });
      results.push(redact(result));
    }
    return results;
  } finally {
    await browser.close();
  }
}
