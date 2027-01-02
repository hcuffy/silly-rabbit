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
