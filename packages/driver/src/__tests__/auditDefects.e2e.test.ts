import type { AnthropicLike } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG, DISABLED_AUDIT_CONFIG, type AuditConfig, type Finding } from "@silly-rabbit/shared";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCharterAgainstLocalStore, type CharterLocalRunResult } from "../charterLocalRun.js";
import { SECRET_COOKIE_VALUE, SECRET_QUERY_VALUE, startAuditTargetServer, type AuditTargetServer } from "./auditTargetServer.js";

const throwingClient: AnthropicLike = {
  messages: {
    create: () => {
      throw new Error("audits must never call the judge");
    },
  },
};

const STRICT_AUDIT: AuditConfig = {
  ...DEFAULT_AUDIT_CONFIG,
  slowRequestMs: 300,
  maxAssetBytes: 100_000,
  slowTtfbMs: 50,
  poorLcpMs: 1,
  poorCls: 0.001,
};

function rulesOf(findings: Finding[]): string[] {
  return findings.flatMap((finding) => (finding.audit ? [finding.audit.rule] : []));
}

describe("passive security and performance audit against a real defective target (real chromium)", () => {
  let target: AuditTargetServer;
  let workDirectory: string;

  beforeAll(async () => {
    target = await startAuditTargetServer();
    workDirectory = await mkdtemp(join(tmpdir(), "audit-e2e-"));
  });

  afterAll(async () => {
    await target.close();
    await rm(workDirectory, { recursive: true, force: true });
  });

  async function smokeRun(audit: AuditConfig, runId: string): Promise<CharterLocalRunResult> {
    return runCharterAgainstLocalStore({
      charter: "smoke check: defective target",
      mode: "smoke",
      runId,
      statePath: join(workDirectory, `${runId}.json`),
      outputDirectory: workDirectory,
      judgeClientFactory: () => throwingClient,
      baseUrl: target.baseUrl,
      allowedDomains: [target.host],
      audit,
    });
  }

  it("reports every deliberate security defect with redacted evidence", async () => {
    const result = await smokeRun(STRICT_AUDIT, "security");
    const rules = rulesOf(result.findings.filter((finding) => finding.type === "SECURITY"));

    expect(rules).toEqual(
      expect.arrayContaining([
        "csp-missing",
        "content-type-options-missing",
        "frame-protection-missing",
        "referrer-policy-missing",
        "x-powered-by-disclosure",
        "server-version-disclosure",
        "cookie-missing-httponly",
        "sensitive-query-param",
        "stack-trace-exposed",
        "reverse-tabnabbing",
      ]),
    );
    expect(rules).not.toContain("hsts-missing");
    expect(new Set(rules).size).toBe(rules.length);

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(SECRET_COOKIE_VALUE);
    expect(serialized).not.toContain(SECRET_QUERY_VALUE);
    expect(serialized).not.toContain("server.js");
    expect(serialized).toContain("sessionid");
    expect(result.llmCallsUsed).toBe(0);
  });

  it("reports slow, oversized and poor-metric performance defects and a compact summary", async () => {
    const result = await smokeRun(STRICT_AUDIT, "performance");
    const performanceRules = rulesOf(result.findings.filter((finding) => finding.type === "PERFORMANCE"));

    expect(performanceRules).toEqual(expect.arrayContaining(["slow-ttfb", "poor-lcp", "poor-cls", "slow-request", "oversized-asset"]));
    expect(result.performanceSummary).toMatchObject({ pagesMeasured: 1, slowRequestCount: 1, oversizedAssetCount: 1 });
    expect(result.performanceSummary?.failedSubresourceCount).toBeGreaterThanOrEqual(1);
    expect(result.performanceSummary?.worstTtfbMs).toBeGreaterThan(50);
    expect(result.performanceSummary?.worstLcpMs).toBeGreaterThan(0);
    expect(result.performanceSummary?.worstCls).toBeGreaterThan(0.001);
  });

  it("does not flag the defects at the default thresholds that are not actually breached", async () => {
    const result = await smokeRun(DEFAULT_AUDIT_CONFIG, "defaults");
    const performanceRules = rulesOf(result.findings.filter((finding) => finding.type === "PERFORMANCE"));

    expect(performanceRules).not.toContain("slow-request");
    expect(performanceRules).not.toContain("oversized-asset");
  });

  it("marks audit findings RECURRING instead of duplicating them on a second run against the same store", async () => {
    const first = await smokeRun(STRICT_AUDIT, "recurring");
    const second = await smokeRun(STRICT_AUDIT, "recurring");

    const securityKeysFirst = first.findings.filter((finding) => finding.type === "SECURITY").map((finding) => finding.dedupKey);
    const recurring = second.findings.filter((finding) => finding.type === "SECURITY" && finding.status === "RECURRING");
    expect(recurring.map((finding) => finding.dedupKey).sort()).toEqual(securityKeysFirst.sort());
  });

  it("produces no audit findings and no summary when both auditors are disabled", async () => {
    const result = await smokeRun(DISABLED_AUDIT_CONFIG, "disabled");

    expect(result.findings.filter((finding) => finding.type === "SECURITY" || finding.type === "PERFORMANCE")).toEqual([]);
    expect(result.performanceSummary).toBeUndefined();
  });

  it("supports security-only and performance-only runs", async () => {
    const securityOnly = await smokeRun({ ...STRICT_AUDIT, performanceEnabled: false }, "security-only");
    const performanceOnly = await smokeRun({ ...STRICT_AUDIT, securityEnabled: false }, "performance-only");

    expect(securityOnly.findings.some((finding) => finding.type === "PERFORMANCE")).toBe(false);
    expect(securityOnly.performanceSummary).toBeUndefined();
    expect(performanceOnly.findings.some((finding) => finding.type === "SECURITY")).toBe(false);
    expect(performanceOnly.performanceSummary).toBeDefined();
  });
});
