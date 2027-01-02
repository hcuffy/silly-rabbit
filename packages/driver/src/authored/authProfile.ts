import { readAuthProfileFile } from "../authProfileFile.js";
import { filterStorageStateToDomains, storageStatePathForAuthProfile, type BrowserStorageState } from "../storageStateStore.js";
import { AuthoredTestError } from "./errors.js";

export interface AuthProfileRequest {
  name: string;
  directory: string;
  allowedHosts: readonly string[];
}

export async function loadAuthProfileState(request: AuthProfileRequest): Promise<BrowserStorageState> {
  const { name, directory, allowedHosts } = request;
  try {
    const state = await readAuthProfileFile(storageStatePathForAuthProfile(directory, name));
    return filterStorageStateToDomains(state, allowedHosts);
  } catch (error) {
    throw new AuthoredTestError(`auth profile "${name}" could not be loaded from ${directory}: capture it with capture-login (${String(error)})`);
  }
}
