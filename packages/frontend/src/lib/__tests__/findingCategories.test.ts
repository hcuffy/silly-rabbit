import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { countFindingsByCategory, filterFindingsByCategory } from "../findingCategories.js";

function finding(type: Finding["type"], id: string): Finding {
  return {
    id,
    runId: "run-1",
    screenId: "screen-1",
    type,
    evidence: {},
    dedupKey: id,
    status: "NEW",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  };
}

const FINDINGS = [
  finding("SECURITY", "a"),
  finding("SECURITY", "b"),
  finding("PERFORMANCE", "c"),
  finding("CONSOLE_ERROR", "d"),
  finding("HTTP_ERROR", "e"),
];

describe("finding categories", () => {
  it("counts security, performance and every other type", () => {
    expect(countFindingsByCategory(FINDINGS)).toEqual({ ALL: 5, SECURITY: 2, PERFORMANCE: 1, OTHER: 2 });
  });

  it("filters to one category and returns everything for ALL", () => {
    expect(filterFindingsByCategory(FINDINGS, "SECURITY").map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(filterFindingsByCategory(FINDINGS, "PERFORMANCE").map((entry) => entry.id)).toEqual(["c"]);
    expect(filterFindingsByCategory(FINDINGS, "OTHER").map((entry) => entry.id)).toEqual(["d", "e"]);
    expect(filterFindingsByCategory(FINDINGS, "ALL")).toHaveLength(5);
  });
});
