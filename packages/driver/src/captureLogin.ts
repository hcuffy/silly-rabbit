import { assertAllowedUrl, assertNotProductionUrl, type StorageStateMetadata } from "@silly-rabbit/shared";
import { startLoginCapture, type LoginCaptureSession } from "./loginCapture.js";
import { resolveProfileLoginName } from "./profileLogin.js";
import { deleteLoginState, saveAuthProfileStorageState, summarizeLoginState } from "./storageStateStore.js";

export interface CaptureLoginProfile {
  id: string;
  name: string;
  authProfile?: string;
  baseUrl: string;
  loginUrl?: string;
  allowedDomains: string[];
}

export type CaptureConfirmation = "confirmed" | "closed";

export interface CaptureLoginOptions {
  profile: CaptureLoginProfile;
  storageStateDirectory: string;
  waitForConfirmation: (session: LoginCaptureSession) => Promise<CaptureConfirmation>;
  productionUrlPatterns?: readonly RegExp[];
  headless?: boolean;
  linkProfile?: (authProfile: string) => Promise<void>;
}

export async function captureLoginForProfile(options: CaptureLoginOptions): Promise<StorageStateMetadata> {
  const { profile, storageStateDirectory, waitForConfirmation, productionUrlPatterns = [], headless, linkProfile } = options;
  const loginUrl = profile.loginUrl ?? profile.baseUrl;
  assertAllowedUrl(loginUrl, profile.allowedDomains);
  assertNotProductionUrl(loginUrl, productionUrlPatterns);

  const session = await startLoginCapture({ loginUrl, allowedDomains: profile.allowedDomains, headless });
  try {
    if ((await waitForConfirmation(session)) === "closed") {
      throw new Error("the login window was closed before the login was confirmed — nothing was saved");
    }
    const { storageState, capturedFromOrigin } = await session.snapshot();
    const authProfile = await resolveProfileLoginName(storageStateDirectory, profile);
    await saveAuthProfileStorageState(storageStateDirectory, authProfile, storageState);
    await linkProfile?.(authProfile);
    await deleteLoginState(storageStateDirectory, profile.id);
    return summarizeLoginState({
      profileId: profile.id,
      authProfile,
      capturedAt: new Date(),
      targetOrigin: new URL(profile.baseUrl).origin,
      capturedFromOrigin,
      storageState,
    });
  } finally {
    await session.close();
  }
}
