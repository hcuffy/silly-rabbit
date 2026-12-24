import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomePage } from "../HomePage.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const READY_STATUS = {
  providers: [],
  configuredProviderIds: ["anthropic"],
  availableTiers: ["fast"],
  recommendedDefault: { providerId: "anthropic", model: "claude-haiku-4-5", tier: "fast" },
  videoJudgeReady: false,
};

function stubFetch() {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.endsWith("/providers/status")) {
      return Promise.resolve(jsonResponse(READY_STATUS));
    }
    if (url.endsWith("/auth-profiles")) {
      return Promise.resolve(jsonResponse({ names: [] }));
    }
    if (url.endsWith("/runs") && init?.method === "POST") {
      return Promise.resolve(jsonResponse({ runId: "run-1", status: "PENDING" }, 202));
    }
    return Promise.resolve(jsonResponse([]));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderHome() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/runs/:id" element={<p>navigated to the new run</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("HomePage — quick launch first", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("leads with the quick-launch hero as the one primary action", () => {
    stubFetch();
    const { container } = renderHome();

    const hero = screen.getByRole("form", { name: "Quick launch" });
    expect(container.querySelector(".home-page")?.firstElementChild).toBe(hero);
    expect(within(hero).getByRole("button", { name: "Start audit" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^(Start audit|Run|Run explorer)$/ })).toHaveLength(1);
  });

  it("keeps the legacy charter and explorer forms out of the way in a collapsed Advanced runs section", () => {
    stubFetch();
    const { container } = renderHome();

    const advanced = container.querySelector("details.advanced-runs");
    expect(advanced).not.toBeNull();
    expect(advanced).not.toHaveAttribute("open");
    expect(within(advanced as HTMLElement).getByText("Advanced runs")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "New run" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "New explorer run" })).not.toBeInTheDocument();
  });

  it("reveals Charter and Explorer tabs once opened, with Charter first, and switches between them", async () => {
    stubFetch();
    const user = userEvent.setup();
    renderHome();

    await user.click(screen.getByText("Advanced runs"));

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Charter", "Explorer"]);
    expect(screen.getByRole("tab", { name: "Charter" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "New run" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "New explorer run" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Explorer" }));

    expect(screen.getByRole("tab", { name: "Explorer" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "New explorer run" })).toBeVisible();
  });

  it("no longer tells the explorer user to look at a form 'above'", () => {
    stubFetch();
    const { container } = renderHome();

    expect(container.textContent).not.toMatch(/Charter above/);
    expect(container.textContent).not.toMatch(/start one above/);
  });

  it("starts an audit and navigates to the new run", async () => {
    const fetchMock = stubFetch();
    renderHome();

    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    expect(await screen.findByText("navigated to the new run")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
  });
});
