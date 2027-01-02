import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { summarizeRunOutcome } from "../runOutcome.js";

describe("summarizeRunOutcome", () => {
  it.each([
    ["a change the judge marked intended", { status: "NEW", verdict: "INTENDED_CHANGE" }],
    ["a regression a human marked intended", { status: "NEW", verdict: "REGRESSION", humanVerdict: "intended_behavior" }],
  ])("passes %s, like the CLI gate", (_description, finding) => {
    expect(summarizeRunOutcome([], [finding as Finding])).toMatchObject({ verdict: "passed", failingFindings: 0 });
  });
});
