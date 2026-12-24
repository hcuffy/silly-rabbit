import { resolvePillarAudit, type TestPillar } from "@silly-rabbit/shared";
import type { AppDeps } from "./app.js";
import { assertValidAuthProfileFile, AuthProfileError, resolveAuthProfilePath } from "./authProfileStore.js";
import { resolveRunAudit } from "./runExploration.js";
import { assertAllowedUrl, assertNotProductionUrl, SafetyViolation } from "./safety.js";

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

async function withAuthProfile(deps: AppDeps, authProfile: string): Promise<AppDeps> {
  if (!deps.storageStateDirectory) {
    throw new QuickLaunchRejectedError("auth profiles are not configured on this server (set STORAGE_STATE_DIR)");
  }
  try {
    const path = await resolveAuthProfilePath(deps.storageStateDirectory, authProfile);
    await assertValidAuthProfileFile(path);
    return { ...deps, loginCreds: undefined, profileId: undefined, storageState: path };
  } catch (error) {
    if (error instanceof AuthProfileError) {
      throw new QuickLaunchRejectedError(error.message);
    }
    throw error;
  }
}

function assertTargetAllowed(targetBaseUrl: string, deps: AppDeps): void {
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

export async function applyQuickLaunchOptions(deps: AppDeps, options: QuickLaunchOptions): Promise<AppDeps> {
  assertTargetAllowed(options.targetBaseUrl, deps);
  const withPillars: AppDeps = options.pillars ? { ...deps, audit: resolvePillarAudit(options.pillars, resolveRunAudit(deps)) } : deps;
  return options.authProfile ? withAuthProfile(withPillars, options.authProfile) : withPillars;
}
