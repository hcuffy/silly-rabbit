import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDetail } from "../RunDetail.js";
import { makeFinding, makeRunDetail, RUN_ID, stubRunFetch } from "./runDetailFixtures.js";

const FINDING_A = "11111111-1111-4111-8111-111111111111";

function renderRunDetail(detail: () => Record<string, unknown>) {
  stubRunFetch(detail);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RunDetail runId={RUN_ID} />
    </QueryClientProvider>,
  );
}

const STEPS = [
  { index: 0, url: "https://dev.example/app", title: "Home", observedAt: "2026-01-01T00:00:02.000Z", consoleErrorCount: 0, httpErrorCount: 0 },
];

describe("RunDetail — hierarchy and tabs", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens on Replay while the run is live, with the video and step timeline side by side and no Findings content", async () => {
    renderRunDetail(() => makeRunDetail({ status: "RUNNING", hasVideo: true, steps: STEPS, findings: [makeFinding(FINDING_A)] }));

    expect(await screen.findByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Findings" })).toHaveAttribute("aria-selected", "false");
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByLabelText("Run video")).toBeInTheDocument();
    expect(within(panel).getByRole("region", { name: "Step timeline" })).toBeInTheDocument();
    expect(panel.querySelector(".run-replay")).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "Findings" })).not.toBeInTheDocument();
  });

  it("opens on Findings once the run has finished, with no replay content", async () => {
    renderRunDetail(() => makeRunDetail({ status: "COMPLETED", hasVideo: true, steps: STEPS, findings: [makeFinding(FINDING_A)] }));

    expect(await screen.findByRole("tab", { name: "Findings" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("Behavior check failed")).toBeInTheDocument();
    expect(screen.queryByLabelText("Run video")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Step timeline" })).not.toBeInTheDocument();
  });

  it.each(["FAILED", "CANCELLED"])("treats a %s run as finished and opens on Findings", async (status) => {
    renderRunDetail(() => makeRunDetail({ status }));

    expect(await screen.findByRole("tab", { name: "Findings" })).toHaveAttribute("aria-selected", "true");
  });

  it("follows the run from Replay to Findings when it finishes, until the user picks a tab themselves", async () => {
    let status = "RUNNING";
    renderRunDetail(() => makeRunDetail({ status }));

    expect(await screen.findByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
    status = "COMPLETED";

    expect(await screen.findByRole("tab", { name: "Findings", selected: true }, { timeout: 4000 })).toBeInTheDocument();
  }, 10_000);

  it("keeps the user's own tab choice when the run finishes", async () => {
    let status = "RUNNING";
    const user = userEvent.setup();
    renderRunDetail(() => makeRunDetail({ status }));

    await user.click(await screen.findByRole("tab", { name: "Details" }));
    status = "COMPLETED";

    expect(await screen.findByText("COMPLETED", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
  }, 10_000);

  it("shows Export Markdown and Export JSON only after the run has finished", async () => {
    let status = "RUNNING";
    renderRunDetail(() => makeRunDetail({ status }));

    await screen.findByRole("tab", { name: "Replay" });
    expect(screen.queryByRole("button", { name: "Export Markdown" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export JSON" })).not.toBeInTheDocument();
    status = "COMPLETED";

    expect(await screen.findByRole("button", { name: "Export Markdown" }, { timeout: 4000 })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Export JSON" })).toBeEnabled();
  }, 10_000);

  it("titles the run by its target hostname and shows compact Steps, LLM calls, Cost and Open findings meters", async () => {
    renderRunDetail(() =>
      makeRunDetail({
        costUsd: 0.0042,
        stepsUsed: 7,
        llmCallsUsed: 12,
        findings: [
          makeFinding(FINDING_A),
          makeFinding("22222222-2222-4222-8222-222222222222", { status: "RECURRING" }),
          makeFinding("33333333-3333-4333-8333-333333333333", { status: "RESOLVED" }),
          makeFinding("44444444-4444-4444-8444-444444444444", { status: "DISMISSED" }),
        ],
      }),
    );

    expect(await screen.findByRole("heading", { name: "dev.example" })).toBeInTheDocument();
    const meters = screen.getByLabelText("Run meters");
    const tile = (label: string): string => within(meters).getByText(label).nextElementSibling?.textContent ?? "";
    expect(tile("Steps")).toBe("7");
    expect(tile("LLM calls")).toBe("12");
    expect(tile("Cost")).toBe("<$0.01");
    expect(tile("Open findings")).toBe("2");
  });

  it.each([
    [0, "$0.00"],
    [0.004, "<$0.01"],
    [0.01, "$0.01"],
    [1.2345, "$1.23"],
  ])("formats a cost of %s as %s in the header meter", async (costUsd, expected) => {
    renderRunDetail(() => makeRunDetail({ costUsd }));

    await screen.findByRole("heading", { name: "dev.example" });
    expect(within(screen.getByLabelText("Run meters")).getByText("Cost").nextElementSibling).toHaveTextContent(expected);
  });

  it("places the Safety-Check banner directly under the header, above the tabs", async () => {
    renderRunDetail(() =>
      makeRunDetail({
        status: "AWAITING_SAFETY_CONFIRMATION",
        safetyPause: {
          providerId: "openai",
          model: "gpt-6.3-astra",
          checks: [{ id: "sc_1", code: "malicious_instructions", message: "The page contains instructions aimed at the agent." }],
          pausedAt: "2026-01-01T00:00:05.000Z",
        },
      }),
    );

    const banner = await screen.findByRole("alert", { name: "Safety check awaiting confirmation" });
    const header = screen.getByRole("banner");
    const tabs = screen.getByRole("tablist", { name: "Run sections" });
    expect(header.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(banner.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header.nextElementSibling).toBe(banner);
  });

  it("moves between tabs with the arrow keys, Home and End", async () => {
    const user = userEvent.setup();
    renderRunDetail(() => makeRunDetail());

    const findings = await screen.findByRole("tab", { name: "Findings" });
    findings.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Replay" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Details" })).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Findings" })).toHaveFocus();

    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Details" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "Findings" })).toHaveFocus();
  });

  it("links each tab to its panel for assistive technology", async () => {
    renderRunDetail(() => makeRunDetail());

    const tab = await screen.findByRole("tab", { name: "Findings" });
    const panel = screen.getByRole("tabpanel");
    expect(tab).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", tab.id);
  });

  it("puts metadata, configuration and repro specs on the Details tab", async () => {
    const user = userEvent.setup();
    renderRunDetail(() =>
      makeRunDetail({
        triggeredBy: "cli",
        finishedAt: "2026-01-01T00:05:00.000Z",
        findings: [makeFinding(FINDING_A, { reproSpecPath: "/tmp/repro.spec.ts" })],
      }),
    );

    await user.click(await screen.findByRole("tab", { name: "Details" }));

    const metadata = screen.getByRole("region", { name: "Run metadata" });
    expect(within(metadata).getByText("https://dev.example/app")).toBeInTheDocument();
    expect(within(metadata).getByText("open the locations list")).toBeInTheDocument();
    expect(within(metadata).getByText("cli")).toBeInTheDocument();
    expect(within(metadata).getByText("Finished")).toBeInTheDocument();
    const repros = screen.getByRole("region", { name: "Repro specs" });
    expect(within(repros).getByRole("link", { name: "Download repro" })).toHaveAttribute(
      "href",
      expect.stringContaining(`/findings/${FINDING_A}/repro`),
    );
  });

  it("explains an empty replay instead of rendering nothing", async () => {
    const user = userEvent.setup();
    renderRunDetail(() => makeRunDetail({ steps: [] }));

    await user.click(await screen.findByRole("tab", { name: "Replay" }));

    expect(screen.getByText("No recording for this run.")).toBeInTheDocument();
    expect(screen.getByText("No steps were recorded for this run.")).toBeInTheDocument();
  });

  it("shows a loading skeleton, not bare text, while the run loads", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <RunDetail runId={RUN_ID} />
      </QueryClientProvider>,
    );

    const skeleton = screen.getByRole("status");
    expect(skeleton).toHaveAttribute("aria-busy", "true");
    expect(skeleton).toHaveTextContent("Loading run…");
  });
});
