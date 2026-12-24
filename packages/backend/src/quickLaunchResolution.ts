import { filterStorageStateToDomains } from "@silly-rabbit/driver";
import { resolvePillarAudit, type TestPillar } from "@silly-rabbit/shared";
import type { OrchestratorDeps } from "./orchestrator.js";
import { AuthProfileError, readAuthProfileStorageState, resolveAuthProfilePath } from "./authProfileStore.js";
import { resolveRunAudit } from "./runExploration.js";
import { assertAllowedUrl, assertNotProductionUrl, SafetyViolation } from "./safety.js";

export type QuickLaunchDeps = Pick<
  OrchestratorDeps,
  | "allowedDomains"
  | "productionUrlPatterns"
  | "storageStateDirectory"
  | "audit"
  | "loginCreds"
  | "profileId"
  | "storageState"
  | "authProfileStorageState"
>;

export class QuickLaunchRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuickLaunchRejectedError";
  }
}

export interface QuickLaunchOptions {
  targetBaseUrl: string;
  pillars?: readonly TestPillar[];
  authProfile?: string;
}

async function withAuthProfile<Deps extends QuickLaunchDeps>(deps: Deps, authProfile: string): Promise<Deps> {
  if (!deps.storageStateDirectory) {
    throw new QuickLaunchRejectedError("auth profiles are not configured on this server (set STORAGE_STATE_DIR)");
  }
  try {
    const path = await resolveAuthProfilePath(deps.storageStateDirectory, authProfile);
    const storageState = filterStorageStateToDomains(await readAuthProfileStorageState(path), deps.allowedDomains);
    return { ...deps, loginCreds: undefined, profileId: undefined, storageState: undefined, authProfileStorageState: storageState };
  } catch (error) {
    if (error instanceof AuthProfileError) {
      throw new QuickLaunchRejectedError(error.message);
    }
    throw error;
  }
}

function assertTargetAllowed(targetBaseUrl: string, deps: QuickLaunchDeps): void {
  try {
    assertAllowedUrl(targetBaseUrl, deps.allowedDomains);
    assertNotProductionUrl(targetBaseUrl, deps.productionUrlPatterns);
  } catch (error) {
    if (error instanceof SafetyViolation) {
      throw new QuickLaunchRejectedError(error.message);
    }
    throw error;
  }
}

export async function applyQuickLaunchOptions<Deps extends QuickLaunchDeps>(deps: Deps, options: QuickLaunchOptions): Promise<Deps> {
  assertTargetAllowed(options.targetBaseUrl, deps);
  const withPillars: Deps = options.pillars ? { ...deps, audit: resolvePillarAudit(options.pillars, resolveRunAudit(deps)) } : deps;
  return options.authProfile ? withAuthProfile(withPillars, options.authProfile) : withPillars;
}
