import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import type { ExecutedTest } from "../authored/types.js";
import { main } from "../cli.js";
import { startAuthoredTargetServer, type AuthoredTargetServer } from "./authoredTargetServer.js";

export interface CliOutcome {
  exitCode: number;
  passed: number;
  failed: number;
  tests: ExecutedTest[];
  output: string;
}

const REPOSITORY_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

export const FILL_IN = ["  - type: { target: Full name, value: Ada }", "  - select: { target: Country, option: France }"];

export function testFile(steps: string[], url = "/"): string {
  return ["fileType: silly-rabbit/test/v1", "name: checkout", `url: ${url}`, "steps:", ...steps, ""].join("\n");
}

export function moduleFile(name: string, steps: string[]): string {
  return ["fileType: silly-rabbit/module/v1", `name: ${name}`, "steps:", ...steps, ""].join("\n");
}

export async function writeSuite(files: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-authored-"));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(directory, name)), { recursive: true });
    await writeFile(join(directory, name), content);
  }
  return directory;
}

export async function runCli(...argv: string[]): Promise<CliOutcome> {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  await main(argv);
  const output = String(log.mock.calls.at(-1)?.[0]);
  log.mockRestore();
  const report = JSON.parse(output) as Omit<CliOutcome, "exitCode" | "output">;
  return { ...report, output, exitCode: Number(process.exitCode ?? 0) };
}

export async function runSteps(steps: string[], url?: string): Promise<CliOutcome> {
  return runCli("--test", await writeSuite({ "checkout.yaml": testFile(steps, url) }));
}

export function failure(outcome: CliOutcome): string {
  return outcome.tests[0]?.steps.find((step) => step.status === "failed")?.error ?? outcome.tests[0]?.error ?? "";
}

export function useAuthoredTarget(): () => AuthoredTargetServer {
  let server: AuthoredTargetServer;

  beforeAll(async () => {
    server = await startAuthoredTargetServer();
  });

  afterAll(async () => {
    await server.close();
  });

  beforeEach(() => {
    process.exitCode = undefined;
    vi.stubEnv("TARGET_BASE_URL", server.baseUrl);
    vi.stubEnv("ALLOWED_DOMAINS", server.host);
    vi.stubEnv("PROD_URL_PATTERNS", "");
    vi.stubEnv("TIMEOUT_MS", "4000");
    vi.stubEnv("INIT_CWD", REPOSITORY_ROOT);
  });

  afterEach(() => {
    process.exitCode = undefined;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  return () => server;
}
