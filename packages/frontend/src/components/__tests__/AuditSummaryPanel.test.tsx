import type { Finding, PerformanceSummary } from "@silly-rabbit/shared";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AuditSummaryPanel } from "../AuditSummaryPanel.js";

function securityFinding(id: string, severity: Finding["severity"], status: Finding["status"] = "NEW"): Finding {
  return {
    id: `00000000-0000-4000-8000-00000000000${id}`,
    runId: "run-1",
    screenId: "screen-1",
    type: "SECURITY",
    severity,
    evidence: {},
    dedupKey: id,
    status,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  };
}

function summary(overrides: Partial<PerformanceSummary> = {}): PerformanceSummary {
  return { pagesMeasured: 1, slowRequestCount: 0, oversizedAssetCount: 0, failedSubresourceCount: 0, ...overrides };
}

function renderPanel(performanceSummary: PerformanceSummary, findings: Finding[] = []) {
  render(<AuditSummaryPanel findings={findings} performanceSummary={performanceSummary} />);
  return screen.getByRole("region", { name: "Security and performance summary" });
}

function badgeFor(panel: HTMLElement, label: string): string | null {
  const tile = within(panel).getByText(label).closest("div");
  return tile?.querySelector(".vital-badge")?.textContent ?? null;
}

describe("AuditSummaryPanel — Core Web Vitals bands (web.dev thresholds)", () => {
  it.each([
    ["Worst TTFB", { worstTtfbMs: 800 }, "Good"],
    ["Worst TTFB", { worstTtfbMs: 801 }, "Needs improvement"],
    ["Worst TTFB", { worstTtfbMs: 1800 }, "Needs improvement"],
    ["Worst TTFB", { worstTtfbMs: 1801 }, "Poor"],
    ["Worst FCP", { worstFcpMs: 1800 }, "Good"],
    ["Worst FCP", { worstFcpMs: 3000 }, "Needs improvement"],
    ["Worst FCP", { worstFcpMs: 3001 }, "Poor"],
    ["Worst LCP", { worstLcpMs: 2500 }, "Good"],
    ["Worst LCP", { worstLcpMs: 4000 }, "Needs improvement"],
    ["Worst LCP", { worstLcpMs: 4001 }, "Poor"],
    ["Worst CLS", { worstCls: 0.1 }, "Good"],
    ["Worst CLS", { worstCls: 0.25 }, "Needs improvement"],
    ["Worst CLS", { worstCls: 0.26 }, "Poor"],
  ] as const)("%s %j reads %s, as a text badge", (label, metrics, expected) => {
    const panel = renderPanel(summary(metrics));
    expect(badgeFor(panel, label)).toBe(expected);
  });

  it("shows no badge for a metric that was not measured, and none for non-vital counts", () => {
    const panel = renderPanel(summary({ worstLcpMs: 1000, slowRequestCount: 5 }));

    expect(badgeFor(panel, "Worst LCP")).toBe("Good");
    expect(badgeFor(panel, "Worst TTFB")).toBeNull();
    expect(within(panel).getAllByText("n/a")).toHaveLength(3);
    expect(badgeFor(panel, "Slow requests")).toBeNull();
    expect(panel.querySelectorAll(".vital-badge")).toHaveLength(1);
  });

  it("states the band in words, never colour alone", () => {
    const panel = renderPanel(summary({ worstLcpMs: 9000 }));

    expect(within(panel).getByText("Poor")).toBeVisible();
    expect(within(panel).getByText("9,000 ms")).toBeVisible();
  });
});

describe("AuditSummaryPanel — security severity chips", () => {
  it("shows a Critical, High, Medium and Low chip with counts of open findings", () => {
    const panel = renderPanel(summary(), [
      securityFinding("1", "CRITICAL"),
      securityFinding("2", "HIGH"),
      securityFinding("3", "HIGH", "RECURRING"),
      securityFinding("4", "MEDIUM"),
      securityFinding("5", "LOW", "RESOLVED"),
      securityFinding("6", "HIGH", "DISMISSED"),
    ]);

    const chips = within(within(panel).getByRole("list", { name: "Security findings by severity" })).getAllByRole("listitem");
    expect(chips.map((chip) => chip.textContent)).toEqual(["Critical 1", "High 2", "Medium 1", "Low 0"]);
    expect(within(panel).getByText("Security: 4 open finding(s)")).toBeInTheDocument();
  });

  it("renders nothing when there are neither open security findings nor a performance summary", () => {
    const { container } = render(<AuditSummaryPanel findings={[securityFinding("1", "HIGH", "RESOLVED")]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
