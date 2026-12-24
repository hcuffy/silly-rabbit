import { runEngineLoop, type AnthropicLike } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG, type AuditConfig } from "@silly-rabbit/shared";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { startAuditTargetServer, type AuditTargetServer } from "./auditTargetServer.js";

const STRICT_AUDIT: AuditConfig = { ...DEFAULT_AUDIT_CONFIG, slowRequestMs: 300, maxAssetBytes: 100_000, slowTtfbMs: 50 };

const throwingClient: AnthropicLike = {
  messages: {
    create: () => {
      throw new Error("audits must never call the judge");
    },
  },
};

describe("agent-mode run carries the same passive audit (real chromium)", () => {
  let browser: Browser;
  let target: AuditTargetServer;

  beforeAll(async () => {
    browser = await chromium.launch();
    target = await startAuditTargetServer();
  });

  afterAll(async () => {
    await browser.close();
    await target.close();
  });

  it("attaches audit signals and a performance sample to observations the agent records", async () => {
    const observations = await explore({
      charter: "agent audit",
      mode: "agent",
      baseUrl: target.baseUrl,
      browser,
      audit: STRICT_AUDIT,
      agent: {
        drive: async (session) => {
          await session.recordObservation();
        },
      },
    });

    expect(observations).toHaveLength(1);
    expect(observations[0]?.auditSignals?.some((signal) => signal.rule === "csp-missing")).toBe(true);
    expect(observations[0]?.performanceSample?.oversizedAssetCount).toBe(1);

    const output = await runEngineLoop({
      runId: "agent-audit",
      charter: "agent audit",
      mode: "agent",
      observations,
      existingBaselines: [],
      existingFindings: [],
      judge: { clientFactory: () => throwingClient },
    });
    expect(output.findings.some((finding) => finding.type === "SECURITY")).toBe(true);
    expect(output.performanceSummary).toMatchObject({ pagesMeasured: 1, oversizedAssetCount: 1 });
  });
});
