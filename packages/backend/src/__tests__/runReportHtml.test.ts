import type { Finding, Run } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { isLinkableUrl, markup, type SafeMarkup } from "../htmlMarkup.js";
import { buildRunReport } from "../runReportData.js";
import { renderRunReportMarkdown } from "../runReportMarkdown.js";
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
  it("never shows a green pass for a turn-capped agent goal", () => {
    const agent = {
      turnsUsed: 15,
      actionsExecuted: 12,
      stopReason: "turn_cap" as const,
      goalClaimed: false,
      endStateVerified: false,
      verificationNotes: [],
      actionsBlockedByScenario: 0,
      safetyChecksRaised: 0,
    };
    const run = makeRun({ mode: "agent", agent });
    const html = render(run);

    expect(html).toContain('<span class="badge badge--warning">Goal not verified · Turn cap reached</span>');
    expect(html).not.toContain("badge--completed");
    expect(renderRunReportMarkdown(buildRunReport(run, [], GENERATED_AT))).toContain("goal not verified: Turn cap reached");
    expect(render(makeRun({ mode: "agent", agent: { ...agent, goalClaimed: true, endStateVerified: true } }))).toContain("badge--completed");
  });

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

  it("locks the content security policy down to inline styles", () => {
    const policy = "default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;";
    expect(render(makeRun())).toContain(`http-equiv="Content-Security-Policy" content="${policy}"`);
  });

  it("redacts oauth code and state from step urls in every format", () => {
    const step = { index: 0, observedAt: GENERATED_AT, consoleErrorCount: 0, httpErrorCount: 0 };
    const report = buildRunReport(
      makeRun({
        steps: [
          { ...step, url: "https://app.example.com/callback?code=OAUTHCODE&state=ST&token=SECRET&page=2" },
          { ...step, index: 1, url: "https://app.example.com/#/callback?CODE=HASHCODE&State=HASHSTATE" },
        ],
      }),
      [],
      GENERATED_AT,
    );
    for (const output of [renderRunReportHtml(report), renderRunReportMarkdown(report), JSON.stringify(report)]) {
      expect(output).not.toMatch(/OAUTHCODE|=ST\b|SECRET|HASHCODE|HASHSTATE/);
    }
    expect(renderRunReportHtml(report)).toContain("page=2");
    expect(JSON.stringify(report)).toContain("page=2");
  });

  it("rejects forged markup objects instead of rendering them raw", () => {
    const forged = { markup: "<b>raw</b>" } as unknown as SafeMarkup;
    expect(() => markup`<p>${forged}</p>`).toThrow(TypeError);
    expect(() => markup`<p>${[forged]}</p>`).toThrow(TypeError);
  });

  it("strips unicode bidi control characters", () => {
    const controls = [0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
    const charter = `safe${String.fromCodePoint(...controls)}text \u202Egpj.exe`;
    const report = buildRunReport(makeRun({ charter }), [makeFinding({ explanation: charter })], GENERATED_AT);
    expect(report.run.charter).toBe("safetext gpj.exe");
    expect(renderRunReportHtml(report)).not.toMatch(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/u);
  });

  it("makes the models scroll region keyboard focusable", () => {
    const entry = { providerId: "xai" as const, model: "grok", calls: 1, inputTokens: 1, outputTokens: 1, costUsd: 0 };
    const html = render(makeRun({ llmUsage: { routing: "auto", entries: [entry], totalInputTokens: 1, totalOutputTokens: 1 } }));
    expect(html).toContain('<div class="table-scroll" tabindex="0" role="region" aria-label="Model usage">');
    expect(html).toContain(".table-scroll:focus-visible");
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
