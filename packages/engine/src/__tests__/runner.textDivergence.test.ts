import type { Baseline, Finding } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveFingerprint } from "../fingerprint.js";
import { buildAcceptedBaseline, runEngineLoop } from "../runner.js";

const orderPage = (heading: string, detail: string): string => `
- main:
  - heading "${heading}" [level=1]
  - paragraph: ${detail}
  - button "Continue"
`;

const confirmed = orderPage("Order confirmed", "Thank you for your order");
const failed = orderPage("Payment failed", "Something went wrong");

const run = (ariaSnapshot: string, existingBaselines: Baseline[] = [], existingFindings: Finding[] = []) =>
  runEngineLoop({
    runId: existingBaselines.length ? randomUUID() : "run-1",
    charter: "check the order page",
    observations: [{ url: "https://shop.invalid/order", ariaSnapshot }],
    existingBaselines,
    existingFindings,
    maxLlmCalls: 0,
    judge: {
      clientFactory: () => {
        throw new Error("judge should not be called in this test");
      },
    },
  });

const divergences = (findings: Finding[]): Finding[] => findings.filter((finding) => finding.type === "STATE_DIVERGENCE");

describe("runEngineLoop — visible text regressions", () => {
  it("reports changed copy on an unchanged structure", async () => {
    const learned = await run(confirmed);
    const { findings } = await run(failed, learned.baselines);

    expect(deriveFingerprint(failed).fingerprint).toBe(deriveFingerprint(confirmed).fingerprint);
    expect(divergences(findings)).toHaveLength(1);
    expect(findings[0]?.evidence.ariaSnapshotBefore).toContain("Order confirmed");
    expect(findings[0]?.evidence.ariaSnapshot).toContain("Payment failed");
  });

  it("gives different copy regressions different dedup keys", async () => {
    const { baselines } = await run(confirmed);
    const first = await run(failed, baselines);
    const second = await run(orderPage("Order cancelled", "Thank you for your order"), baselines, first.findings);

    const reported = second.findings.filter((finding) => finding.status === "NEW");

    expect(reported).toHaveLength(1);
    expect(reported[0]?.dedupKey).not.toBe(first.findings[0]?.dedupKey);
  });

  it("accepts changed copy as the new baseline", async () => {
    const learned = await run(confirmed);
    const { findings } = await run(failed, learned.baselines);
    const accepted = buildAcceptedBaseline(findings[0]!, new Date())!;

    expect(divergences((await run(failed, [accepted])).findings)).toEqual([]);
    expect(divergences((await run(confirmed, [accepted])).findings)).toHaveLength(1);
  });

  it("adds text to a structure-only baseline without reporting, then compares it", async () => {
    const legacy: Baseline = { ...(await run(confirmed)).baselines[0]!, textSnapshot: undefined };
    const upgrade = await run(confirmed, [legacy]);

    expect(upgrade.findings).toEqual([]);
    expect(divergences((await run(failed, upgrade.baselines)).findings)).toHaveLength(1);
  });

  it.each([
    ["ISO timestamp", "Placed 2027-01-01T10:15:00Z", "Placed 2027-03-09T23:59:59Z"],
    ["ISO date", "Placed 2027-01-01", "Placed 2027-03-09"],
    ["clock time with seconds", "Placed at 10:15:07", "Placed at 23:01:59"],
    ["relative time", "Placed 5 minutes ago", "Placed 2 hours ago"],
    ["UUID", "Ref 123e4567-e89b-12d3-a456-426614174000", "Ref 9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"],
    ["long hex hash", "Build 3f786850e387550fdab836ed7e6dc881de23001b", "Build 89e6c98d92887913cadf06b2adb97f26cde4849b"],
    ["short hash", "Commit a1b2c3d", "Commit 9f8e7d6c5"],
    ["long numeric id", "Order 100245993812", "Order 884211007345"],
    ["AM/PM suffix", "Updated 10:15 AM", "Updated 02:30 PM"],
    ["worded past time", "Seen a minute ago", "Seen an hour ago"],
    ["a few units ago", "Seen a few seconds ago", "Seen a few days ago"],
    ["worded future time", "Starts in a minute", "Starts in an hour"],
    ["German worded past time", "Gesehen vor einer Minute", "Gesehen vor ein paar Tagen"],
    ["German worded future time", "Start in einer Stunde", "Start in einem Monat"],
    ["month-name date", "Due Jan 1, 2027", "Due Feb 1, 2027"],
    ["day-first month-name date", "Due 1. Januar 2027", "Due 1. März 2027"],
    ["weekday beside a time", "Last login: Monday 10:15", "Last login: Tuesday 11:15"],
    ["weekday beside a date", "Due Monday, Jan 1", "Due Friday, Feb 1"],
    ["today or yesterday", "Updated yesterday", "Updated today"],
  ])("stays quiet when only a %s changes", async (_, before, after) => {
    const { baselines } = await run(orderPage("Order confirmed", before));

    expect(divergences((await run(orderPage("Order confirmed", after), baselines)).findings)).toEqual([]);
  });

  it("keeps secrets out of the stored text", async () => {
    const { baselines } = await run(orderPage("Order confirmed", "Receipt sent to shopper@fixture.invalid"));

    expect(baselines[0]?.textSnapshot).not.toContain("shopper@");
  });
});
