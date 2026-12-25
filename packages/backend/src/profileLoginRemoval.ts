import { deleteLoginState, storageStatePathForAuthProfile } from "@silly-rabbit/driver";
import type { TargetProfile } from "@silly-rabbit/shared";
import { access } from "node:fs/promises";
import { AuthProfileError, deleteAuthProfile } from "./authProfileStore.js";
import { LoginCaptureConflictError } from "./loginCaptureRegistry.js";
import type { TargetProfileRepo } from "./repos/targetProfileRepo.js";

export interface ProfileLoginDeps {
  targetProfileRepo: TargetProfileRepo;
  storageStateDirectory: string;
}

function isSameSavedLogin(linked: string | undefined, name: string): boolean {
  return linked?.toLowerCase() === name.toLowerCase();
}

export async function savedLoginExists(directory: string, name: string): Promise<boolean> {
  return access(storageStatePathForAuthProfile(directory, name)).then(
    () => true,
    () => false,
  );
}

export async function unlinkSavedLogin(name: string, targetProfileRepo: TargetProfileRepo): Promise<void> {
  const profiles = await targetProfileRepo.list();
  const linked = profiles.filter((profile) => isSameSavedLogin(profile.authProfile, name));
  await Promise.all(linked.map((profile) => targetProfileRepo.update(profile.id, { authProfile: null })));
}

export async function linkProfileLogin(profileId: string, authProfile: string, deps: ProfileLoginDeps): Promise<void> {
  await deps.targetProfileRepo.update(profileId, { authProfile });
  if (!(await deps.targetProfileRepo.get(profileId))) {
    await removeProfileLogin({ id: profileId, authProfile }, deps);
    throw new LoginCaptureConflictError("the target profile was deleted while its login was being captured");
  }
  await deleteLoginState(deps.storageStateDirectory, profileId);
}

export async function removeProfileLogin(profile: Pick<TargetProfile, "id" | "authProfile">, deps: ProfileLoginDeps): Promise<void> {
  const { targetProfileRepo, storageStateDirectory } = deps;
  await deleteLoginState(storageStateDirectory, profile.id);

  const { authProfile } = profile;
  if (!authProfile) {
    return;
  }
  const profiles = await targetProfileRepo.list();
  if (profiles.some((other) => other.id !== profile.id && isSameSavedLogin(other.authProfile, authProfile))) {
    return;
  }
  try {
    await deleteAuthProfile(storageStateDirectory, authProfile);
  } catch (error) {
    if (!(error instanceof AuthProfileError)) {
      throw error;
    }
  }
}
