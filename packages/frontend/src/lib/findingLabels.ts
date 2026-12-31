import type { Finding } from "@silly-rabbit/shared";

export const FINDING_TYPE_LABELS: Record<Finding["type"], string> = {
  CONSOLE_ERROR: "Console error",
  HTTP_ERROR: "HTTP error",
  BLANK_SCREEN: "Blank screen",
  STATE_DIVERGENCE: "State divergence",
  VISUAL: "Visual issue",
  OTHER: "Other issue",
  BEHAVIOR_CHECK_FAILED: "Behavior check failed",
  SECURITY: "Security",
  PERFORMANCE: "Performance",
  ACCESSIBILITY: "Accessibility",
};

export const FINDING_SEVERITY_LABELS: Record<NonNullable<Finding["severity"]>, string> = {
  CRITICAL: "Critical",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
  WARNING: "Warning",
};

export const FINDING_VERDICT_LABELS: Record<NonNullable<Finding["verdict"]>, string> = {
  REGRESSION: "Regression",
  INTENDED_CHANGE: "Intended change",
  NEEDS_HUMAN: "Needs review",
  KNOWN: "Known issue",
};

const AUDIT_RULE_LABELS: Record<string, string> = {
  "csp-missing": "Missing Content-Security-Policy",
  "content-type-options-missing": "Missing X-Content-Type-Options",
  "frame-protection-missing": "Missing clickjacking protection",
  "hsts-missing": "Missing HSTS",
  "referrer-policy-missing": "Missing Referrer-Policy",
  "x-powered-by-disclosure": "X-Powered-By disclosure",
  "server-version-disclosure": "Server version disclosure",
  "cookie-missing-httponly": "Cookie missing HttpOnly",
  "cookie-missing-secure": "Cookie missing Secure",
  "cookie-samesite-none-insecure": "Insecure SameSite=None cookie",
  "mixed-content": "Mixed content",
  "sensitive-query-param": "Sensitive data in URL",
  "reverse-tabnabbing": "Reverse tabnabbing risk",
  "stack-trace-exposed": "Stack trace exposed",
  "slow-ttfb": "Slow TTFB",
  "poor-lcp": "Poor LCP",
  "poor-cls": "Poor CLS",
  "slow-request": "Slow request",
  "oversized-asset": "Oversized asset",
};

export function formatAuditRule(rule: string): string {
  const known = AUDIT_RULE_LABELS[rule];
  if (known) {
    return known;
  }
  const spaced = rule.replaceAll(/[-_]+/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
