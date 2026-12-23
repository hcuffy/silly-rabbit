import type { AuthOutcome } from "@silly-rabbit/shared";
import type { Page, Response } from "playwright";
import { login, type LoginCreds } from "./login.js";
import { detectLoginWall } from "./loginWallDetection.js";

const BLOCKED_NAVIGATION_ERROR = "ERR_BLOCKED_BY_CLIENT";

export interface StoredLoginApplied {
  capturedAt?: Date;
}

export class AuthenticationFailedError extends Error {
  readonly authOutcome: AuthOutcome;

  constructor(message: string, authOutcome: AuthOutcome, options?: ErrorOptions) {
    super(message, options);
    this.name = "AuthenticationFailedError";
    this.authOutcome = authOutcome;
  }
}

export function extractAuthOutcome(error: unknown): AuthOutcome | undefined {
  return error instanceof AuthenticationFailedError ? error.authOutcome : undefined;
}

interface BuildOutcomeInput {
  loginStatus: AuthOutcome["loginStatus"];
  method: AuthOutcome["method"];
  storedLogin?: StoredLoginApplied;
  detail?: string;
}

function buildOutcome(input: BuildOutcomeInput): AuthOutcome {
  const outcome: AuthOutcome = { loginStatus: input.loginStatus, method: input.method, checkedAt: new Date() };
  if (input.storedLogin?.capturedAt) {
    outcome.storageStateCapturedAt = input.storedLogin.capturedAt;
  }
  if (input.detail) {
    outcome.detail = input.detail;
  }
  return outcome;
}

export function buildNotConfiguredOutcome(): AuthOutcome {
  return buildOutcome({ loginStatus: "not_configured", method: "none" });
}

export async function loginWithCredentials(
  page: Page,
  loginCreds: LoginCreds,
  onBeforeNavigate?: (url: string) => Promise<void> | void,
): Promise<AuthOutcome> {
  try {
    await login(page, loginCreds, onBeforeNavigate);
  } catch (error) {
    const outcome = buildOutcome({ loginStatus: "unauthenticated", method: "credentials", detail: "credential login did not complete" });
    throw new AuthenticationFailedError(error instanceof Error ? error.message : String(error), outcome, { cause: error });
  }
  return buildOutcome({ loginStatus: "authenticated", method: "credentials" });
}

export interface AssessPageAuthenticationOptions {
  page: Page;
  requestedUrl: string;
  loginUrl?: string;
  responseStatus?: number;
  storedLogin?: StoredLoginApplied;
}

export async function assessPageAuthentication(options: AssessPageAuthenticationOptions): Promise<AuthOutcome> {
  const { page, requestedUrl, loginUrl, responseStatus, storedLogin } = options;
  const detection = await detectLoginWall(page, { requestedUrl, loginUrl, responseStatus });

  if (!storedLogin) {
    return detection.detected
      ? buildOutcome({ loginStatus: "unauthenticated", method: "none", detail: detection.reason })
      : buildNotConfiguredOutcome();
  }

  if (detection.detected) {
    const outcome = buildOutcome({ loginStatus: "expired", method: "storage_state", storedLogin, detail: detection.reason });
    throw new AuthenticationFailedError(`stored login has expired (${detection.reason ?? "login wall detected"}) — capture the login again`, outcome);
  }
  return buildOutcome({ loginStatus: "authenticated", method: "storage_state", storedLogin });
}

export interface NavigateForAuthenticationOptions {
  page: Page;
  url: string;
  storedLogin?: StoredLoginApplied;
}

export async function navigateForAuthentication(options: NavigateForAuthenticationOptions): Promise<Response | null> {
  const { page, url, storedLogin } = options;
  try {
    return await page.goto(url);
  } catch (error) {
    if (storedLogin && error instanceof Error && error.message.includes(BLOCKED_NAVIGATION_ERROR)) {
      const outcome = buildOutcome({
        loginStatus: "expired",
        method: "storage_state",
        storedLogin,
        detail: "redirected outside the allowed domains (probably an identity provider)",
      });
      throw new AuthenticationFailedError("stored login has expired (redirected outside the allowed domains) — capture the login again", outcome, {
        cause: error,
      });
    }
    throw error;
  }
}

export interface EstablishAuthenticatedSessionOptions {
  page: Page;
  targetUrl: string;
  loginCreds?: LoginCreds;
  loginUrl?: string;
  storedLogin?: StoredLoginApplied;
  onBeforeNavigate?: (url: string) => Promise<void> | void;
}

export async function establishAuthenticatedSession(options: EstablishAuthenticatedSessionOptions): Promise<AuthOutcome> {
  const { page, targetUrl, loginCreds, loginUrl, storedLogin, onBeforeNavigate } = options;
  if (loginCreds) {
    return loginWithCredentials(page, loginCreds, onBeforeNavigate);
  }

  await onBeforeNavigate?.(targetUrl);
  const response = await navigateForAuthentication({ page, url: targetUrl, storedLogin });
  return assessPageAuthentication({ page, requestedUrl: targetUrl, loginUrl, responseStatus: response?.status(), storedLogin });
}
