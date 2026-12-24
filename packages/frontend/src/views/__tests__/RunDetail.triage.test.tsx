import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDetail } from "../RunDetail.js";
import { openRunTab } from "./openRunTab.js";
import { makeFinding, makeRunDetail, RUN_ID, stubRunFetch } from "./runDetailFixtures.js";

const FINDING_A = "11111111-1111-4111-8111-111111111111";
const FINDING_B = "22222222-2222-4222-8222-222222222222";
const FINDING_C = "33333333-3333-4333-8333-333333333333";
const FINDING_D = "44444444-4444-4444-8444-444444444444";

function renderRunDetail(detail: Record<string, unknown>) {
  const fetchMock = stubRunFetch(() => detail);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RunDetail runId={RUN_ID} />
    </QueryClientProvider>,
  );
  return fetchMock;
}

function findingCards(): HTMLElement[] {
  return within(screen.getByRole("list", { name: "Findings" })).getAllByRole("listitem");
}

function feedbackCalls(fetchMock: ReturnType<typeof vi.fn>): { findingId: string; verdict: string }[] {
  return (fetchMock.mock.calls as [string, RequestInit | undefined][]).flatMap(([url, init]) => {
    const match = /\/findings\/([^/]+)\/feedback/.exec(url);
    return match?.[1] && init?.body ? [{ findingId: match[1], verdict: (JSON.parse(init.body as string) as { verdict: string }).verdict }] : [];
  });
}

const MIXED_FINDINGS = [
  makeFinding(FINDING_A, {
    type: "SECURITY",
    severity: "HIGH",
    audit: { rule: "hsts-missing", summary: "HSTS is missing", origin: "https://dev.example" },
  }),
  makeFinding(FINDING_B, {
    type: "PERFORMANCE",
    severity: "LOW",
    status: "RECURRING",
    audit: { rule: "slow-request", summary: "A slow call", origin: "https://dev.example" },
  }),
  makeFinding(FINDING_C, { type: "CONSOLE_ERROR", severity: "MEDIUM", status: "RESOLVED" }),
  makeFinding(FINDING_D, { type: "HTTP_ERROR", severity: "HIGH", status: "DISMISSED" }),
];

describe("RunDetail — click and keyboard triage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("submits the verdict from a card's own Confirm, Intended and Dismiss buttons", async () => {
    const user = userEvent.setup();
    const fetchMock = renderRunDetail(makeRunDetail({ findings: [makeFinding(FINDING_A)] }));

    await user.click(await screen.findByRole("button", { name: "Confirm" }));
    await user.click(screen.getByRole("button", { name: "Intended" }));
    await user.click(screen.getByRole("button", { name: "Dismiss" }));

    await waitFor(() => expect(feedbackCalls(fetchMock)).toHaveLength(3));
    expect(feedbackCalls(fetchMock).map((call) => call.verdict)).toEqual(["confirmed_issue", "intended_behavior", "dismiss"]);
    expect(feedbackCalls(fetchMock).every((call) => call.findingId === FINDING_A)).toBe(true);
  });

  it("clicking a card makes it the active finding, so the keyboard shortcuts act on it", async () => {
    const user = userEvent.setup();
    const fetchMock = renderRunDetail(
      makeRunDetail({ findings: [makeFinding(FINDING_A, { reasoning: "first" }), makeFinding(FINDING_B, { reasoning: "second" })] }),
    );

    await screen.findByRole("list", { name: "Findings" });
    const cards = findingCards();
    expect(cards[0]).toHaveAttribute("aria-current", "true");
    await user.click(screen.getByText("second"));
    expect(cards[1]).toHaveAttribute("aria-current", "true");
    expect(cards[0]).not.toHaveAttribute("aria-current");

    await user.keyboard("3");

    await waitFor(() => expect(feedbackCalls(fetchMock)).toEqual([{ findingId: FINDING_B, verdict: "dismiss" }]));
  });

  it("keeps N and P working and moves the active marker", async () => {
    const user = userEvent.setup();
    renderRunDetail(makeRunDetail({ findings: [makeFinding(FINDING_A), makeFinding(FINDING_B)] }));

    await screen.findByRole("list", { name: "Findings" });
    const cards = findingCards();
    await user.keyboard("N");
    expect(cards[1]).toHaveAttribute("aria-current", "true");
    await user.keyboard("P");
    expect(cards[0]).toHaveAttribute("aria-current", "true");
  });

  it("ignores the triage shortcuts while another tab is showing", async () => {
    const user = userEvent.setup();
    const fetchMock = renderRunDetail(makeRunDetail({ findings: [makeFinding(FINDING_A)] }));
    await screen.findByRole("button", { name: "Dismiss" });

    await openRunTab("Replay");
    await user.keyboard("3");

    expect(feedbackCalls(fetchMock)).toEqual([]);
  });

  it("offers to undo a dismissal and sends the previous state back", async () => {
    const user = userEvent.setup();
    const fetchMock = renderRunDetail(makeRunDetail({ findings: [makeFinding(FINDING_A)] }));

    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));

    await waitFor(() => {
      const undoCall = (fetchMock.mock.calls as [string, RequestInit | undefined][]).find(([url]) => url.endsWith("/feedback/undo"));
      expect(JSON.parse(undoCall?.[1]?.body as string)).toEqual({ verdict: "dismiss", previousStatus: "NEW" });
    });
  });

  it("surfaces a failed triage instead of swallowing it", async () => {
    const user = userEvent.setup();
    const fetchMock = renderRunDetail(makeRunDetail({ findings: [makeFinding(FINDING_A)] }));
    const dismiss = await screen.findByRole("button", { name: "Dismiss" });
    fetchMock.mockReturnValueOnce(Promise.resolve(new Response(JSON.stringify({ error: "database is down" }), { status: 500 })));

    await user.click(dismiss);

    expect(await screen.findByRole("alert")).toHaveTextContent(/Failed to save triage/);
  });
});

describe("RunDetail — severity and status filters", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults the Status filter to Open, showing NEW and RECURRING findings only", async () => {
    renderRunDetail(makeRunDetail({ findings: MIXED_FINDINGS }));

    expect(await screen.findByText("HSTS is missing")).toBeInTheDocument();
    expect(screen.getByText("A slow call")).toBeInTheDocument();
    expect(screen.queryByText("Console error")).not.toBeInTheDocument();
    expect(screen.queryByText("HTTP error")).not.toBeInTheDocument();

    const status = screen.getByRole("group", { name: "Filter findings by status" });
    expect(within(status).getByRole("button", { name: "Open (2)" })).toHaveAttribute("aria-pressed", "true");
    expect(within(status).getByRole("button", { name: "Dismissed (1)" })).toHaveAttribute("aria-pressed", "false");
    expect(within(status).getByRole("button", { name: "Resolved (1)" })).toBeInTheDocument();
    expect(within(status).getByRole("button", { name: "All statuses (4)" })).toBeInTheDocument();
  });

  it("switches status to show dismissed, resolved or everything", async () => {
    const user = userEvent.setup();
    renderRunDetail(makeRunDetail({ findings: MIXED_FINDINGS }));
    const status = await screen.findByRole("group", { name: "Filter findings by status" });

    await user.click(within(status).getByRole("button", { name: "Dismissed (1)" }));
    expect(screen.getByText("HTTP error")).toBeInTheDocument();
    expect(screen.queryByText("HSTS is missing")).not.toBeInTheDocument();

    await user.click(within(status).getByRole("button", { name: "Resolved (1)" }));
    expect(screen.getByText("Console error")).toBeInTheDocument();

    await user.click(within(status).getByRole("button", { name: "All statuses (4)" }));
    expect(findingCards()).toHaveLength(4);
  });

  it("filters by severity, with counts that respect the other filters and no empty severities offered", async () => {
    const user = userEvent.setup();
    renderRunDetail(makeRunDetail({ findings: MIXED_FINDINGS }));
    const severity = await screen.findByRole("group", { name: "Filter findings by severity" });

    expect(within(severity).getByRole("button", { name: "Any severity (2)" })).toHaveAttribute("aria-pressed", "true");
    expect(within(severity).getByRole("button", { name: "High (1)" })).toBeInTheDocument();
    expect(within(severity).getByRole("button", { name: "Low (1)" })).toBeInTheDocument();
    expect(within(severity).queryByRole("button", { name: /Medium/ })).not.toBeInTheDocument();
    expect(within(severity).queryByRole("button", { name: /Critical/ })).not.toBeInTheDocument();

    await user.click(within(severity).getByRole("button", { name: "High (1)" }));

    expect(screen.getByText("HSTS is missing")).toBeInTheDocument();
    expect(screen.queryByText("A slow call")).not.toBeInTheDocument();
  });

  it("combines severity, status and category and says so when nothing matches", async () => {
    const user = userEvent.setup();
    renderRunDetail(makeRunDetail({ findings: MIXED_FINDINGS }));

    await user.click(await screen.findByRole("button", { name: "All statuses (4)" }));
    await user.click(screen.getByRole("button", { name: "High (2)" }));
    expect(findingCards()).toHaveLength(2);

    await user.click(within(screen.getByRole("group", { name: "Filter findings by category" })).getByRole("button", { name: "Performance (0)" }));
    expect(screen.getByText("No findings match these filters.")).toBeInTheDocument();
  });

  it("resets to Open when a different run is shown", async () => {
    const user = userEvent.setup();
    stubRunFetch(() => makeRunDetail({ findings: MIXED_FINDINGS }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <RunDetail runId={RUN_ID} />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole("button", { name: "All statuses (4)" }));
    rerender(
      <QueryClientProvider client={queryClient}>
        <RunDetail runId="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: "Open (2)" })).toHaveAttribute("aria-pressed", "true"));
  });
});
