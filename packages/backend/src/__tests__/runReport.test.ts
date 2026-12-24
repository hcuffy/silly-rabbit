import type { Finding, Run } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { buildRunReport, redactUrlsInText } from "../runReportData.js";
import { renderRunReportMarkdown } from "../runReportMarkdown.js";

const SECRET = "tok-report-secret-98765";
const GENERATED_AT = new Date("2026-03-04T10:30:00.000Z");

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "6f1c2b9e-1111-4222-8333-444455556666",
    charter: `check ${`https://app.example.com/?token=${SECRET}`}`,
    mode: "smoke",
    targetBaseUrl: `https://app.example.com/start?token=${SECRET}&page=2`,
    status: "COMPLETED",
    startedAt: new Date("2026-03-04T10:00:00.000Z"),
    finishedAt: new Date("2026-03-04T10:02:05.000Z"),
    stepsUsed: 3,
    llmCallsUsed: 2,
    costUsd: 0.0123,
    pillars: ["security", "performance"],
    performanceSummary: {
      pagesMeasured: 2,
      worstTtfbMs: 912,
      worstFcpMs: 1200,
      worstLcpMs: 2600,
      worstCls: 0.1234,
      slowRequestCount: 4,
      oversizedAssetCount: 1,
      failedSubresourceCount: 2,
    },
    llmUsage: {
      routing: "auto",
      entries: [{ providerId: "xai", model: "grok-4-fast", calls: 2, inputTokens: 1000, outputTokens: 200, costUsd: 0.0123 }],
      totalInputTokens: 1000,
      totalOutputTokens: 200,
    },
    judgeEvidence: { mode: "video", model: "gpt-6.3-astra" },
    ...overrides,
  };
}

let findingCounter = 0;
function makeFinding(overrides: Partial<Finding> & { evidence?: Finding["evidence"] }): Finding {
  findingCounter += 1;
  return {
    id: `00000000-0000-4000-8000-${String(findingCounter).padStart(12, "0")}`,
    runId: "run",
    screenId: "/start",
    type: "OTHER",
    severity: "LOW",
    explanation: "something happened",
    evidence: {},
    dedupKey: `key-${findingCounter}`,
    status: "NEW",
    createdAt: new Date("2026-03-04T10:01:00.000Z"),
    updatedAt: new Date("2026-03-04T10:01:00.000Z"),
    ...overrides,
  };
}

const FINDINGS: Finding[] = [
  makeFinding({
    type: "SECURITY",
    severity: "LOW",
    audit: { rule: "csp-missing", summary: "No Content-Security-Policy header", origin: "https://app.example.com" },
  }),
  makeFinding({
    type: "SECURITY",
    severity: "HIGH",
    status: "RECURRING",
    audit: { rule: "sensitive-query-param", summary: `Token in URL https://app.example.com/?token=${SECRET}`, origin: "https://app.example.com" },
  }),
  makeFinding({ type: "PERFORMANCE", severity: "MEDIUM", audit: { rule: "slow-ttfb", summary: "TTFB 912 ms", origin: "https://app.example.com" } }),
  makeFinding({ type: "VISUAL", severity: "MEDIUM", explanation: "Layout shifted | broken `header`" }),
  makeFinding({
    type: "CONSOLE_ERROR",
    severity: "CRITICAL",
    evidence: {
      consoleMessages: [`failed to load https://api.example.com/x?api_key=${SECRET}`],
      networkErrors: [{ method: "POST", url: `https://api.example.com/save?access_token=${SECRET}`, status: 500 }],
    },
  }),
  makeFinding({ type: "HTTP_ERROR", status: "RESOLVED" }),
  makeFinding({ type: "HTTP_ERROR", status: "RESOLVED" }),
  makeFinding({ type: "OTHER", status: "DISMISSED" }),
];

describe("run report", () => {
  const report = buildRunReport(makeRun(), FINDINGS, GENERATED_AT);
  const markdown = renderRunReportMarkdown(report);
  const json = JSON.stringify(report);

  it("counts active, resolved and dismissed findings separately", () => {
    expect(report.findings).toMatchObject({ activeCount: 5, newCount: 4, recurringCount: 1, resolvedCount: 2, dismissedCount: 1 });
    expect(markdown).toContain("5 active (4 new, 1 recurring) · 2 resolved · 1 dismissed");
  });

  it("groups active findings by category and orders each group by severity", () => {
    expect(report.findings.active.map((group) => group.category)).toEqual(["SECURITY", "PERFORMANCE", "UI_UX", "FUNCTIONAL"]);
    expect(report.findings.active[0]?.findings.map((finding) => finding.severity)).toEqual(["HIGH", "LOW"]);
    expect(markdown.indexOf("### Security (2)")).toBeLessThan(markdown.indexOf("### Performance (1)"));
    expect(markdown.indexOf("### Performance (1)")).toBeLessThan(markdown.indexOf("### UI/UX (1)"));
    expect(markdown.indexOf("### UI/UX (1)")).toBeLessThan(markdown.indexOf("### Functional (1)"));
    expect(markdown).toContain("`HIGH` `RECURRING` `sensitive-query-param`");
  });

  it("does not list resolved or dismissed findings individually", () => {
    expect(report.findings.active.flatMap((group) => group.findings).every((finding) => finding.status !== "RESOLVED")).toBe(true);
  });

  it("renders the performance summary as a table", () => {
    expect(markdown).toContain("| Metric | Value |");
    expect(markdown).toContain("| Pages measured | 2 |");
    expect(markdown).toContain("| Worst TTFB | 912 ms |");
    expect(markdown).toContain("| Worst CLS | 0.123 |");
    expect(markdown).toContain("| Slow requests | 4 |");
    expect(markdown).toContain("| Oversized assets | 1 |");
    expect(markdown).toContain("| Failed subresources | 2 |");
  });

  it("states plainly when no performance data exists", () => {
    const withoutPerformance = renderRunReportMarkdown(buildRunReport(makeRun({ performanceSummary: undefined }), [], GENERATED_AT));
    expect(withoutPerformance).toContain("No performance measurements were recorded");
    expect(withoutPerformance).toContain("No active findings.");
  });

  it("formats timestamps in UTC with dayjs and reports duration, cost, models and judge evidence", () => {
    expect(markdown).toContain("| Started | 2026-03-04 10:00:00 UTC |");
    expect(markdown).toContain("| Duration | 2m 5s |");
    expect(markdown).toContain("| Cost | $0.0123 |");
    expect(markdown).toContain("| Judge evidence | video (gpt-6.3-astra) |");
    expect(markdown).toContain("`grok-4-fast`");
    expect(report.run.durationSeconds).toBe(125);
    expect(report.generatedAt).toBe("2026-03-04T10:30:00.000Z");
  });

  it("marks an in-progress run without finish time or duration", () => {
    const running = buildRunReport(makeRun({ status: "RUNNING", finishedAt: undefined }), [], GENERATED_AT);
    expect(running.run.finishedAt).toBeUndefined();
    expect(renderRunReportMarkdown(running)).toContain("| Finished | in progress |");
  });

  it("redacts sensitive query values from every url in both formats", () => {
    expect(markdown).not.toContain(SECRET);
    expect(json).not.toContain(SECRET);
    expect(report.run.targetUrl).toContain("token=%5Bredacted%5D");
    expect(report.run.targetUrl).toContain("page=2");
  });

  it("escapes markdown-significant characters in free text", () => {
    expect(markdown).toContain("Layout shifted \\| broken \\`header\\`");
  });

  it("redactUrlsInText leaves text without urls untouched", () => {
    expect(redactUrlsInText("plain message")).toBe("plain message");
  });
});
