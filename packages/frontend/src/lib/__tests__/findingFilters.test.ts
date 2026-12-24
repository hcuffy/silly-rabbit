import type { Finding } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { countFilterOptions, DEFAULT_FINDING_FILTERS, filterFindings, isOpenFinding } from "../findingFilters.js";

function finding(id: string, overrides: Partial<Finding>): Finding {
  return {
    id,
    runId: "run-1",
    screenId: "screen-1",
    type: "OTHER",
    evidence: {},
    dedupKey: id,
    status: "NEW",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

const FINDINGS = [
  finding("a", { type: "SECURITY", severity: "HIGH", status: "NEW" }),
  finding("b", { type: "PERFORMANCE", severity: "LOW", status: "RECURRING" }),
  finding("c", { type: "OTHER", severity: "HIGH", status: "RESOLVED" }),
  finding("d", { type: "OTHER", status: "DISMISSED" }),
];

const ids = (found: Finding[]): string[] => found.map((entry) => entry.id);

describe("finding filters", () => {
  it("defaults to open findings across every category and severity", () => {
    expect(DEFAULT_FINDING_FILTERS).toEqual({ category: "ALL", severity: "ALL", status: "OPEN" });
    expect(ids(filterFindings(FINDINGS, DEFAULT_FINDING_FILTERS))).toEqual(["a", "b"]);
  });

  it("treats NEW and RECURRING as open", () => {
    expect(FINDINGS.map(isOpenFinding)).toEqual([true, true, false, false]);
  });

  it.each([
    ["DISMISSED", ["d"]],
    ["RESOLVED", ["c"]],
    ["ALL", ["a", "b", "c", "d"]],
  ] as const)("status %s", (status, expected) => {
    expect(ids(filterFindings(FINDINGS, { ...DEFAULT_FINDING_FILTERS, status }))).toEqual(expected);
  });

  it("combines severity with category and status", () => {
    expect(ids(filterFindings(FINDINGS, { category: "ALL", severity: "HIGH", status: "ALL" }))).toEqual(["a", "c"]);
    expect(ids(filterFindings(FINDINGS, { category: "SECURITY", severity: "HIGH", status: "ALL" }))).toEqual(["a"]);
    expect(ids(filterFindings(FINDINGS, { category: "SECURITY", severity: "LOW", status: "ALL" }))).toEqual([]);
  });

  it("counts each option as if it were selected, holding the other filters", () => {
    expect(countFilterOptions(FINDINGS, DEFAULT_FINDING_FILTERS, "status")).toEqual([
      { value: "OPEN", count: 2 },
      { value: "DISMISSED", count: 1 },
      { value: "RESOLVED", count: 1 },
      { value: "ALL", count: 4 },
    ]);
    const highOnly = countFilterOptions(FINDINGS, { ...DEFAULT_FINDING_FILTERS, severity: "HIGH" }, "status");
    expect(highOnly.find((option) => option.value === "OPEN")?.count).toBe(1);
  });
});
