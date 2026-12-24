import { loadLoginState, type BrowserStorageState, type LoginCreds } from "@silly-rabbit/driver";
import { existsSync } from "node:fs";

export interface ProfileAuthenticationDeps {
  profileId?: string;
  loginUrl?: string;
  storageStateDirectory?: string;
  authProfileStorageState?: BrowserStorageState;
}

export interface LoginStateSources extends ProfileAuthenticationDeps {
  loginCreds?: LoginCreds;
  storageState?: string;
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
    const stored = await loadLoginState(deps.storageStateDirectory, deps.profileId);
    if (stored) {
      return { storageState: stored.storageState, capturedAt: stored.capturedAt };
    }
  }

  if (deps.storageState && existsSync(deps.storageState)) {
    return { storageState: deps.storageState };
  }
  return undefined;
}
