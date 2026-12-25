import type { Run } from "@silly-rabbit/shared";

interface StatusIconProps {
  status: Run["status"];
  unverifiedGoalReason?: string;
  decorative?: boolean;
}

export function StatusIcon({ status, unverifiedGoalReason, decorative }: StatusIconProps) {
  const label = unverifiedGoalReason ? `Goal not verified: ${unverifiedGoalReason}` : status;
  const tone = unverifiedGoalReason ? "unverified" : status.toLowerCase();
  return <span className={`status-icon status-icon--${tone}`} role="img" aria-label={label} aria-hidden={decorative} title={label} />;
}
