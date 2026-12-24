import { describe, expect, it } from "vitest";
import type { AuditSignal } from "../audit/auditSignal.js";
import type { AnthropicLike } from "../judge.js";
import { runEngineLoop } from "../runner.js";
import type { CapturedObservation, EngineLoopInput } from "../types.js";

const SCREEN_URL = "https://dev.rabbit.example/orders";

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
  severity: "MEDIUM",
  signature: "csp-missing:https://dev.rabbit.example",
  summary: "Content-Security-Policy header is missing on https://dev.rabbit.example",
};

const slowTtfbSignal: AuditSignal = {
  category: "PERFORMANCE",
  rule: "slow-ttfb",
  severity: "LOW",
  signature: "slow-ttfb",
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

  it("resolves an audit finding once the signal disappears from a revisited screen", async () => {
    const first = await runEngineLoop(loopInput({ observations: [auditedObservation()] }));
    const second = await runEngineLoop(
      loopInput({
        runId: "run-2",
        observations: [auditedObservation({ auditSignals: [slowTtfbSignal] })],
        existingFindings: first.findings,
      }),
    );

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
