import type { Finding } from "@silly-rabbit/shared";

const FAIL_ON_VALUES = ["any", "new", "never"] as const;
const FAIL_ON_SEVERITIES = ["low", "medium", "high", "critical"] as const;
const UNDECIDED_CONTRAST_RULE = "color-contrast-undecided";

export type FailOn = (typeof FAIL_ON_VALUES)[number];
export type FailOnSeverity = (typeof FAIL_ON_SEVERITIES)[number];

function isFailOn(value: string): value is FailOn {
  return (FAIL_ON_VALUES as readonly string[]).includes(value);
}

export function parseFailOn(value: string): FailOn {
  if (!isFailOn(value)) {
    throw new Error(`invalid --fail-on "${value}": expected ${FAIL_ON_VALUES.join(", ")}`);
  }
  return value;
}

function isFailOnSeverity(value: string): value is FailOnSeverity {
  return (FAIL_ON_SEVERITIES as readonly string[]).includes(value);
}

export function parseFailOnSeverity(value: string | undefined): FailOnSeverity | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isFailOnSeverity(value)) {
    throw new Error(`invalid --fail-on-severity "${value}": expected ${FAIL_ON_SEVERITIES.join(", ")}`);
  }
  return value;
}

function severityLevel(severity: NonNullable<Finding["severity"]>): number {
  return severity === "WARNING" ? 0 : FAIL_ON_SEVERITIES.findIndex((level) => level === severity.toLowerCase());
}

function isAdvisory(finding: Finding): boolean {
  const isLowSecurity = finding.type === "SECURITY" && finding.severity === "LOW";
  return isLowSecurity || finding.audit?.rule === UNDECIDED_CONTRAST_RULE;
}

function meetsSeverity(finding: Finding, minimum: FailOnSeverity | undefined): boolean {
  if (finding.humanVerdict === "confirmed_issue") {
    return true;
  }
  if (minimum === undefined) {
    return !isAdvisory(finding);
  }
  return finding.severity === undefined || severityLevel(finding.severity) >= FAIL_ON_SEVERITIES.indexOf(minimum);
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

export interface FailGate {
  failOn: FailOn;
  minimumSeverity?: FailOnSeverity;
}

export function shouldFailRun(findings: readonly Finding[], gate: FailGate): boolean {
  const { failOn, minimumSeverity } = gate;
  if (failOn === "never") {
    return false;
  }
  return findings.some(
    (finding) =>
      isActiveFinding(finding) &&
      meetsSeverity(finding, minimumSeverity) &&
      (failOn === "any" || finding.status === "NEW" || isUntriagedFailure(finding)),
  );
}
