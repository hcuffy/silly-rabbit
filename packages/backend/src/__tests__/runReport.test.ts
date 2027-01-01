import type { Finding, Run } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { buildRunReport, redactUrlsInText, sanitizeReportText, stripControlCharacters } from "../runReportData.js";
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

describe("run report — credential and markdown hardening", () => {
  const userinfoRun = makeRun({
    targetBaseUrl: "https://admin:hunter2@staging.example.com/?token=secret",
    charter: "open https://admin:hunter2@staging.example.com/app?token=secret and look",
    error: "navigation to https://admin:hunter2@staging.example.com/x failed",
  });
  const userinfoFindings = [
    makeFinding({
      type: "HTTP_ERROR",
      explanation: "request to https://admin:hunter2@api.example.com/v1?token=secret returned 500",
      audit: {
        rule: "r",
        summary: "see https://admin:hunter2@staging.example.com/?token=secret",
        origin: "https://admin:hunter2@staging.example.com",
      },
      screenId: "https://admin:hunter2@staging.example.com/?token=secret",
      evidence: {
        consoleMessages: ["fetch https://admin:hunter2@staging.example.com/?token=secret failed"],
        networkErrors: [{ method: "GET", url: "https://admin:hunter2@staging.example.com/?token=secret", status: 502 }],
      },
    }),
  ];

  it.each(["'", '"', "<", ">", "`"])("sanitizes a password containing %s", (quote) => {
    expect(sanitizeReportText(`"https://fake-user:fa${quote}ke@host.example.com/"`)).not.toContain("fake-user");
  });

  it("leaves no userinfo or token anywhere in the markdown or json report", () => {
    const report = buildRunReport(userinfoRun, userinfoFindings, GENERATED_AT);
    for (const output of [renderRunReportMarkdown(report), JSON.stringify(report)]) {
      expect(output).not.toMatch(/admin|hunter2|secret/);
      expect(output).toContain("staging.example.com");
    }
  });

  it("masks authorization headers, bearer tokens, jwts and cookie headers in evidence text", () => {
    const findings = [
      makeFinding({
        type: "CONSOLE_ERROR",
        explanation: "sent Authorization: Bearer eyJabc.def.ghi and Cookie: sid=123; theme=dark",
        evidence: {
          consoleMessages: [
            "Authorization: Bearer eyJabc.def.ghi",
            "Cookie: sid=123",
            "Set-Cookie: sid=456; HttpOnly",
            "retry with Bearer abc123def456ghi",
            'headers {"Authorization":"Basic dXNlcjpwYXNz"}',
            "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln leaked",
          ],
        },
      }),
    ];
    const report = buildRunReport(makeRun(), findings, GENERATED_AT);
    for (const output of [renderRunReportMarkdown(report), JSON.stringify(report)]) {
      expect(output).not.toMatch(/eyJ|sid=|dXNlcjpwYXNz|abc123def456ghi|theme=dark/);
      expect(output).toContain("Authorization: [redacted]");
      expect(output).toContain("Cookie: [redacted]");
    }
  });

  it("does not mask ordinary prose that merely mentions cookies or bearer", () => {
    expect(sanitizeReportText("Cookie 'sid' is missing HttpOnly; bearer authentication is required")).toBe(
      "Cookie 'sid' is missing HttpOnly; bearer authentication is required",
    );
  });

  it("strips control characters and bounds very long text", () => {
    const report = buildRunReport(makeRun(), [makeFinding({ explanation: `bad\u0000\u0007\u001b[31m text\ttab ${"x".repeat(5000)}` })], GENERATED_AT);
    const summary = report.findings.active[0]?.findings[0]?.summary ?? "";
    expect(stripControlCharacters(summary)).toBe(summary);
    expect(summary).toContain("text\ttab");
    expect(summary.length).toBeLessThanOrEqual(2001);
  });

  it("cannot inject images or links through finding summaries", () => {
    const findings = [makeFinding({ explanation: "![x](https://tracker.example/p.png) and [login](https://evil.example) \\ *bold* _it_ # h" })];
    const markdown = renderRunReportMarkdown(buildRunReport(makeRun(), findings, GENERATED_AT));
    expect(markdown).not.toContain("![x](");
    expect(markdown).not.toContain("[login](");
    expect(markdown).toContain("\\!\\[x\\]\\(https://tracker.example/p.png\\)");
    expect(markdown).toContain("\\[login\\]\\(https://evil.example\\)");
    expect(markdown).toContain("\\\\ \\*bold\\* \\_it\\_ \\# h");
  });

  it("keeps pipes inside code cells from splitting table rows", () => {
    const run = makeRun({
      llmUsage: {
        routing: "auto",
        entries: [{ providerId: "xai", model: "weird|model", calls: 1, inputTokens: 1, outputTokens: 1, costUsd: 0 }],
        totalInputTokens: 1,
        totalOutputTokens: 1,
      },
      targetBaseUrl: "https://app.example.com/a|b",
      error: "bad | cell",
    });
    const markdown = renderRunReportMarkdown(buildRunReport(run, [], GENERATED_AT));
    expect(markdown).toContain("`weird\\|model`");
    expect(markdown).toContain("a\\|b");
    expect(markdown).toContain("bad \\| cell");
    for (const row of markdown.split("\n").filter((line) => line.startsWith("| Target") || line.startsWith("| Error"))) {
      expect(row.replaceAll("\\|", "").split("|").length).toBe(4);
    }
  });
});
