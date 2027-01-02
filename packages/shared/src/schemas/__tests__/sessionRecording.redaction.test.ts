import { describe, expect, it } from "vitest";
import { SessionRecordingStepSchema } from "../sessionRecording.js";

function recordedValue(value: string): string | undefined {
  return SessionRecordingStepSchema.parse({ action: "fill", selectorStrategy: "css", value, timestampOffsetMs: 0 }).value;
}

const body = "A1b2".repeat(6);

describe("recorded secrets are redacted", () => {
  it.each([
    ["a spaced card number", "4242 4242 4242 4242"],
    ["a dashed card number", "4242-4242-4242-4242"],
    ["a 15-digit card number", "378282246310005"],
    ["an OpenAI-style key", `sk-${body}`],
    ["a GitHub token", `ghp_${body}`],
    ["an xAI key", `xai-${body}`],
    ["a bearer token", `Bearer ${body}`],
  ])("redacts %s", (_label, secret) => {
    expect(recordedValue(`value ${secret}`)).toBe("value [REDACTED]");
  });

  it.each(["1234 5678 9012 3456", "Total $19.99", "Order 100234"])("keeps %s", (text) => {
    expect(recordedValue(text)).toBe(text);
  });

  it("redacts secrets shown in recorded outcomes", () => {
    const step = SessionRecordingStepSchema.parse({
      action: "click",
      selectorStrategy: "css",
      timestampOffsetMs: 0,
      outcome: { headings: [], texts: [`Key ghp_${body}`], hasAlert: false },
    });

    expect(step.outcome?.texts).toEqual(["Key [REDACTED]"]);
  });
});
