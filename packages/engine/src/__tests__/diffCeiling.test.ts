import { describe, expect, it } from "vitest";
import { buildAriaDiff } from "../ariaDiff.js";
import { boundDiffPayload } from "../diffCeiling.js";

function lines(prefix: string, count: number, label: string): string {
  return Array.from({ length: count }, (_, index) => `${prefix}- text "${label} ${index}"`).join("\n");
}

describe("boundDiffPayload", () => {
  it("returns a diff under the ceiling untouched", () => {
    const result = boundDiffPayload('-- button "Save"\n+- button "Submit"', 1_000);
    expect(result.truncated).toBe(false);
    expect(result.text).toBe('-- button "Save"\n+- button "Submit"');
  });

  it("keeps both removed and added lines when a full-replacement diff (all removals first) exceeds the ceiling", () => {
    const baseline = Array.from({ length: 3_000 }, (_, index) => `- text "old ${index}"`).join("\n");
    const current = Array.from({ length: 3_000 }, (_, index) => `- text "new ${index}"`).join("\n");
    const diff = buildAriaDiff(baseline, current);

    const bounded = boundDiffPayload(diff.text, 24_000);

    expect(bounded.truncated).toBe(true);
    expect(bounded.text.length).toBeLessThanOrEqual(24_000);
    const keptLines = bounded.text.split("\n");
    const removed = keptLines.filter((line) => line.startsWith("-"));
    const added = keptLines.filter((line) => line.startsWith("+"));
    expect(removed.length).toBeGreaterThan(100);
    expect(added.length).toBeGreaterThan(100);
    expect(Math.abs(removed.length - added.length)).toBeLessThanOrEqual(1);
    expect(bounded.text).toContain('+- text "new 0"');
    expect(bounded.text).toContain("[TRUNCATED: payload ceiling 24000 characters");
  });

  it("gives a small side everything it needs and the large side the rest, instead of a fixed 50/50", () => {
    const removed = lines("-", 5_000, "gone");
    const added = lines("+", 10, "fresh");
    const bounded = boundDiffPayload(`${removed}\n${added}`, 4_000);

    expect(bounded.text.length).toBeLessThanOrEqual(4_000);
    expect(bounded.keptLinesByCategory.added).toBe(10);
    expect(bounded.keptLinesByCategory.removed).toBeGreaterThan(50);
  });

  it("never exceeds the ceiling, notice included", () => {
    for (const ceiling of [500, 1_000, 7_777, 24_000]) {
      const bounded = boundDiffPayload(`${lines("-", 4_000, "a")}\n${lines("+", 4_000, "b")}\n${lines(" ", 500, "c")}`, ceiling);
      expect(bounded.text.length).toBeLessThanOrEqual(ceiling);
    }
  });

  it("reports kept and total counts per category in the notice", () => {
    const bounded = boundDiffPayload(`${lines("-", 1_000, "a")}\n${lines("+", 1_000, "b")}`, 5_000);
    expect(bounded.totalLinesByCategory).toMatchObject({ removed: 1_000, added: 1_000 });
    expect(bounded.text).toContain(`kept ${bounded.keptLinesByCategory.removed} of 1000 removed lines`);
    expect(bounded.text).toContain(`${bounded.keptLinesByCategory.added} of 1000 added lines`);
  });

  it("hard-slices when the ceiling is too small to hold the notice", () => {
    const bounded = boundDiffPayload(`${lines("-", 100, "a")}\n${lines("+", 100, "b")}`, 50);
    expect(bounded.text.length).toBeLessThanOrEqual(50);
    expect(bounded.truncated).toBe(true);
  });
});
