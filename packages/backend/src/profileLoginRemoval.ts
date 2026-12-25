import { deleteLoginState } from "@silly-rabbit/driver";
import type { TargetProfile } from "@silly-rabbit/shared";
import { AuthProfileError, deleteAuthProfile } from "./authProfileStore.js";
import type { TargetProfileRepo } from "./repos/targetProfileRepo.js";

export interface ProfileLoginDeps {
  targetProfileRepo: TargetProfileRepo;
  storageStateDirectory: string;
}

export async function linkProfileLogin(profileId: string, authProfile: string, deps: ProfileLoginDeps): Promise<void> {
  await deps.targetProfileRepo.update(profileId, { authProfile });
  await deleteLoginState(deps.storageStateDirectory, profileId);
}

export async function removeProfileLogin(profile: TargetProfile, deps: ProfileLoginDeps): Promise<void> {
  const { targetProfileRepo, storageStateDirectory } = deps;
  await deleteLoginState(storageStateDirectory, profile.id);

  const { authProfile } = profile;
  if (!authProfile) {
    return;
  }
  const profiles = await targetProfileRepo.list();
  if (profiles.some((other) => other.id !== profile.id && other.authProfile === authProfile)) {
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
