import { DEFAULT_AUDIT_CONFIG } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import type { AuditSignal } from "../audit/auditSignal.js";
import { evaluateSlowRequest } from "../audit/performanceRules.js";
import type { AnthropicLike } from "../judge.js";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation, EngineLoopInput } from "../types.js";

const SCREEN_URL = "https://dev.rabbit.example/orders";

const ENABLED_AUDIT = { securityEnabled: true, performanceEnabled: true };

const throwingClient: AnthropicLike = {
  messages: {
    create: () => {
      throw new Error("audit findings must never reach the judge");
    },
  },
};

const cspSignal: AuditSignal = {
  category: "SECURITY",
  rule: "csp-missing",
  origin: "https://dev.rabbit.example",
  severity: "MEDIUM",
  signature: "csp-missing:https://dev.rabbit.example",
  summary: "Content-Security-Policy header is missing on https://dev.rabbit.example",
};

const slowTtfbSignal: AuditSignal = {
  category: "PERFORMANCE",
  rule: "slow-ttfb",
  origin: "https://dev.rabbit.example",
  severity: "LOW",
  signature: "slow-ttfb:https://dev.rabbit.example/orders",
  summary: "Time to first byte was 900 ms (threshold 800 ms)",
};

function auditedObservation(overrides: Partial<CapturedObservation> = {}): CapturedObservation {
  return {
    url: SCREEN_URL,
    ariaSnapshot: '- heading "Orders" [level=1]',
    auditSignals: [cspSignal, slowTtfbSignal],
    performanceSample: { url: SCREEN_URL, ttfbMs: 900, slowRequestCount: 2, oversizedAssetCount: 1, failedSubresourceCount: 0 },
    ...overrides,
  };
}

function loopInput(overrides: Partial<EngineLoopInput>): EngineLoopInput {
  return {
    runId: "run-1",
    charter: "smoke check: example",
    mode: "smoke",
    observations: [],
    existingBaselines: [],
    existingFindings: [],
    judge: { clientFactory: () => throwingClient },
    audit: ENABLED_AUDIT,
    ...overrides,
  };
}

describe("runEngineLoop audit findings", () => {
  it("turns audit signals into SECURITY and PERFORMANCE findings without any LLM call", async () => {
    const output = await runEngineLoop(loopInput({ observations: [auditedObservation()] }));

    expect(output.llmCallsUsed).toBe(0);
    expect(output.findings.map((finding) => finding.type).sort()).toEqual(["PERFORMANCE", "SECURITY"]);
    const security = output.findings.find((finding) => finding.type === "SECURITY");
    expect(security).toMatchObject({ severity: "MEDIUM", status: "NEW", audit: { rule: "csp-missing" } });
    expect(security?.verdict).toBeUndefined();
  });

  it("marks an unchanged audit finding RECURRING on the next run instead of duplicating it", async () => {
    const first = await runEngineLoop(loopInput({ observations: [auditedObservation()] }));
    const second = await runEngineLoop(loopInput({ runId: "run-2", observations: [auditedObservation()], existingFindings: first.findings }));

    expect(second.findings.map((finding) => finding.status)).toEqual(["RECURRING", "RECURRING"]);
    expect(second.findings.map((finding) => finding.dedupKey).sort()).toEqual(first.findings.map((finding) => finding.dedupKey).sort());
  });

  it("resolves an audit finding once its signal disappears from a revisited origin with the auditor enabled", async () => {
    const first = await runEngineLoop(loopInput({ observations: [auditedObservation()] }));
    const second = await runEngineLoop(
      loopInput({
        runId: "run-2",
        observations: [auditedObservation({ auditSignals: [slowTtfbSignal] })],
        existingFindings: first.findings,
      }),
    );
    expect(second.findings.find((finding) => finding.audit?.rule === "slow-ttfb")?.status).toBe("RECURRING");

    const resolved = second.findings.find((finding) => finding.audit?.rule === "csp-missing");
    expect(resolved?.status).toBe("RESOLVED");
  });

  it("aggregates performance samples into a compact run summary", async () => {
    const output = await runEngineLoop(
      loopInput({
        observations: [
          auditedObservation(),
          auditedObservation({
            url: "https://dev.rabbit.example/billing",
            auditSignals: undefined,
            performanceSample: { url: "x", ttfbMs: 300, lcpMs: 3100, slowRequestCount: 0, oversizedAssetCount: 0, failedSubresourceCount: 3 },
          }),
        ],
      }),
    );

    expect(output.performanceSummary).toEqual({
      pagesMeasured: 2,
      worstTtfbMs: 900,
      worstLcpMs: 3100,
      slowRequestCount: 2,
      oversizedAssetCount: 1,
      failedSubresourceCount: 3,
    });
  });

  it("omits the performance summary when nothing was measured", async () => {
    const output = await runEngineLoop(loopInput({ observations: [{ url: SCREEN_URL, ariaSnapshot: '- heading "Orders" [level=1]' }] }));
    expect(output.performanceSummary).toBeUndefined();
  });
});

const BILLING_URL = "https://dev.rabbit.example/billing";

function screenObservation(url: string, auditSignals?: AuditSignal[]): CapturedObservation {
  return { url, ariaSnapshot: `- heading "${url}" [level=1]`, ...(auditSignals ? { auditSignals } : {}) };
}

describe("runEngineLoop audit findings are stable across visit order and auditor toggles", () => {
  it("keeps one RECURRING finding per signature when the first visited screen changes between runs", async () => {
    const first = await runEngineLoop(loopInput({ observations: [screenObservation(SCREEN_URL, [cspSignal]), screenObservation(BILLING_URL)] }));
    const second = await runEngineLoop(
      loopInput({
        runId: "run-2",
        observations: [screenObservation(BILLING_URL, [cspSignal]), screenObservation(SCREEN_URL)],
        existingFindings: first.findings,
      }),
    );

    const audit = second.findings.filter((finding) => finding.type === "SECURITY");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ status: "RECURRING", dedupKey: first.findings.find((finding) => finding.type === "SECURITY")?.dedupKey });
    expect(second.findings.some((finding) => finding.status === "RESOLVED" && finding.type === "SECURITY")).toBe(false);
  });

  it("emits a signature once even when two screens in the same run carry it", async () => {
    const output = await runEngineLoop(
      loopInput({ observations: [screenObservation(SCREEN_URL, [cspSignal]), screenObservation(BILLING_URL, [cspSignal])] }),
    );

    expect(output.findings.filter((finding) => finding.type === "SECURITY")).toHaveLength(1);
  });

  it("does not resolve prior SECURITY findings when the security auditor is disabled for the run", async () => {
    const first = await runEngineLoop(loopInput({ observations: [auditedObservation()] }));
    const second = await runEngineLoop(
      loopInput({
        runId: "run-2",
        observations: [screenObservation(SCREEN_URL)],
        existingFindings: first.findings,
        audit: { securityEnabled: false, performanceEnabled: true },
      }),
    );

    expect(second.findings.find((finding) => finding.type === "SECURITY")).toBeUndefined();
    expect(second.findings.find((finding) => finding.type === "PERFORMANCE")?.status).toBe("RESOLVED");
  });

  it("does not resolve prior PERFORMANCE findings when the performance auditor is disabled", async () => {
    const first = await runEngineLoop(loopInput({ observations: [auditedObservation()] }));
    const second = await runEngineLoop(
      loopInput({
        runId: "run-2",
        observations: [screenObservation(SCREEN_URL)],
        existingFindings: first.findings,
        audit: { securityEnabled: true, performanceEnabled: false },
      }),
    );

    expect(second.findings.find((finding) => finding.type === "PERFORMANCE")).toBeUndefined();
    expect(second.findings.find((finding) => finding.type === "SECURITY")?.status).toBe("RESOLVED");
  });

  it("does not resolve audit findings of an origin the run never visited", async () => {
    const first = await runEngineLoop(loopInput({ observations: [auditedObservation()] }));
    const second = await runEngineLoop(
      loopInput({ runId: "run-2", observations: [screenObservation("https://other.example/")], existingFindings: first.findings }),
    );

    expect(second.findings.filter((finding) => finding.status === "RESOLVED")).toEqual([]);
  });

  it("does not resolve anything when the caller gave no audit configuration", async () => {
    const first = await runEngineLoop(loopInput({ observations: [auditedObservation()] }));
    const second = await runEngineLoop(
      loopInput({ runId: "run-2", observations: [screenObservation(SCREEN_URL)], existingFindings: first.findings, audit: undefined }),
    );

    expect(second.findings.filter((finding) => finding.status === "RESOLVED")).toEqual([]);
  });

  it("resolves a cross-origin slow request through the visited page origin when it stops recurring", async () => {
    const crossOriginSlow = evaluateSlowRequest(
      { method: "GET", url: "https://api.example.com/slow", pageUrl: "https://app.example.com/home", durationMs: 5000 },
      DEFAULT_AUDIT_CONFIG,
    );
    expect(crossOriginSlow).toBeDefined();
    const first = await runEngineLoop(
      loopInput({ observations: [screenObservation("https://app.example.com/home", crossOriginSlow ? [crossOriginSlow] : [])] }),
    );
    expect(first.findings[0]?.audit?.origin).toBe("https://app.example.com");

    const elsewhere = await runEngineLoop(
      loopInput({ runId: "run-2", observations: [screenObservation("https://app.example.com/settings")], existingFindings: first.findings }),
    );
    expect(elsewhere.findings).toEqual([]);

    const second = await runEngineLoop(
      loopInput({ runId: "run-3", observations: [screenObservation("https://app.example.com/home")], existingFindings: first.findings }),
    );

    expect(second.findings).toHaveLength(1);
    expect(second.findings[0]).toMatchObject({ status: "RESOLVED", audit: { rule: "slow-request" } });
  });
});
