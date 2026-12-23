import { DEFAULT_RUN_MODE, describeSmokeCharter, RunModeSchema, type RouteScope, type RunBudget, type RunMode } from "@silly-rabbit/shared";
import { loadRunFileByReference } from "./runFiles.js";

export interface CliRunFlags {
  charter?: string;
  mode?: string;
  run?: string;
  config?: string;
  profile?: string;
}

export interface CliRunRequest {
  mode: RunMode;
  charter: string;
  runId: string;
  target?: string;
  profile?: string;
  routes: RouteScope;
  budget: RunBudget;
}

const NO_ROUTE_SCOPE: RouteScope = { include: [], exclude: [] };

function parseMode(rawMode: string | undefined): RunMode {
  const parsed = RunModeSchema.safeParse(rawMode ?? DEFAULT_RUN_MODE);
  if (!parsed.success) {
    throw new Error(`invalid --mode "${rawMode}": expected smoke or charter`);
  }
  return parsed.data;
}

async function resolveFromConfigFile(flags: CliRunFlags, directory: string, reference: string): Promise<CliRunRequest[]> {
  if (flags.charter || flags.mode || flags.profile) {
    throw new Error("--config cannot be combined with --charter, --mode or --profile; set them in the run file instead");
  }
  const loaded = await loadRunFileByReference(reference, directory);
  const runIdBase = flags.run ?? loaded.name.replaceAll(/\s+/g, "-");
  return loaded.requests.map((request, index) => ({
    ...request,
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
  return [{ mode, charter, runId: flags.run, profile: flags.profile, routes: NO_ROUTE_SCOPE, budget: {} }];
}
