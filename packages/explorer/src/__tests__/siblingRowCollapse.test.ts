import { describe, expect, it } from "vitest";
import { collapseSiblingRows } from "../siblingRowCollapse.js";

function tableSnapshot(rowCount: number): string {
  const rows = Array.from({ length: rowCount }, (_, index) =>
    [`    - row "person ${index} <TEXT>":`, `      - cell "<TEXT>"`, `      - cell "<TEXT>"`].join("\n"),
  );
  return ['- heading "People" [level=1]', "- table:", "  - rowgroup:", ...rows].join("\n");
}

describe("collapseSiblingRows", () => {
  it("leaves a short run of identical siblings untouched", () => {
    const snapshot = tableSnapshot(5);
    expect(collapseSiblingRows(snapshot)).toEqual({ text: snapshot, collapsedRowCount: 0 });
  });

  it("keeps the first 3 rows of a long run with their full subtrees and replaces the rest with a count", () => {
    const result = collapseSiblingRows(tableSnapshot(500));

    expect(result.collapsedRowCount).toBe(497);
    expect(result.text).toContain('row "person 0 <TEXT>"');
    expect(result.text).toContain('row "person 2 <TEXT>"');
    expect(result.text).not.toContain('row "person 3 <TEXT>"');
    expect(result.text).toContain("    - ...497 more rows");
    expect(result.text.split("\n").filter((line) => line.includes("cell"))).toHaveLength(6);
    expect(result.text.length).toBeLessThan(600);
  });

  it("does not collapse siblings whose child structure differs", () => {
    const lines = Array.from({ length: 10 }, (_, index) =>
      index % 2 === 0 ? `  - listitem "a ${index}":\n    - link "x"` : `  - listitem "b ${index}":\n    - link "x"\n    - button "y"`,
    );
    const snapshot = ["- list:", ...lines].join("\n");
    expect(collapseSiblingRows(snapshot).collapsedRowCount).toBe(0);
  });

  it("collapses each independent run separately and keeps headings between runs", () => {
    const run = (prefix: string): string[] => Array.from({ length: 8 }, (_, index) => `  - listitem "${prefix} ${index}"`);
    const snapshot = ["- list:", ...run("a"), '  - heading "divider"', ...run("b")].join("\n");
    const result = collapseSiblingRows(snapshot);

    expect(result.collapsedRowCount).toBe(10);
    expect(result.text).toContain('heading "divider"');
    expect(result.text.match(/\.\.\.5 more listitems/g)).toHaveLength(2);
  });

  it("collapses nested long runs inside kept rows too", () => {
    const innerItems = Array.from({ length: 20 }, (_, index) => `        - listitem "inner ${index}"`);
    const outerRows = Array.from({ length: 2 }, (_, index) => [`    - row "outer ${index}":`, "      - list:", ...innerItems].join("\n"));
    const result = collapseSiblingRows(["- table:", ...outerRows].join("\n"));

    expect(result.collapsedRowCount).toBe(34);
    expect(result.text).toContain("...17 more listitems");
  });

  it("returns empty text for an empty snapshot", () => {
    expect(collapseSiblingRows("")).toEqual({ text: "", collapsedRowCount: 0 });
  });
});
