import type { Finding } from "@silly-rabbit/shared";

const FAIL_ON_VALUES = ["any", "new", "never"] as const;

export type FailOn = (typeof FAIL_ON_VALUES)[number];

function isFailOn(value: string): value is FailOn {
  return (FAIL_ON_VALUES as readonly string[]).includes(value);
}

export function parseFailOn(value: string): FailOn {
  if (!isFailOn(value)) {
    throw new Error(`invalid --fail-on "${value}": expected ${FAIL_ON_VALUES.join(", ")}`);
  }
  return value;
}

function isActiveFinding(finding: Finding): boolean {
  if (finding.status !== "NEW" && finding.status !== "RECURRING") {
    return false;
  }
  if (finding.humanVerdict === "confirmed_issue") {
    return true;
  }
  return finding.humanVerdict !== "intended_behavior" && finding.verdict !== "INTENDED_CHANGE";
}

function isUntriagedFailure(finding: Finding): boolean {
  return finding.humanVerdict === undefined && (finding.verdict === "REGRESSION" || finding.verdict === "NEEDS_HUMAN");
}

export function shouldFailRun(findings: readonly Finding[], failOn: FailOn): boolean {
  if (failOn === "never") {
    return false;
  }
  return findings.some((finding) => isActiveFinding(finding) && (failOn === "any" || finding.status === "NEW" || isUntriagedFailure(finding)));
}
