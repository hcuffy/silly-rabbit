import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import {
  assertAuthProfileFits,
  describeCapturedLoginProblem,
  saveAuthProfileStorageState,
  saveLoginState,
  startLoginCapture,
  storageStatePathForAuthProfile,
  type LoginCaptureSession,
} from "@silly-rabbit/driver";
import type { StorageStateMetadata } from "@silly-rabbit/shared";

export type LoginCaptureStatus = "AWAITING_LOGIN" | "SAVING" | "SAVED" | "CANCELLED" | "CLOSED" | "TIMED_OUT" | "FAILED";

export interface LoginCaptureView {
  captureId: string;
  profileId?: string;
  authProfileName?: string;
  status: LoginCaptureStatus;
  loginUrl: string;
  startedAt: Date;
  metadata?: StorageStateMetadata;
  warning?: string;
}

export interface StartLoginCaptureInput {
  overwrite?: boolean;
  profileId?: string;
  authProfileName?: string;
  loginUrl: string;
  allowedDomains: readonly string[];
  productionUrlPatterns: readonly RegExp[];
  targetOrigin: string;
  storageStateDirectory: string;
  headless?: boolean;
  timeoutMs?: number;
}

export class LoginCaptureConflictError extends Error {}
export class LoginCaptureNotFoundError extends Error {}
export class AuthProfileExistsError extends LoginCaptureConflictError {
  readonly code = "AUTH_PROFILE_EXISTS";

  constructor(name: string) {
    super(`a saved login named "${name}" already exists`);
  }
}

interface LoginCaptureRecord extends LoginCaptureView {
  targetOrigin: string;
  storageStateDirectory: string;
  allowedDomains: readonly string[];
  productionUrlPatterns: readonly RegExp[];
  overwrite: boolean;
  session: LoginCaptureSession;
  timeout: NodeJS.Timeout;
}

const DEFAULT_CAPTURE_TIMEOUT_MS = 10 * 60 * 1000;

const captureRecords = new Map<string, LoginCaptureRecord>();
const startingProfiles = new Set<string>();

export function authProfileCaptureKey(authProfileName: string): string {
  return `auth-profile:${authProfileName}`;
}

function toView(record: LoginCaptureRecord): LoginCaptureView {
  const { captureId, profileId, authProfileName, status, loginUrl, startedAt, metadata, warning } = record;
  return {
    captureId,
    ...(profileId ? { profileId } : {}),
    ...(authProfileName ? { authProfileName } : {}),
    status,
    loginUrl,
    startedAt,
    ...(metadata ? { metadata } : {}),
    ...(warning ? { warning } : {}),
  };
}

function requireRecord(captureKey: string, captureId: string): LoginCaptureRecord {
  const record = captureRecords.get(captureKey);
  if (!record || record.captureId !== captureId) {
    throw new LoginCaptureNotFoundError(`login capture not found: ${captureId}`);
  }
  return record;
}

function finish(record: LoginCaptureRecord, status: LoginCaptureStatus): void {
  clearTimeout(record.timeout);
  record.status = status;
}

async function assertOverwriteAllowed(directory: string, name: string | undefined, overwrite: boolean): Promise<void> {
  if (!name || overwrite) {
    return;
  }
  const exists = await access(storageStatePathForAuthProfile(directory, name)).then(
    () => true,
    () => false,
  );
  if (exists) {
    throw new AuthProfileExistsError(name);
  }
}

export function isAuthProfileCaptureActive(authProfileName: string): boolean {
  const records = [...captureRecords.values()].filter((record) => record.authProfileName === authProfileName);
  return records.some((record) => record.status === "AWAITING_LOGIN" || record.status === "SAVING");
}

function resolveCaptureKey(input: StartLoginCaptureInput): string {
  if (input.profileId) {
    return input.profileId;
  }
  if (input.authProfileName) {
    return authProfileCaptureKey(input.authProfileName);
  }
  throw new Error("a login capture needs a target profile id or an auth profile name");
}

export async function startProfileLoginCapture(input: StartLoginCaptureInput): Promise<LoginCaptureView> {
  const captureKey = resolveCaptureKey(input);
  const existing = captureRecords.get(captureKey);
  if (startingProfiles.has(captureKey) || (existing && (existing.status === "AWAITING_LOGIN" || existing.status === "SAVING"))) {
    throw new LoginCaptureConflictError(`a login capture is already in progress for ${input.authProfileName ?? `profile ${captureKey}`}`);
  }

  startingProfiles.add(captureKey);
  let session: LoginCaptureSession;
  try {
    await assertOverwriteAllowed(input.storageStateDirectory, input.authProfileName, input.overwrite ?? false);
    session = await startLoginCapture({ loginUrl: input.loginUrl, allowedDomains: input.allowedDomains, headless: input.headless });
  } finally {
    startingProfiles.delete(captureKey);
  }
  const record: LoginCaptureRecord = {
    captureId: randomUUID(),
    profileId: input.profileId,
    authProfileName: input.authProfileName,
    status: "AWAITING_LOGIN",
    loginUrl: input.loginUrl,
    startedAt: new Date(),
    targetOrigin: input.targetOrigin,
    storageStateDirectory: input.storageStateDirectory,
    allowedDomains: input.allowedDomains,
    productionUrlPatterns: input.productionUrlPatterns,
    overwrite: input.overwrite ?? false,
    session,
    timeout: setTimeout(() => {
      if (record.status === "AWAITING_LOGIN") {
        finish(record, "TIMED_OUT");
        void session.close();
      }
    }, input.timeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS),
  };
  void session.closed.then(() => {
    if (record.status === "AWAITING_LOGIN") {
      finish(record, "CLOSED");
    }
  });
  captureRecords.set(captureKey, record);
  return toView(record);
}

export function getProfileLoginCapture(captureKey: string, captureId: string): LoginCaptureView {
  return toView(requireRecord(captureKey, captureId));
}

export async function confirmProfileLoginCapture(captureKey: string, captureId: string): Promise<LoginCaptureView> {
  const record = requireRecord(captureKey, captureId);
  if (record.status !== "AWAITING_LOGIN") {
    throw new LoginCaptureConflictError(`login capture ${captureId} is ${record.status}, not awaiting login`);
  }

  record.status = "SAVING";
  try {
    const { storageState, capturedFromOrigin, capturedFromUrl } = await record.session.snapshot();
    if (record.authProfileName) {
      assertAuthProfileFits(record.authProfileName, storageState);
      await assertOverwriteAllowed(record.storageStateDirectory, record.authProfileName, record.overwrite);
    }
    record.warning = await describeCapturedLoginProblem({
      storageState,
      capturedFromUrl,
      fallbackUrl: record.targetOrigin,
      allowedDomains: record.allowedDomains,
      productionUrlPatterns: record.productionUrlPatterns,
    });
    if (record.profileId) {
      record.metadata = await saveLoginState(record.storageStateDirectory, record.profileId, {
        targetOrigin: record.targetOrigin,
        capturedFromOrigin,
        storageState,
      });
    }
    if (record.authProfileName) {
      await saveAuthProfileStorageState(record.storageStateDirectory, record.authProfileName, storageState);
    }
    finish(record, "SAVED");
  } catch (error) {
    finish(record, "FAILED");
    throw error;
  } finally {
    await record.session.close();
  }
  return toView(record);
}

export async function cancelProfileLoginCapture(captureKey: string, captureId: string): Promise<void> {
  const record = requireRecord(captureKey, captureId);
  if (record.status === "AWAITING_LOGIN") {
    finish(record, "CANCELLED");
  }
  await record.session.close();
}

export async function closeAllLoginCaptures(): Promise<void> {
  const records = [...captureRecords.values()];
  captureRecords.clear();
  await Promise.all(
    records.map(async (record) => {
      clearTimeout(record.timeout);
      await record.session.close();
    }),
  );
}
