import type { Finding } from "@silly-rabbit/shared";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { DEFAULT_FINDING_FILTERS, filterFindings, type FindingFilters } from "../../lib/findingFilters.js";
import { FindingFilterBar } from "../FindingFilterBar.js";

function makeFinding(id: string, overrides: Partial<Finding> = {}): Finding {
  return {
    id,
    runId: "run-1",
    screenId: "screen-1",
    type: "STATE_DIVERGENCE",
    severity: "HIGH",
    evidence: {},
    dedupKey: id,
    status: "NEW",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

const FINDINGS = [
  makeFinding("high-security", { type: "SECURITY" }),
  makeFinding("low-security", { type: "SECURITY", severity: "LOW" }),
  makeFinding("slow-page", { type: "PERFORMANCE", severity: "LOW" }),
  makeFinding("dismissed-security", { type: "SECURITY", status: "DISMISSED" }),
];

function Harness() {
  const [filters, setFilters] = useState<FindingFilters>(DEFAULT_FINDING_FILTERS);
  return (
    <>
      <FindingFilterBar findings={FINDINGS} filters={filters} onChange={setFilters} />
      <ul aria-label="visible">
        {filterFindings(FINDINGS, filters).map((finding) => (
          <li key={finding.id}>{finding.id}</li>
        ))}
      </ul>
    </>
  );
}

function visibleIds(): (string | null)[] {
  return within(screen.getByRole("list", { name: "visible" }))
    .queryAllByRole("listitem")
    .map((item) => item.textContent);
}

function pill(group: string, name: RegExp): HTMLElement {
  return within(screen.getByRole("group", { name: `Filter findings by ${group}` })).getByRole("button", { name });
}

describe("FindingFilterBar", () => {
  it("combines status, severity and category and announces how many findings are left", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole("status")).toHaveTextContent("Showing 3 of 4 findings");

    await user.click(pill("category", /^Security/));
    await user.click(pill("severity", /^Low/));

    expect(visibleIds()).toEqual(["low-security"]);
    expect(screen.getByRole("status")).toHaveTextContent("Showing 1 of 4 findings");
  });

  it("announces an empty result and offers one control that restores the defaults", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(pill("category", /^Performance/));
    await user.click(pill("status", /^Dismissed/));

    expect(visibleIds()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("Showing 0 of 4 findings");

    await user.click(screen.getByRole("button", { name: "Reset filters" }));

    expect(visibleIds()).toEqual(["high-security", "low-security", "slow-page"]);
    expect(pill("status", /^Open/)).toHaveAttribute("aria-pressed", "true");
    expect(pill("category", /^All/)).toHaveAttribute("aria-pressed", "true");
  });

  it("can be filtered and reset with the keyboard without losing focus", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const reset = screen.getByRole("button", { name: "Reset filters" });
    expect(reset).toHaveAttribute("aria-disabled", "true");

    await user.tab();
    expect(pill("status", /^Open/)).toHaveFocus();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(visibleIds()).toEqual(["dismissed-security"]);
    expect(reset).toHaveAttribute("aria-disabled", "false");

    reset.focus();
    await user.keyboard(" ");

    expect(reset).toHaveFocus();
    expect(reset).toHaveAttribute("aria-disabled", "true");
    expect(visibleIds()).toHaveLength(3);
  });
});
