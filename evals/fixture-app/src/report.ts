import type { EvaluationReport } from "./types.js";

const HEADERS = ["mutation", "journey", "stopped at", "changed screens", "as expected"];

export function formatTable(report: EvaluationReport): string {
  const rows = report.scenarios.map((scenario) => [
    scenario.mutation,
    scenario.journey,
    scenario.stoppedAt ?? "-",
    scenario.changedScreens.join(", ") || "-",
    scenario.asExpected ? "yes" : "NO",
  ]);
  const widths = HEADERS.map((header, column) => Math.max(header.length, ...rows.map((row) => row[column]?.length ?? 0)));
  const line = (cells: readonly string[]) =>
    cells
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join("  ")
      .trimEnd();
  const rule = widths.map((width) => "-".repeat(width));
  return [line(HEADERS), line(rule), ...rows.map(line), "", report.passed ? "PASSED" : "FAILED"].join("\n");
}
