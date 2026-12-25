import type { Finding, Run } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { isLinkableUrl } from "../htmlMarkup.js";
import { buildRunReport } from "../runReportData.js";
import { renderRunReportHtml } from "../runReportHtml.js";

const GENERATED_AT = new Date("2026-03-04T10:30:00.000Z");
const SCRIPT_PAYLOAD = "<script>alert(1)</script>";
const BREAKOUT_PAYLOAD = "\"'><img src=x onerror=alert(1)>";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "6f1c2b9e-1111-4222-8333-444455556666",
    charter: "check the checkout flow",
    mode: "smoke",
    targetBaseUrl: "https://app.example.com/",
    status: "COMPLETED",
    startedAt: new Date("2026-03-04T10:00:00.000Z"),
    finishedAt: new Date("2026-03-04T10:02:05.000Z"),
    stepsUsed: 2,
    llmCallsUsed: 1,
    costUsd: 0.0123,
    ...overrides,
  };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    runId: "run",
    screenId: "/start",
    type: "OTHER",
    severity: "LOW",
    explanation: "something happened",
    evidence: {},
    dedupKey: "key",
    status: "NEW",
    createdAt: GENERATED_AT,
    updatedAt: GENERATED_AT,
    ...overrides,
  };
}

function render(run: Run, findings: Finding[] = []): string {
  return renderRunReportHtml(buildRunReport(run, findings, GENERATED_AT));
}

function hrefsOf(html: string): string[] {
  return [...html.matchAll(/ href="([^"]*)"/g)].map((match) => match[1] ?? "");
}

describe("run report html", () => {
  it("renders findings by severity, audit summary and timeline", () => {
    const run = makeRun({
      pillars: ["security", "performance"],
      performanceSummary: { pagesMeasured: 2, worstLcpMs: 2600, slowRequestCount: 4, oversizedAssetCount: 1, failedSubresourceCount: 0 },
      steps: [
        {
          index: 0,
          url: "https://app.example.com/a",
          title: "Home",
          observedAt: GENERATED_AT,
          consoleErrorCount: 1,
          httpErrorCount: 0,
          videoOffsetMs: 65_000,
          blockedActions: [{ kind: "click", description: "click Delete", reason: "destructive" }],
        },
      ],
    });
    const html = render(run, [
      makeFinding({ severity: "LOW", explanation: "minor thing" }),
      makeFinding({ type: "SECURITY", severity: "CRITICAL", explanation: "major thing", reasoning: "why it matters", verdict: "REGRESSION" }),
    ]);

    expect(html.indexOf("major thing")).toBeLessThan(html.indexOf("minor thing"));
    for (const expected of ["why it matters", "REGRESSION", "2600 ms", "1:05", "2m 5s", "$0.0123", "Security, Performance", "destructive"]) {
      expect(html).toContain(expected);
    }
    expect(html).toContain("<details>");
  });

  it("renders an empty run with empty states", () => {
    const html = render(makeRun({ status: "FAILED", finishedAt: undefined }));
    expect(html).toContain("No active findings.");
    expect(html).toContain("No steps were recorded for this run.");
    expect(html).toContain("No performance measurements were recorded");
    expect(html).toContain("in progress");
  });

  it("is self-contained with no scripts or external assets", () => {
    const html = render(makeRun(), [makeFinding()]);
    expect(html).not.toMatch(/<(script|link|img|iframe|object|embed|form)\b|\ssrc=/i);
    expect(html).not.toMatch(/@import|url\(/);
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain("@media print");
  });

  it("escapes script and attribute breakout payloads in every free text field", () => {
    const payload = `${SCRIPT_PAYLOAD}${BREAKOUT_PAYLOAD}`;
    const run = makeRun({
      charter: payload,
      error: payload,
      authProfile: payload,
      targetBaseUrl: `https://app.example.com/${BREAKOUT_PAYLOAD}`,
      judgeEvidence: { mode: "video", model: payload },
      llmUsage: {
        routing: "auto",
        entries: [{ providerId: "xai", model: payload, calls: 1, inputTokens: 1, outputTokens: 1, costUsd: 0 }],
        totalInputTokens: 1,
        totalOutputTokens: 1,
      },
      steps: [
        {
          index: 0,
          url: payload,
          title: payload,
          observedAt: GENERATED_AT,
          consoleErrorCount: 0,
          httpErrorCount: 0,
          blockedActions: [{ kind: "click", description: payload, reason: payload }],
        },
      ],
    });
    const finding = makeFinding({
      screenId: payload,
      explanation: payload,
      reasoning: `${payload} more`,
      audit: { rule: payload, summary: payload, origin: payload },
      evidence: { consoleMessages: [payload], networkErrors: [{ method: payload, url: payload, status: 500 }] },
    });
    const html = render(run, [finding]);

    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html.replaceAll(/="[^"]*"/g, '=""')).not.toMatch(/<[^>]*\sonerror=/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&quot;&#39;&gt;&lt;img");
  });

  it("links only http and https urls", () => {
    const finding = makeFinding({
      screenId: "javascript:alert(1)",
      evidence: {
        networkErrors: [
          { url: "data:text/html,<b>x</b>", status: 500 },
          { url: "https://api.example.com/save", status: 500 },
        ],
      },
    });
    const html = render(makeRun({ targetBaseUrl: "javascript:alert(2)" }), [finding]);
    expect(hrefsOf(html)).toEqual(["https://api.example.com/save"]);
    expect(html).toContain("javascript:alert(1)");
    expect(["JAVASCRIPT:alert(1)", " javascript:x", "vbscript:x", "file:///etc/passwd", "/relative"].filter(isLinkableUrl)).toEqual([]);
  });
});
