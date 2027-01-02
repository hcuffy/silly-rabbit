import type { Finding } from "./schemas/finding.js";

export function isActiveFinding(finding: Finding): boolean {
  if (finding.status !== "NEW" && finding.status !== "RECURRING") {
    return false;
  }
  if (finding.humanVerdict === "confirmed_issue") {
    return true;
  }
  return finding.humanVerdict !== "intended_behavior" && finding.verdict !== "INTENDED_CHANGE";
}
