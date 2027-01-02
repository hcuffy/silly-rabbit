import Anthropic from "@anthropic-ai/sdk";
import { assertRunModelsPriced } from "@silly-rabbit/engine";
import { readOptionalPositiveInteger, resolveAuditConfig, readNonNegativeInteger, readNonNegativeNumber } from "@silly-rabbit/shared";
import { parseArgs } from "node:util";
import { assertNoConflictingFlags, runTestCommand, withDefaultTestPath } from "./authored/testCommand.js";
import { executeCliRun } from "./cliExecute.js";
import { resolveCliRunRequests } from "./cliRunRequests.js";
import { parseFailOn, shouldFailRun } from "./failOn.js";
import type { MockVariant } from "./mock/pages.js";
import { runExportCommand } from "./playwrightExport/exportCommand.js";
import { validateRunFile } from "./runFileValidation.js";
import { closeMongo } from "./runStore.js";
import { connectSharedStore } from "./sharedStoreConnection.js";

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
  --export-playwright <path>
                     Write standalone Playwright .spec.ts files that import only @playwright/test. <path> is
                     a YAML test file or directory, a session recording .json file, or a recorded session id
                     (read from MONGO_URI or MONGODB_URI). YAML tests are run first against TARGET_BASE_URL to resolve their
                     locators, so they perform real actions and must pass. --out takes a directory, or a
                     .ts file when exporting a single spec (default: ./repro-specs)
  --variant <name>   baseline | volatile-only | changed-regression (default: baseline)
  --state <path>     Local baseline/finding store, used when no shared store is available
                     (default: .silly-rabbit/driver-state.json). Runs are saved to MongoDB (MONGO_URI or
                     MONGODB_URI, else localhost when it is running) so they show in the dashboard
  --out <dir>        Directory for generated repro specs (default: ./repro-specs)
  --profile <name-or-id>  Use a saved target profile's baseUrl/login/allowedDomains instead
                          of env vars (fully replaces them, not a per-field merge)
  --cycle <name-or-id>    Attach this run to a cycle (sprint/release) for cycle-scoped
                          numbering — omitted means uncycled, exactly as before this flag existed
  --fail-on <level>  any | new | never (default: any). Exits 1 when a run reports active findings:
                     any counts new and recurring ones, new counts only first sightings and
                     reappearances, never ignores findings. Dismissed and resolved findings never
                     fail a run. A change judged intended does not fail the run that judges it, but
                     counts as a known finding under any if it recurs (use --fail-on new to
                     tolerate it)
  --no-video         Do not record a Playwright video of the run (recording is on by default;
                     videos are written to <out>/videos/<run-id>.webm). --record-video forces it on,
                     overriding recordVideo: false in a --config run file.
  --trace            Save a Playwright trace to <out>/traces/<run-id>.zip (or set RECORD_TRACE=true). Traces
                     hold page content and session cookies, so treat the file as a secret
  --help, -h         Show this help and exit

Zero-config demo (no .env edits needed beyond \`cp .env.example .env\` + \`pnpm db:up\`):
  Runs against a bundled mock target automatically whenever TARGET_BASE_URL is unset.

  # 1. Learn a baseline against the demo target — no target/API config needed
  pnpm --filter driver explore --charter "test the locations flow" --run demo-1

  # 2. Same charter, a deliberately changed variant — detects a real regression
  pnpm --filter driver explore --charter "test the locations flow" --run demo-2 --variant changed-regression

Point at a real target: set TARGET_BASE_URL (and, for auto-login, the six TARGET_LOGIN_URL/
EMAIL/PASSWORD/*_SELECTOR vars) in .env — see README's "Configure your real target" section.`;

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
      "record-video": { type: "boolean" },
      "no-video": { type: "boolean" },
      trace: { type: "boolean" },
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
    assertNoConflictingFlags(values);
    process.exitCode = (await runTestCommand(values.test, callerDirectory)) ? 0 : 1;
    return;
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
  const failOn = parseFailOn(values["fail-on"]);

  const requests = await resolveCliRunRequests(values, callerDirectory);
  assertRunModelsPriced();

  let judgeClient: Anthropic | undefined;
  const judgeClientFactory = (): Anthropic => (judgeClient ??= new Anthropic());
  const mongoConnection = await connectSharedStore(process.env);
  try {
    for (const request of requests) {
      const findings = await executeCliRun(request, {
        mongoConnection,
        recordTrace: values.trace ?? process.env.RECORD_TRACE === "true",
        judgeClientFactory,
        statePath: values.state,
        outputDirectory: values.out,
        variant: values.variant as MockVariant,
        cycle: values.cycle,
        maxLlmCalls,
        maxUsdPerRun,
      });
      if (shouldFailRun(findings, failOn)) {
        process.exitCode = 1;
      }
    }
  } finally {
    if (mongoConnection) {
      await closeMongo(mongoConnection);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
