import { loadProfileLogin, type BrowserStorageState, type LoginCreds } from "@silly-rabbit/driver";
import { existsSync } from "node:fs";

export interface ProfileAuthenticationDeps {
  profileId?: string;
  authProfile?: string;
  loginUrl?: string;
  storageStateDirectory?: string;
  authProfileStorageState?: BrowserStorageState;
}

export interface LoginStateSources extends ProfileAuthenticationDeps {
  loginCreds?: LoginCreds;
  storageState?: string;
  allowedDomains?: string[];
}

export interface ResolvedLoginState {
  storageState: string | BrowserStorageState;
  capturedAt?: Date;
}

export async function resolveLoginState(deps: LoginStateSources): Promise<ResolvedLoginState | undefined> {
  if (deps.loginCreds) {
    return undefined;
  }

  if (deps.authProfileStorageState) {
    return { storageState: deps.authProfileStorageState };
  }

  if (deps.profileId && deps.storageStateDirectory) {
    const { profileId, authProfile, allowedDomains } = deps;
    const stored = await loadProfileLogin(deps.storageStateDirectory, { profileId, authProfile, allowedDomains });
    if (stored) {
      return { storageState: stored.storageState, capturedAt: stored.capturedAt };
    }
  }

  if (deps.storageState && existsSync(deps.storageState)) {
    return { storageState: deps.storageState };
  }
  return undefined;
}
