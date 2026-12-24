import type { AuthOutcome, RunMode } from "@silly-rabbit/shared";
import { RUN_MODE_LABELS } from "../lib/runModeLabels.js";

const AUTH_BADGE_CLASS: Record<AuthOutcome["loginStatus"], string> = {
  authenticated: "completed",
  expired: "failed",
  unauthenticated: "failed",
  not_configured: "pending",
};

const AUTH_METHOD_LABEL: Record<AuthOutcome["method"], string> = {
  credentials: "credentials",
  storage_state: "saved login",
  none: "no login",
};

export function RunBadges({ mode, authOutcome }: { mode: RunMode; authOutcome: AuthOutcome | undefined }) {
  return (
    <p className="run-badges">
      <span className="status-badge status-badge--neutral" data-testid="mode-badge">
        Mode: {RUN_MODE_LABELS[mode]}
      </span>
      {authOutcome && (
        <span
          className={`status-badge status-badge--${AUTH_BADGE_CLASS[authOutcome.loginStatus]}`}
          data-testid="auth-outcome-badge"
          title={authOutcome.detail}>
          Login: {authOutcome.loginStatus.replace("_", " ")} · {AUTH_METHOD_LABEL[authOutcome.method]}
        </span>
      )}
    </p>
  );
}
