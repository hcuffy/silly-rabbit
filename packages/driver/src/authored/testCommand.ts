import { MAX_TEST_RETRIES } from "@silly-rabbit/format";
import { parseAllowedDomains, parseProductionUrlPatterns, readOptionalPositiveInteger } from "@silly-rabbit/shared";
import { MOCK_BASE_URL } from "../mock/constants.js";
import { installMockTarget } from "../mock/routes.js";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createAiVerifier } from "./aiVerifier.js";
import { ARTIFACT_MODES, type ArtifactOptions } from "./artifacts.js";
import { resolveStorageStateDirectory } from "../storageStateStore.js";
import { loadSuite } from "./loadSuite.js";
import { buildJUnitReport, describeResult } from "./report.js";
import { runSuite } from "./runSuite.js";
import type { ExecutedTest } from "./types.js";

const DEFAULT_TEST_PATH = "tests";
const DEFAULT_STEP_TIMEOUT_MS = 5000;
const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000;
const DEFAULT_ARTIFACTS_DIRECTORY = ".silly-rabbit/test-artifacts";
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

export interface TestFlags {
  retries?: string;
  junit?: string;
  artifacts?: string;
  trace?: string;
  "record-video"?: boolean;
  "no-video"?: boolean;
}

interface AuthoredRunOptions {
  retries?: number;
  artifacts?: ArtifactOptions;
}

export interface TestCommandOptions {
  environment?: NodeJS.ProcessEnv;
  flags?: TestFlags;
}

function parseRetries(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const retries = Number(value);
  if (!/^\d+$/.test(value) || retries > MAX_TEST_RETRIES) {
    throw new Error(`--retries must be a whole number from 0 to ${MAX_TEST_RETRIES}, got "${value}"`);
  }
  return retries;
}

function parseArtifactOptions(flags: TestFlags, workingDirectory: string): ArtifactOptions {
  const trace = ARTIFACT_MODES.find((mode) => mode === (flags.trace ?? "on-failure"));
  if (!trace) {
    throw new Error(`--trace must be one of ${ARTIFACT_MODES.join(", ")}, got "${flags.trace}"`);
  }
  const video = flags["no-video"] ? "off" : flags["record-video"] ? "always" : "on-failure";
  return { directory: resolve(workingDirectory, flags.artifacts ?? DEFAULT_ARTIFACTS_DIRECTORY), trace, video };
}

export interface AuthoredTestRequest {
  path: string;
  workingDirectory: string;
  environment: NodeJS.ProcessEnv;
  run?: AuthoredRunOptions;
}

export async function runAuthoredTests(request: AuthoredTestRequest): Promise<ExecutedTest[]> {
  const { path, workingDirectory, environment, run } = request;
  const targetBaseUrl = environment.TARGET_BASE_URL?.trim();
  const timeoutMs = readOptionalPositiveInteger(environment, "TIMEOUT_MS");
  const suite = await loadSuite({ path, workingDirectory, environment });
  const allowedHosts = parseAllowedDomains(environment.ALLOWED_DOMAINS);
  return runSuite(suite, {
    ...run,
    aiVerifier: createAiVerifier(environment),
    baseUrl: targetBaseUrl || MOCK_BASE_URL,
    allowedHosts: targetBaseUrl ? allowedHosts : [...allowedHosts, new URL(MOCK_BASE_URL).host],
    productionUrlPatterns: parseProductionUrlPatterns(environment.PROD_URL_PATTERNS),
    timeoutMs: timeoutMs ?? DEFAULT_STEP_TIMEOUT_MS,
    navigationTimeoutMs: timeoutMs ?? DEFAULT_NAVIGATION_TIMEOUT_MS,
    storageStateDirectory: resolveStorageStateDirectory(environment),
    prepareContext: targetBaseUrl ? undefined : (context) => installMockTarget(context, "baseline", DEMO_SEED),
  });
}

async function writeJUnit(path: string, results: ExecutedTest[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, buildJUnitReport(results));
}

export async function runTestCommand(path: string, workingDirectory: string, options: TestCommandOptions = {}): Promise<boolean> {
  const { environment = process.env, flags = {} } = options;
  const run = { retries: parseRetries(flags.retries), artifacts: parseArtifactOptions(flags, workingDirectory) };
  const results = await runAuthoredTests({ path, workingDirectory, environment, run });
  const count = (status: ExecutedTest["status"]): number => results.filter((result) => result.status === status).length;
  const report = { passed: count("passed"), flaky: count("flaky"), failed: count("failed"), tests: results };
  if (flags.junit !== undefined) {
    await writeJUnit(resolve(workingDirectory, flags.junit), results);
  }
  for (const line of results.flatMap(describeResult)) {
    console.error(line);
  }
  console.log(JSON.stringify(report, (key, value: unknown) => (TEMPLATE_KEYS.has(key) ? undefined : value), 2));
  return report.failed === 0;
}
