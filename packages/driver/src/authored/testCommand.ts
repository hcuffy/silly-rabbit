import { parseAllowedDomains, parseProductionUrlPatterns, readOptionalPositiveInteger } from "@silly-rabbit/shared";
import { MOCK_BASE_URL } from "../mock/constants.js";
import { installMockTarget } from "../mock/routes.js";
import { loadSuite } from "./loadSuite.js";
import { runSuite } from "./runSuite.js";
import type { ExecutedTest } from "./types.js";

const DEFAULT_TEST_PATH = "tests";
const DEFAULT_STEP_TIMEOUT_MS = 5000;
const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000;
const DEMO_SEED = { recordId: "1", timestamp: "today", count: 1 };
const TEMPLATE_KEYS: ReadonlySet<string> = new Set(["template", "nameTemplate", "urlTemplate"]);
const CONFLICTING_FLAGS = ["charter", "mode", "config", "validate", "profile", "cycle", "run"] as const;

export function withDefaultTestPath(argv: string[]): string[] {
  return argv.flatMap((argument, index) => {
    const next = argv[index + 1];
    return argument === "--test" && (next === undefined || next.startsWith("-")) ? [argument, DEFAULT_TEST_PATH] : [argument];
  });
}

export function assertNoConflictingFlags(flags: Partial<Record<(typeof CONFLICTING_FLAGS)[number], string>>, command = "--test"): void {
  const conflicting = CONFLICTING_FLAGS.filter((name) => flags[name] !== undefined);
  if (conflicting.length > 0) {
    throw new Error(`${command} cannot be combined with ${conflicting.map((name) => `--${name}`).join(", ")}`);
  }
}

export async function runAuthoredTests(path: string, workingDirectory: string, environment: NodeJS.ProcessEnv): Promise<ExecutedTest[]> {
  const targetBaseUrl = environment.TARGET_BASE_URL?.trim();
  const timeoutMs = readOptionalPositiveInteger(environment, "TIMEOUT_MS");
  const suite = await loadSuite({ path, workingDirectory, environment });
  const allowedHosts = parseAllowedDomains(environment.ALLOWED_DOMAINS);
  return runSuite(suite, {
    baseUrl: targetBaseUrl || MOCK_BASE_URL,
    allowedHosts: targetBaseUrl ? allowedHosts : [...allowedHosts, new URL(MOCK_BASE_URL).host],
    productionUrlPatterns: parseProductionUrlPatterns(environment.PROD_URL_PATTERNS),
    timeoutMs: timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS,
    navigationTimeoutMs: timeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS,
    prepareContext: targetBaseUrl ? undefined : (context) => installMockTarget(context, "baseline", DEMO_SEED),
  });
}

export async function runTestCommand(path: string, workingDirectory: string, environment: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const results = await runAuthoredTests(path, workingDirectory, environment);
  const failed = results.filter((result) => result.status !== "passed").length;
  const report = { passed: results.length - failed, failed, tests: results };
  console.log(JSON.stringify(report, (key, value: unknown) => (TEMPLATE_KEYS.has(key) ? undefined : value), 2));
  return failed === 0;
}
