import { redactSensitiveQueryValues } from "@silly-rabbit/engine";
import type { RecordedLogin, SessionRecordingStep } from "@silly-rabbit/shared";
import type { LoginCreds } from "./login.js";

export function redactNavigationSteps(steps: SessionRecordingStep[]): SessionRecordingStep[] {
  return steps.map((step) => (step.action === "navigate" && step.value ? { ...step, value: redactSensitiveQueryValues(step.value) } : step));
}

export function toRecordedLogin(loginCreds: LoginCreds | undefined, hasStoredLogin: boolean): RecordedLogin {
  if (!loginCreds) {
    return hasStoredLogin ? { usesStoredLogin: true } : {};
  }
  const { loginUrl, emailSelector, passwordSelector, submitSelector, nextSelector } = loginCreds;
  return { login: { loginUrl: redactSensitiveQueryValues(loginUrl), emailSelector, passwordSelector, submitSelector, nextSelector } };
}
