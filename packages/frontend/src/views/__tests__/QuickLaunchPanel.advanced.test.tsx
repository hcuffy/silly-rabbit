import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuickLaunchPanel } from "../QuickLaunchPanel.js";
import { openAdvanced } from "./openAdvanced.js";

const CYCLE_ID = "55555555-5555-4555-8555-555555555555";
const STALE_CYCLE_ID = "66666666-6666-4666-8666-666666666666";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubFetch() {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return Promise.resolve(jsonResponse({ runId: "run-5", status: "PENDING" }, 202));
    }
    if (url.endsWith("/providers/status")) {
      return Promise.resolve(
        jsonResponse({
          providers: [],
          configuredProviderIds: ["anthropic"],
          availableTiers: ["fast"],
          recommendedDefault: null,
          videoJudgeReady: false,
        }),
      );
    }
    if (url.includes("/cycles")) {
      return Promise.resolve(
        jsonResponse([
          {
            id: CYCLE_ID,
            name: "Release 3.22",
            kind: "release",
            status: "active",
            isDefault: false,
            runCounter: 1,
            sessionReplayRunCounter: 0,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ]),
      );
    }
    return Promise.resolve(jsonResponse(url.endsWith("/auth-profiles") ? { names: [] } : []));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPanel() {
  const onCreated = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <QuickLaunchPanel onCreated={onCreated} />
    </QueryClientProvider>,
  );
  return onCreated;
}

function postedBody(fetchMock: ReturnType<typeof stubFetch>): unknown {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
  return JSON.parse(typeof call?.[1]?.body === "string" ? call[1].body : "{}");
}

function toggle(): HTMLElement {
  return screen.getByRole("button", { name: "Advanced options" });
}

describe("QuickLaunchPanel — Advanced options drawer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("toggles the drawer and shows no override summary for defaults", async () => {
    stubFetch();
    renderPanel();

    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Active advanced options" })).not.toBeInTheDocument();

    await userEvent.click(toggle());

    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Run mode")).toBeVisible();
  });

  it("summarizes the active overrides while collapsed and submits all of them", async () => {
    const fetchMock = stubFetch();
    const onCreated = renderPanel();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Target URL/), "https://app.example.com");
    openAdvanced("agent");
    await user.type(screen.getByLabelText("Charter"), "open the locations list");
    await user.selectOptions(screen.getByLabelText("AI provider"), "anthropic");
    await user.click(screen.getByLabelText("Record a video of the run"));
    await screen.findByRole("option", { name: "Release 3.22" });
    await user.selectOptions(screen.getByLabelText("Cycle"), CYCLE_ID);
    await user.click(toggle());

    const overrides = within(screen.getByRole("list", { name: "Active advanced options" })).getAllByRole("listitem");
    expect(overrides.map((override) => override.textContent)).toEqual([
      "Mode: Agent",
      "Goal set",
      "Provider: Anthropic (API key)",
      "Video off",
      "Cycle: Release 3.22",
    ]);

    await user.click(screen.getByRole("button", { name: "Start audit" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("run-5"));
    expect(postedBody(fetchMock)).toEqual({
      mode: "agent",
      charter: "open the locations list",
      targetBaseUrl: "https://app.example.com",
      pillars: ["uiux", "security", "features", "performance"],
      recordVideo: false,
      cycleId: CYCLE_ID,
      routing: "anthropic",
    });
  });

  it("applies the video toggle and remembered cycle to an automatic run", async () => {
    window.localStorage.setItem("silly-rabbit:last-used-cycle-id", CYCLE_ID);
    const fetchMock = stubFetch();
    renderPanel();
    expect(await screen.findByText("Cycle: Release 3.22")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^Target URL/), "https://app.example.com");
    openAdvanced();
    await userEvent.click(screen.getByLabelText("Record a video of the run"));
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    await waitFor(() => expect(postedBody(fetchMock)).toMatchObject({ mode: "smoke", recordVideo: false, cycleId: CYCLE_ID }));
  });

  it("never sends a remembered cycle that is no longer active", async () => {
    window.localStorage.setItem("silly-rabbit:last-used-cycle-id", STALE_CYCLE_ID);
    const fetchMock = stubFetch();
    const onCreated = renderPanel();
    openAdvanced();
    await screen.findByRole("option", { name: "Release 3.22" });
    await userEvent.type(screen.getByLabelText(/^Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(postedBody(fetchMock)).not.toHaveProperty("cycleId");
  });

  it("keeps no cycle across a remount once the user picks it and launches", async () => {
    window.localStorage.setItem("silly-rabbit:last-used-cycle-id", CYCLE_ID);
    const fetchMock = stubFetch();
    const firstLaunch = renderPanel();
    openAdvanced();
    await screen.findByRole("option", { name: "Release 3.22" });
    await userEvent.selectOptions(screen.getByLabelText("Cycle"), "");
    await userEvent.type(screen.getByLabelText(/^Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));
    await waitFor(() => expect(firstLaunch).toHaveBeenCalled());
    cleanup();
    fetchMock.mockClear();

    const secondLaunch = renderPanel();
    openAdvanced();
    await screen.findByRole("option", { name: "Release 3.22" });
    await userEvent.type(screen.getByLabelText(/^Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    await waitFor(() => expect(secondLaunch).toHaveBeenCalled());
    expect(postedBody(fetchMock)).not.toHaveProperty("cycleId");
  });

  it("drops the goal chip when Automatic mode will not send the goal", async () => {
    stubFetch();
    renderPanel();
    openAdvanced();
    await userEvent.type(screen.getByLabelText("Test goal (optional)"), "open the locations list");
    await userEvent.click(toggle());
    expect(screen.getByText("Goal set")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("checkbox", { name: "Features" }));

    expect(screen.queryByText("Goal set")).not.toBeInTheDocument();
  });

  it("clears a field error when the run mode changes or the field is edited", async () => {
    stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/^Target URL/), "https://app.example.com");
    openAdvanced("charter");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));
    expect(screen.getByText("Charter is required.")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Run mode"), "auto");
    expect(screen.queryByText("Charter is required.")).not.toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Run mode"), "agent");
    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));
    await userEvent.type(screen.getByLabelText("Charter"), "o");
    expect(screen.queryByText("Charter is required.")).not.toBeInTheDocument();
  });

  it("reopens the drawer and focuses the hidden field that fails validation", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/^Target URL/), "https://app.example.com");
    openAdvanced("charter");
    await userEvent.click(toggle());

    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));

    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Charter")).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("Charter is required.");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("hides controls the explorer cannot honor", () => {
    stubFetch();
    renderPanel();
    openAdvanced("explorer");

    for (const label of ["Saved login", "AI provider", "Record a video of the run", "Target profile"]) {
      expect(screen.getByLabelText(label)).not.toBeVisible();
    }
    expect(screen.queryByRole("checkbox", { name: "Security" })).not.toBeInTheDocument();
  });
});
