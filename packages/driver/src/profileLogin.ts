import { AuthProfileNameSchema, type StorageStateMetadata } from "@silly-rabbit/shared";
import { lstat } from "node:fs/promises";
import { readAuthProfileFile } from "./authProfileFile.js";
import {
  filterStorageStateToDomains,
  loadLoginState,
  storageStatePathForAuthProfile,
  StoredLoginStateError,
  summarizeLoginState,
  type BrowserStorageState,
} from "./storageStateStore.js";

const MAX_SLUG_LENGTH = 80;
const SHORT_ID_LENGTH = 8;

export interface ProfileLoginOwner {
  id: string;
  name: string;
  authProfile?: string;
}

export interface ProfileLoginReference {
  profileId: string;
  authProfile?: string;
  allowedDomains?: readonly string[];
}

export interface ProfileLogin {
  storageState: BrowserStorageState;
  capturedAt: Date;
}

async function fileStatsOrUndefined(directory: string, name: string) {
  return lstat(storageStatePathForAuthProfile(directory, name)).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  });
}

export async function resolveProfileLoginName(directory: string, owner: ProfileLoginOwner): Promise<string> {
  if (owner.authProfile) {
    return owner.authProfile;
  }
  const shortId = owner.id.slice(0, SHORT_ID_LENGTH);
  const slug = owner.name
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/g, "-")
    .slice(0, MAX_SLUG_LENGTH)
    .replaceAll(/^[-.]+|[-.]+$/g, "");
  const parsed = AuthProfileNameSchema.safeParse(slug);
  if (!parsed.success) {
    return `profile-${shortId}`;
  }
  return (await fileStatsOrUndefined(directory, parsed.data)) ? `${parsed.data}-${shortId}` : parsed.data;
}

export async function loadProfileLogin(directory: string, reference: ProfileLoginReference): Promise<ProfileLogin | undefined> {
  const { profileId, authProfile, allowedDomains } = reference;
  if (!authProfile) {
    return loadLoginState(directory, profileId);
  }

  const stats = await fileStatsOrUndefined(directory, authProfile);
  if (!stats) {
    return undefined;
  }
  try {
    const storageState = await readAuthProfileFile(storageStatePathForAuthProfile(directory, authProfile));
    return {
      storageState: allowedDomains ? filterStorageStateToDomains(storageState, allowedDomains) : storageState,
      capturedAt: stats.mtime,
    };
  } catch (error) {
    throw new StoredLoginStateError(profileId, error);
  }
}

export async function readProfileLoginMetadata(directory: string, reference: ProfileLoginReference): Promise<StorageStateMetadata | undefined> {
  const login = await loadProfileLogin(directory, reference);
  if (!login) {
    return undefined;
  }
  const { profileId, authProfile } = reference;
  return summarizeLoginState({ ...login, profileId, ...(authProfile ? { authProfile } : {}) });
}
