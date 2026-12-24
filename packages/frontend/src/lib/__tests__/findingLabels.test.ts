import { FindingSchema } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { FINDING_SEVERITY_LABELS, FINDING_TYPE_LABELS, FINDING_VERDICT_LABELS, formatAuditRule } from "../findingLabels.js";

describe("finding labels", () => {
  it("labels every finding type, severity and verdict the schema can produce, none of them a raw enum string", () => {
    for (const type of FindingSchema.shape.type.options) {
      expect(FINDING_TYPE_LABELS[type]).toMatch(/^[A-Z]/);
      expect(FINDING_TYPE_LABELS[type]).not.toContain("_");
    }
    for (const severity of FindingSchema.shape.severity.unwrap().options) {
      expect(FINDING_SEVERITY_LABELS[severity]).toMatch(/^[A-Z][a-z]+$/);
    }
    for (const verdict of FindingSchema.shape.verdict.unwrap().options) {
      expect(FINDING_VERDICT_LABELS[verdict]).not.toContain("_");
    }
  });

  it("maps known audit rules to readable names", () => {
    expect(formatAuditRule("csp-missing")).toBe("Missing Content-Security-Policy");
    expect(formatAuditRule("slow-ttfb")).toBe("Slow TTFB");
  });

  it("humanizes an unknown audit rule instead of showing it raw", () => {
    expect(formatAuditRule("some-new_rule")).toBe("Some new rule");
  });
});
