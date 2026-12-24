import { describe, expect, it } from "vitest";
import { readPositiveInteger, readPositiveNumber } from "../environmentNumbers.js";

describe("numeric environment variables", () => {
  it("uses the fallback when unset or blank", () => {
    expect(readPositiveInteger({}, "MAX_STEPS", 200)).toBe(200);
    expect(readPositiveNumber({ MAX_USD_PER_RUN: " " }, "MAX_USD_PER_RUN", 1)).toBe(1);
  });

  it.each(["abc", "500MB", "0", "-1", "Infinity", "NaN", "1e3", "0x10"])("rejects %s", (raw) => {
    expect(() => readPositiveNumber({ SCREENSHOT_STORAGE_CAP_MB: raw }, "SCREENSHOT_STORAGE_CAP_MB", 500)).toThrow(/SCREENSHOT_STORAGE_CAP_MB/);
  });

  it("rejects a fraction where an integer is required", () => {
    expect(() => readPositiveInteger({ MAX_CONCURRENT_RUNS: "1.5" }, "MAX_CONCURRENT_RUNS", 3)).toThrow(/positive integer/);
  });
});
