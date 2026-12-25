import type { Run } from "@silly-rabbit/shared";

interface StatusBadgeProps {
  status: Run["status"];
  unverifiedGoalReason?: string;
}

export function StatusBadge({ status, unverifiedGoalReason }: StatusBadgeProps) {
  if (unverifiedGoalReason) {
    return <span className="status-badge status-badge--unverified">Goal not verified · {unverifiedGoalReason}</span>;
  }
  return <span className={`status-badge status-badge--${status.toLowerCase()}`}>{status.replaceAll("_", " ")}</span>;
}
