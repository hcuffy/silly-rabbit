import type { Baseline, Finding } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { readIgnoredTextPatterns } from "../ignoredText.js";
import { runEngineLoop } from "../runner.js";

const page = (visitors: string, status = "Ready"): string => `
- main:
  - heading "Dashboard" [level=1]
  - paragraph: ${visitors}
  - status: ${status}
`;

interface Earlier {
  baselines?: Baseline[];
  findings?: Finding[];
  ignoredTextPatterns?: RegExp[];
}

const run = (ariaSnapshot: string, { baselines = [], findings = [], ignoredTextPatterns }: Earlier = {}) =>
  runEngineLoop({
    runId: baselines.length ? randomUUID() : "run-1",
    charter: "check the dashboard",
    observations: [{ url: "https://shop.invalid/dashboard", ariaSnapshot }],
    existingBaselines: baselines,
    existingFindings: findings,
    ignoredTextPatterns,
    maxLlmCalls: 0,
    judge: {
      clientFactory: () => {
        throw new Error("judge should not be called in this test");
      },
    },
  });

describe("runEngineLoop — dynamic text regions", () => {
  it("keeps a dismissed region silenced when its text changes again", async () => {
    const { baselines } = await run(page("Alice is online"));
    const first = await run(page("Bob is online"), { baselines });
    const dismissed: Finding = { ...first.findings[0]!, status: "DISMISSED" };
    const second = await run(page("Carol is online"), { baselines, findings: [dismissed] });

    expect(second.findings.map(({ dedupKey, status }) => ({ dedupKey, status }))).toEqual([{ dedupKey: dismissed.dedupKey, status: "DISMISSED" }]);
  });

  it("reports error wording in a silenced region as a new finding", async () => {
    const { baselines } = await run(page("Alice is online"));
    const first = await run(page("Bob is online"), { baselines });
    const second = await run(page("Payment failed"), { baselines, findings: first.findings });

    expect(second.findings.find((finding) => finding.type === "STATE_DIVERGENCE" && finding.status === "NEW")?.dedupKey).not.toBe(
      first.findings[0]?.dedupKey,
    );
  });

  it("judges a non-dismissed region again when its text changes again", async () => {
    const { baselines } = await run(page("Plan Basic"));
    const first = await run(page("Plan Premium"), { baselines });
    const known: Finding = { ...first.findings[0]!, verdict: "INTENDED_CHANGE" };
    const second = await run(page("Plan undefined"), { baselines, findings: [known] });
    const fresh = second.findings.find((finding) => finding.status === "NEW")!;

    expect(fresh.dedupKey).not.toBe(known.dedupKey);
    expect(fresh.verdict).toBe("NEEDS_HUMAN");
    expect(fresh.evidence.ariaSnapshot).toContain("Plan undefined");

    const repeated = await run(page("Plan undefined"), { baselines, findings: [known, fresh] });
    expect(repeated.findings.find((finding) => finding.dedupKey === fresh.dedupKey)?.status).toBe("RECURRING");

    const silenced = await run(page("Plan Gold"), { baselines, findings: [known, { ...fresh, status: "DISMISSED" }] });
    expect(silenced.findings.filter((finding) => finding.status === "NEW")).toEqual([]);
  });

  const visit = (path: string, text: string) => ({ url: `https://shop.invalid${path}`, ariaSnapshot: page(text) });

  const runAll = (observations: ReturnType<typeof visit>[], { baselines = [], findings = [] }: Earlier = {}) =>
    runEngineLoop({
      runId: randomUUID(),
      charter: "check the shop",
      observations,
      existingBaselines: baselines,
      existingFindings: findings,
      maxLlmCalls: 0,
      judge: {
        clientFactory: () => {
          throw new Error("judge should not be called in this test");
        },
      },
    });

  const divergences = (findings: Finding[]) => findings.filter((finding) => finding.type === "STATE_DIVERGENCE");

  const learnProducts = async () => (await runAll([visit("/products/1", "Blue boots"), visit("/products/2", "Red shoes")])).baselines;

  it("keeps two records that change in the same run as two findings", async () => {
    const baselines = await learnProducts();
    const { findings } = await runAll([visit("/products/1", "Blue undefined"), visit("/products/2", "Red boots")], { baselines });

    expect(new Set(divergences(findings).map((finding) => finding.dedupKey)).size).toBe(2);
  });

  it("keeps both texts of one page seen twice in a run", async () => {
    const { baselines } = await runAll([visit("/cart", "Two items")]);
    const { findings } = await runAll([visit("/cart", "No items"), visit("/cart", "NaN items")], { baselines });

    expect(new Set(divergences(findings).map((finding) => finding.dedupKey)).size).toBe(2);
  });

  it("does not let a dismissed record absorb a change on another record", async () => {
    const baselines = await learnProducts();
    const first = await runAll([visit("/products/1", "Blue undefined")], { baselines });
    const dismissed: Finding = { ...divergences(first.findings)[0]!, status: "DISMISSED" };
    const second = await runAll([visit("/products/2", "Red boots")], { baselines, findings: [dismissed] });
    const [fresh] = divergences(second.findings).filter((finding) => finding.status === "NEW");

    expect(fresh?.dedupKey).toBeDefined();
    expect(fresh?.dedupKey).not.toBe(dismissed.dedupKey);
  });

  it("ignores text matching a configured pattern", async () => {
    const ignoredTextPatterns = readIgnoredTextPatterns({ IGNORE_TEXT_PATTERNS: '["\\\\w+ is online"]' });
    const { baselines } = await run(page("Alice is online"), { ignoredTextPatterns });

    expect((await run(page("Bob is online"), { baselines, ignoredTextPatterns })).findings).toEqual([]);
    expect((await run(page("Bob is online", "Closed"), { baselines, ignoredTextPatterns })).findings).toHaveLength(1);
  });

  it("rejects a malformed pattern list", () => {
    expect(() => readIgnoredTextPatterns({ IGNORE_TEXT_PATTERNS: "nope" })).toThrow(/JSON array/);
  });
});
