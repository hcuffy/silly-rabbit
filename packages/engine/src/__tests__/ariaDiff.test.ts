import { describe, expect, it } from "vitest";
import { buildAriaDiff } from "../ariaDiff.js";
import { boundPayload } from "../payloadCeiling.js";

function tableSnapshot(rowCount: number, cellOverrides: Record<number, string> = {}): string {
  const rows = Array.from({ length: rowCount }, (_, index) =>
    [`      - row "row ${index}":`, `        - cell "${cellOverrides[index] ?? `value ${index}`}"`, `        - cell "action ${index}"`].join("\n"),
  );
  return ["- main:", '  - heading "Inventory" [level=1]', "  - table:", "    - rowgroup:", ...rows].join("\n");
}

describe("buildAriaDiff", () => {
  it("reports identical trees as identical with an empty diff", () => {
    const snapshot = '- heading "Locations" [level=1]\n- button "Save"';
    expect(buildAriaDiff(snapshot, snapshot)).toEqual({ text: "", addedLines: 0, removedLines: 0, identical: true });
  });

  it("marks removed and added lines and keeps the neighboring line as context", () => {
    const diff = buildAriaDiff('- heading "A"\n- button "Save"\n- link "Home"', '- heading "A"\n- button "Submit"\n- link "Home"');

    expect(diff.identical).toBe(false);
    expect(diff.removedLines).toBe(1);
    expect(diff.addedLines).toBe(1);
    expect(diff.text).toContain('-- button "Save"');
    expect(diff.text).toContain('+- button "Submit"');
    expect(diff.text).toContain(' - heading "A"');
  });

  it("includes the ancestor chain of a deep change even when the ancestors are far above it", () => {
    const filler = Array.from({ length: 30 }, (_, index) => `      - listitem "filler ${index}"`).join("\n");
    const baseline = ["- main:", '  - navigation "Primary":', "    - list:", filler, '      - link "Old label"'].join("\n");
    const current = ["- main:", '  - navigation "Primary":', "    - list:", filler, '      - link "New label"'].join("\n");
    const diff = buildAriaDiff(baseline, current);

    expect(diff.text).toContain(" - main:");
    expect(diff.text).toContain('   - navigation "Primary":');
    expect(diff.text).toContain("     - list:");
    expect(diff.text).toMatch(/@@ \d+ unchanged lines omitted @@/);
    expect(diff.text).not.toContain('filler 3"');
  });

  it("keeps a large table diff tiny when one cell changes", () => {
    const baseline = tableSnapshot(2_000);
    const current = tableSnapshot(2_000, { 1_234: "CHANGED" });
    const diff = buildAriaDiff(baseline, current);

    expect(diff.removedLines).toBe(1);
    expect(diff.addedLines).toBe(1);
    expect(diff.text).toContain('+        - cell "CHANGED"');
    expect(diff.text).toContain('-        - cell "value 1234"');
    expect(diff.text).toContain("  - table:");
    expect(diff.text.length).toBeLessThan(1_000);
    expect(diff.text.length).toBeLessThan(baseline.length / 100);
  });

  it("keeps scattered edits across a large table bounded and accurate", () => {
    const overrides: Record<number, string> = {};
    for (let index = 0; index < 2_000; index += 100) {
      overrides[index] = `edited ${index}`;
    }
    const diff = buildAriaDiff(tableSnapshot(2_000), tableSnapshot(2_000, overrides));

    expect(diff.removedLines).toBe(20);
    expect(diff.addedLines).toBe(20);
    expect(diff.text.length).toBeLessThan(10_000);
  });

  it("handles an inserted block and a removed block", () => {
    const baseline = ["- list:", '  - listitem "a"', '  - listitem "b"'].join("\n");
    const current = ["- list:", '  - listitem "a"', '  - listitem "new 1"', '  - listitem "new 2"', '  - listitem "b"'].join("\n");

    const inserted = buildAriaDiff(baseline, current);
    expect(inserted.addedLines).toBe(2);
    expect(inserted.removedLines).toBe(0);

    const removed = buildAriaDiff(current, baseline);
    expect(removed.addedLines).toBe(0);
    expect(removed.removedLines).toBe(2);
  });

  it("falls back to a full replacement when the edit distance is too large, still bounded by the payload ceiling", () => {
    const baseline = Array.from({ length: 3_000 }, (_, index) => `- text "old ${index}"`).join("\n");
    const current = Array.from({ length: 3_000 }, (_, index) => `- text "new ${index}"`).join("\n");
    const diff = buildAriaDiff(baseline, current);

    expect(diff.removedLines).toBe(3_000);
    expect(diff.addedLines).toBe(3_000);
    const bounded = boundPayload(diff.text, 24_000);
    expect(bounded.truncated).toBe(true);
    expect(bounded.text.length).toBeLessThanOrEqual(24_000);
  });

  it("treats an empty baseline as all additions", () => {
    const diff = buildAriaDiff("", '- heading "New"');
    expect(diff.addedLines).toBe(1);
    expect(diff.removedLines).toBe(0);
  });
});
