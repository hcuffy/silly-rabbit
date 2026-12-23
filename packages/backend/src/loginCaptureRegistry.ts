import { randomUUID } from "node:crypto";
import { saveLoginState, startLoginCapture, type LoginCaptureSession } from "@silly-rabbit/driver";
import type { StorageStateMetadata } from "@silly-rabbit/shared";

export type LoginCaptureStatus = "AWAITING_LOGIN" | "SAVING" | "SAVED" | "CANCELLED" | "CLOSED" | "TIMED_OUT" | "FAILED";

export interface LoginCaptureView {
  captureId: string;
  profileId: string;
  status: LoginCaptureStatus;
  loginUrl: string;
  startedAt: Date;
  metadata?: StorageStateMetadata;
}

export interface StartLoginCaptureInput {
  profileId: string;
  loginUrl: string;
  allowedDomains: readonly string[];
  targetOrigin: string;
  storageStateDirectory: string;
  headless?: boolean;
  timeoutMs?: number;
}

export class LoginCaptureConflictError extends Error {}
export class LoginCaptureNotFoundError extends Error {}

interface LoginCaptureRecord extends LoginCaptureView {
  targetOrigin: string;
  storageStateDirectory: string;
  session: LoginCaptureSession;
  timeout: NodeJS.Timeout;
}

const DEFAULT_CAPTURE_TIMEOUT_MS = 10 * 60 * 1000;

const captureRecords = new Map<string, LoginCaptureRecord>();
const startingProfiles = new Set<string>();

function toView(record: LoginCaptureRecord): LoginCaptureView {
  const { captureId, profileId, status, loginUrl, startedAt, metadata } = record;
  return metadata ? { captureId, profileId, status, loginUrl, startedAt, metadata } : { captureId, profileId, status, loginUrl, startedAt };
}

function requireRecord(profileId: string, captureId: string): LoginCaptureRecord {
  const record = captureRecords.get(profileId);
  if (!record || record.captureId !== captureId) {
    throw new LoginCaptureNotFoundError(`login capture not found: ${captureId}`);
  }
  return record;
}

function finish(record: LoginCaptureRecord, status: LoginCaptureStatus): void {
  clearTimeout(record.timeout);
  record.status = status;
}

export async function startProfileLoginCapture(input: StartLoginCaptureInput): Promise<LoginCaptureView> {
  const existing = captureRecords.get(input.profileId);
  if (startingProfiles.has(input.profileId) || (existing && (existing.status === "AWAITING_LOGIN" || existing.status === "SAVING"))) {
    throw new LoginCaptureConflictError(`a login capture is already in progress for profile ${input.profileId}`);
  }

  startingProfiles.add(input.profileId);
  let session: LoginCaptureSession;
  try {
    session = await startLoginCapture({ loginUrl: input.loginUrl, allowedDomains: input.allowedDomains, headless: input.headless });
  } finally {
    startingProfiles.delete(input.profileId);
  }
  const record: LoginCaptureRecord = {
    captureId: randomUUID(),
    profileId: input.profileId,
    status: "AWAITING_LOGIN",
    loginUrl: input.loginUrl,
    startedAt: new Date(),
    targetOrigin: input.targetOrigin,
    storageStateDirectory: input.storageStateDirectory,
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
  captureRecords.set(input.profileId, record);
  return toView(record);
}

export function getProfileLoginCapture(profileId: string, captureId: string): LoginCaptureView {
  return toView(requireRecord(profileId, captureId));
}

export async function confirmProfileLoginCapture(profileId: string, captureId: string): Promise<LoginCaptureView> {
  const record = requireRecord(profileId, captureId);
  if (record.status !== "AWAITING_LOGIN") {
    throw new LoginCaptureConflictError(`login capture ${captureId} is ${record.status}, not awaiting login`);
  }

  record.status = "SAVING";
  try {
    const { storageState, capturedFromOrigin } = await record.session.snapshot();
    record.metadata = await saveLoginState(record.storageStateDirectory, profileId, {
      targetOrigin: record.targetOrigin,
      capturedFromOrigin,
      storageState,
    });
    finish(record, "SAVED");
  } catch (error) {
    finish(record, "FAILED");
    throw error;
  } finally {
    await record.session.close();
  }
  return toView(record);
}

export async function cancelProfileLoginCapture(profileId: string, captureId: string): Promise<void> {
  const record = requireRecord(profileId, captureId);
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
