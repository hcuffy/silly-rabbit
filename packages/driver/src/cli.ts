import Anthropic from "@anthropic-ai/sdk";
import { assertRunModelsPriced } from "@silly-rabbit/engine";
import { readOptionalPositiveInteger, resolveAuditConfig, readNonNegativeInteger, readNonNegativeNumber } from "@silly-rabbit/shared";
import { parseArgs } from "node:util";
import { assertNoConflictingFlags, runTestCommand, withDefaultTestPath } from "./authored/testCommand.js";
import { executeCliRun } from "./cliExecute.js";
import { connectCliMongo } from "./cliMongo.js";
import { resolveCliRunRequests } from "./cliRunRequests.js";
import { parseFailOn, parseFailOnSeverity, shouldFailRun } from "./failOn.js";
import type { MockVariant } from "./mock/pages.js";
import { runExportCommand } from "./playwrightExport/exportCommand.js";
import { validateRunFile } from "./runFileValidation.js";
import { closeMongo } from "./runStore.js";

const DEFAULT_MONGO_URI = "mongodb://localhost:27017/silly-rabbit";

const HELP_TEXT = `explore — run a charter-scripted or smoke Silly Rabbit check.

Usage:
  explore --charter <text> --run <run-id> [options]
  explore --mode smoke --run <run-id> [options]
  explore --config <name-or-path> [--run <run-id>] [options]
  explore --validate <name-or-path>
  explore --test [path]
  explore --export-playwright <path> [--out <dir-or-file>]

Required (without --config):
  --run <id>         An identifier for this run (yours to pick, e.g. "local-1")
  --charter <text>   Plain-language instruction, e.g. "test the locations flow" (charter mode only)

Options:
  --mode <name>      charter | smoke (default: charter). smoke visits the target root plus any routes.include
                     paths and reports only deterministic signals (console errors, HTTP errors, blank screens);
                     it makes no LLM calls and neither learns nor compares baselines
  --config <ref>     Run from a *.rabbit.yaml run file: a bare name resolves to ./<name>.rabbit.yaml in the
                     directory you run the command from, anything with a / or ending in .yaml is read as a path. Cannot be
                     combined with --charter, --mode or --profile. Budgets in the file can only lower
                     MAX_LLM_CALLS / MAX_USD_PER_RUN, never raise them
  --validate <ref>   Check a run file and print its normalized settings (URL credentials redacted) or its
                     errors, without starting a run. Needs no browser, database or AI provider.
                     Exits 0 when the file is valid and 1 otherwise
  --test [path]      Run authored YAML tests (a file or a directory, default: tests) and exit 1 if any fails.
                     Targets TARGET_BASE_URL (needs ALLOWED_DOMAINS), or the bundled mock target when unset.
                     Needs no database or AI provider. TIMEOUT_MS sets the per-step timeout (default 5000)
                     Steps accept nth (0-based), within ({ role, name, text } or { selector, text }) and frame
                     (iframe CSS selector). Destructive-named controls need allowDestructive: true on the step or
                     test. A test may set retries and authProfile (a login saved by capture-login)
  --retries <n>      --test only: rerun a failed test up to n times (0-10); passing on retry reports "flaky".
                     A test's own retries value wins
  --junit <path>     --test only: write a JUnit XML report
  --trace <mode>     --test only: on-failure (default) | always | off. Keeps a Playwright trace.zip
  --artifacts <dir>  --test only: where failure screenshots, traces and videos go
                     (default: ./.silly-rabbit/test-artifacts). Traces and videos can contain typed secrets and
                     session cookies. Videos follow --record-video (always) and --no-video (off)
  --export-playwright <path>
                     Write standalone Playwright .spec.ts files that import only @playwright/test. <path> is
                     a YAML test file or directory, a session recording .json file, a recorded session id, or an agent/explorer run id
                     (read from MONGO_URI). YAML tests are run first against TARGET_BASE_URL to resolve their
                     locators, so they perform real actions and must pass. --out takes a directory, or a
                     .ts file when exporting a single spec (default: ./repro-specs)
  --variant <name>   baseline | volatile-only | changed-regression (default: baseline)
  --state <path>     Local baseline/finding store (default: .silly-rabbit/driver-state.json)
  --out <dir>        Directory for generated repro specs (default: ./repro-specs)
  --profile <name-or-id>  Use a saved target profile's baseUrl/login/allowedDomains instead
                          of env vars (fully replaces them, not a per-field merge)
  --cycle <name-or-id>    Attach this run to a cycle (sprint/release) for cycle-scoped
                          numbering — omitted means uncycled, exactly as before this flag existed
  --fail-on <level>  any | new | never (default: any). Exits 1 when a run reports active findings:
                     any counts new and recurring ones, new counts first sightings, reappearances
                     and recurring regressions or needs-human findings nobody has triaged, never
                     ignores findings. Dismissed and resolved findings never fail a run, and
                     neither does a change judged intended, even when it recurs
  --fail-on-severity <level>
                     low | medium | high | critical. Only findings at or above this severity fail the run.
                     Without it every severity fails except LOW security findings and undecided colour contrast
  --no-video         Do not record a Playwright video of the run (recording is on by default;
                     videos are written to <out>/videos/<run-id>.webm). --record-video forces it on,
                     overriding recordVideo: false in a --config run file.
  --help, -h         Show this help and exit

Zero-config demo (no .env edits needed beyond \`cp .env.example .env\` + \`pnpm db:up\`):
  Runs against a bundled mock target automatically whenever TARGET_BASE_URL is unset.

  # 1. Learn a baseline against the demo target — no target/API config needed
  pnpm --filter driver explore --charter "test the locations flow" --run demo-1

  # 2. Same charter, a deliberately changed variant — detects a real regression
  pnpm --filter driver explore --charter "test the locations flow" --run demo-2 --variant changed-regression

Errors print one line; set DEBUG=1 for the stack trace.

Point at a real target: set TARGET_BASE_URL and ALLOWED_DOMAINS (plus, only if it needs a login, the six
TARGET_LOGIN_URL/EMAIL/PASSWORD/*_SELECTOR vars) in .env — see README's "Configure your real target" section.`;

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { values } = parseArgs({
    args: withDefaultTestPath(argv),
    options: {
      charter: { type: "string" },
      mode: { type: "string" },
      config: { type: "string" },
      validate: { type: "string" },
      test: { type: "string" },
      "export-playwright": { type: "string" },
      run: { type: "string" },
      variant: { type: "string", default: "baseline" },
      state: { type: "string", default: ".silly-rabbit/driver-state.json" },
      out: { type: "string", default: "./repro-specs" },
      profile: { type: "string" },
      cycle: { type: "string" },
      "fail-on": { type: "string", default: "any" },
      "fail-on-severity": { type: "string" },
      retries: { type: "string" },
      junit: { type: "string" },
      trace: { type: "string" },
      artifacts: { type: "string" },
      "record-video": { type: "boolean" },
      "no-video": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help) {
    console.log(HELP_TEXT);
    return;
  }

  const callerDirectory = process.env.INIT_CWD ?? process.cwd();

  if (values["export-playwright"] !== undefined) {
    assertNoConflictingFlags(values, "--export-playwright");
    if (values.test !== undefined) {
      throw new Error("--export-playwright cannot be combined with --test");
    }
    const paths = await runExportCommand({ source: values["export-playwright"], out: values.out, workingDirectory: callerDirectory });
    console.log(paths.join("\n"));
    return;
  }

  if (values.test !== undefined) {
    if (values["fail-on-severity"] !== undefined) {
      throw new Error("--fail-on-severity cannot be combined with --test");
    }
    assertNoConflictingFlags(values);
    process.exitCode = (await runTestCommand(values.test, callerDirectory, { flags: values })) ? 0 : 1;
    return;
  }

  const testOnly = (["retries", "junit", "trace", "artifacts"] as const).filter((name) => values[name] !== undefined);
  if (testOnly.length > 0) {
    throw new Error(`${testOnly.map((name) => `--${name}`).join(", ")} can only be used with --test`);
  }

  if (values.validate !== undefined) {
    process.exitCode = (await validateRunFile(values.validate, callerDirectory, values)) ? 0 : 1;
    return;
  }

  const maxLlmCalls = readNonNegativeInteger(process.env, "MAX_LLM_CALLS", 50);
  const maxUsdPerRun = readNonNegativeNumber(process.env, "MAX_USD_PER_RUN", 1.0);
  readOptionalPositiveInteger(process.env, "TIMEOUT_MS");
  readOptionalPositiveInteger(process.env, "LOGIN_READY_TIMEOUT_MS");
  resolveAuditConfig(process.env);
  const gate = { failOn: parseFailOn(values["fail-on"]), minimumSeverity: parseFailOnSeverity(values["fail-on-severity"]) };

  const requests = await resolveCliRunRequests(values, callerDirectory);
  assertRunModelsPriced();

  let judgeClient: Anthropic | undefined;
  const judgeClientFactory = (): Anthropic => (judgeClient ??= new Anthropic());
  const mongoConnection = await connectCliMongo(process.env.MONGO_URI ?? DEFAULT_MONGO_URI);
  try {
    for (const request of requests) {
      const findings = await executeCliRun(request, {
        mongoConnection,
        judgeClientFactory,
        statePath: values.state,
        outputDirectory: values.out,
        variant: values.variant as MockVariant,
        cycle: values.cycle,
        maxLlmCalls,
        maxUsdPerRun,
      });
      if (shouldFailRun(findings, gate)) {
        process.exitCode = 1;
      }
    }
  } finally {
    await closeMongo(mongoConnection);
  }
}

export function formatCliError(error: unknown, isDebug: boolean): string {
  if (!(error instanceof Error)) {
    return `Error: ${String(error)}`;
  }
  if (isDebug) {
    return error.stack ?? error.message;
  }
  const isUsageError = "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS");
  return `Error: ${error.message}${isUsageError ? "\nRun with --help for usage." : ""}`;
}

export async function runCli(argv?: string[]): Promise<void> {
  try {
    await main(argv);
  } catch (error) {
    console.error(formatCliError(error, process.env.DEBUG === "1"));
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await runCli();
}
