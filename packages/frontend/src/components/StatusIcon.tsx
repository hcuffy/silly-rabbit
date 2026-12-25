import type { Run } from "@silly-rabbit/shared";

interface StatusIconProps {
  status: Run["status"];
  unverifiedGoalReason?: string;
}

export function StatusIcon({ status, unverifiedGoalReason }: StatusIconProps) {
  const label = unverifiedGoalReason ? `Goal not verified: ${unverifiedGoalReason}` : status;
  const tone = unverifiedGoalReason ? "unverified" : status.toLowerCase();
  return <span className={`status-icon status-icon--${tone}`} role="img" aria-label={label} title={label} />;
}
