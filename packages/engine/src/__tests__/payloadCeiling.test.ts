import { describe, expect, it } from "vitest";
import { boundPayload } from "../payloadCeiling.js";

describe("boundPayload", () => {
  it("returns text at or under the ceiling untouched, with no truncation metadata", () => {
    const result = boundPayload("short text", 100);
    expect(result).toEqual({ text: "short text", truncated: false, originalCharacters: 10, keptCharacters: 10 });
  });

  it("never exceeds the ceiling, notice included, and says how much was kept and dropped", () => {
    const text = Array.from({ length: 5_000 }, (_, index) => `- row "item ${index}"`).join("\n");
    const result = boundPayload(text, 2_000);

    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(2_000);
    expect(result.originalCharacters).toBe(text.length);
    expect(result.text).toContain(`[TRUNCATED: kept the first ${result.keptCharacters} of ${text.length} characters (payload ceiling 2000)`);
  });

  it("cuts on a line boundary so no line is left half-written", () => {
    const text = Array.from({ length: 200 }, (_, index) => `line-${index}`).join("\n");
    const result = boundPayload(text, 300);
    const keptBody = result.text.slice(0, result.keptCharacters);

    expect(text.startsWith(keptBody)).toBe(true);
    expect(text.charAt(result.keptCharacters)).toBe("\n");
  });

  it("hard-slices when the ceiling is too small to hold the notice", () => {
    const result = boundPayload("x".repeat(500), 20);
    expect(result.text).toHaveLength(20);
    expect(result.truncated).toBe(true);
  });
});
