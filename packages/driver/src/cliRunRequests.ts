import { DEFAULT_RUN_MODE, describeSmokeCharter, RunModeSchema, type RouteScope, type RunBudget, type RunMode } from "@silly-rabbit/shared";
import { loadRunFileByReference } from "./runFiles.js";

export interface CliRunFlags {
  charter?: string;
  mode?: string;
  run?: string;
  config?: string;
  profile?: string;
  "record-video"?: boolean;
  "no-video"?: boolean;
}

export interface CliRunRequest {
  mode: RunMode;
  charter: string;
  runId: string;
  target?: string;
  profile?: string;
  routes: RouteScope;
  budget: RunBudget;
  recordVideo: boolean;
}

const DEFAULT_RECORD_VIDEO = true;
const NO_ROUTE_SCOPE: RouteScope = { include: [], exclude: [] };

function parseMode(rawMode: string | undefined): RunMode {
  const parsed = RunModeSchema.safeParse(rawMode ?? DEFAULT_RUN_MODE);
  if (!parsed.success) {
    throw new Error(`invalid --mode "${rawMode}": expected smoke or charter`);
  }
  assertCliSupportedMode(parsed.data);
  return parsed.data;
}

function assertCliSupportedMode(mode: RunMode): void {
  if (mode === "agent") {
    throw new Error("agent mode is available through the dashboard and the MCP server, not the CLI");
  }
}

function resolveVideoFlag(flags: CliRunFlags): boolean | undefined {
  if (flags["record-video"] && flags["no-video"]) {
    throw new Error("--record-video and --no-video cannot be combined");
  }
  if (flags["no-video"]) {
    return false;
  }
  return flags["record-video"] ? true : undefined;
}

async function resolveFromConfigFile(flags: CliRunFlags, directory: string, reference: string): Promise<CliRunRequest[]> {
  if (flags.charter || flags.mode || flags.profile) {
    throw new Error("--config cannot be combined with --charter, --mode or --profile; set them in the run file instead");
  }
  const loaded = await loadRunFileByReference(reference, directory);
  const runIdBase = flags.run ?? loaded.name.replaceAll(/\s+/g, "-");
  const videoOverride = resolveVideoFlag(flags);
  loaded.requests.forEach((request) => assertCliSupportedMode(request.mode));
  return loaded.requests.map((request, index) => ({
    ...request,
    recordVideo: videoOverride ?? request.recordVideo ?? DEFAULT_RECORD_VIDEO,
    runId: loaded.requests.length === 1 ? runIdBase : `${runIdBase}-${index + 1}`,
  }));
}

export async function resolveCliRunRequests(flags: CliRunFlags, directory: string): Promise<CliRunRequest[]> {
  if (flags.config) {
    return resolveFromConfigFile(flags, directory, flags.config);
  }

  const mode = parseMode(flags.mode);
  if (!flags.run || (mode === "charter" && !flags.charter)) {
    throw new Error(
      'usage: explore --charter "test the locations flow" --run <run-id> [--mode smoke|charter] ' +
        "[--variant baseline|volatile-only|changed-regression] [--state path] [--out dir] | explore --config <name-or-path> " +
        "(--help for full usage and examples)",
    );
  }
  const charter = flags.charter ?? describeSmokeCharter(flags.run);
  return [
    {
      mode,
      charter,
      runId: flags.run,
      profile: flags.profile,
      routes: NO_ROUTE_SCOPE,
      budget: {},
      recordVideo: resolveVideoFlag(flags) ?? DEFAULT_RECORD_VIDEO,
    },
  ];
}
