import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { RunHistory } from "../RunHistory.js";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function makeRun(id: string, charter: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    charter,
    mode: "smoke",
    targetBaseUrl: "https://dev.example",
    status: "COMPLETED",
    startedAt: "2026-03-02T12:00:00.000Z",
    stepsUsed: 1,
    llmCallsUsed: 0,
    costUsd: 0,
    ...overrides,
  };
}

const RUNS = [
  makeRun("9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d", "checkout flow"),
  makeRun("1a2b3c4d-3b7d-4bad-9bdd-2b0d7b3dcb6d", "login flow", { status: "FAILED" }),
  makeRun("2a2b3c4d-3b7d-4bad-9bdd-2b0d7b3dcb6d", "profile page", {
    targetBaseUrl: "https://shop.example",
    startedAt: "2026-02-20T12:00:00.000Z",
  }),
];

function renderHistory(total = RUNS.length) {
  const fetchRuns = vi.fn((input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.includes("/cycles")) {
      return Promise.resolve(jsonResponse([]));
    }
    return Promise.resolve(jsonResponse({ runs: url.includes("offset=25") ? [RUNS[1]] : RUNS, total }));
  });
  vi.stubGlobal("fetch", fetchRuns);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <RunHistory />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function shownCharters(): string[] {
  return RUNS.map((run) => run.charter).filter((charter) => screen.queryByRole("cell", { name: charter }) !== null);
}

const search = () => screen.getByRole("searchbox", { name: "Search target or charter" });
const status = () => screen.getByRole("combobox", { name: "Status" });
const dayHeaders = () => document.querySelectorAll(".run-history__day-header").length;

describe("RunHistory — search and status filter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("matches charter or target text without regard to case and keeps day grouping and run numbers", async () => {
    const user = userEvent.setup();
    renderHistory();
    await screen.findByRole("cell", { name: "checkout flow" });
    expect(dayHeaders()).toBe(2);

    await user.type(search(), "SHOP.example");

    expect(shownCharters()).toEqual(["profile page"]);
    expect(dayHeaders()).toBe(1);
    expect(screen.getByText("Run #3")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 1 of 3 runs on this page");
  });

  it("combines status with text and offers to clear an empty result", async () => {
    const user = userEvent.setup();
    renderHistory();
    await screen.findByRole("cell", { name: "checkout flow" });

    await user.selectOptions(status(), "FAILED");
    expect(shownCharters()).toEqual(["login flow"]);
    await user.type(search(), "checkout");

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText("No runs on this page match these filters.")).toBeInTheDocument();

    screen.getByRole("button", { name: "Clear filters" }).focus();
    await user.keyboard("{Enter}");

    expect(shownCharters()).toHaveLength(3);
    expect(search()).toHaveValue("");
    expect(status()).toHaveValue("ALL");
  });

  it("keeps pagination and the filters when moving to another page", async () => {
    const user = userEvent.setup();
    renderHistory(26);
    await screen.findByRole("cell", { name: "checkout flow" });
    await user.type(search(), "flow");
    expect(screen.getByText("1–3 of 26")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("26–26 of 26")).toBeInTheDocument();
    expect(search()).toHaveValue("flow");
    expect(shownCharters()).toEqual(["login flow"]);
  });
});
