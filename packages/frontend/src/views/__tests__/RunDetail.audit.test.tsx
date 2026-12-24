import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunDetail } from "../RunDetail.js";

const RUN_ID = "3f0b6c44-0e62-4a43-a3a2-6b9d0a0a1c11";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

interface AuditFindingFields {
  id: string;
  type: "SECURITY" | "PERFORMANCE";
  rule: string;
  summary: string;
  severity: string;
}

function auditFinding({ id, type, rule, summary, severity }: AuditFindingFields) {
  return {
    id,
    runId: RUN_ID,
    screenId: "screen-1",
    type,
    severity,
    audit: { rule, summary, origin: "https://dev.example" },
    evidence: {},
    dedupKey: id,
    status: "NEW",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const AUDITED_RUN = {
  id: RUN_ID,
  charter: "smoke check",
  mode: "smoke",
  targetBaseUrl: "https://dev.example",
  status: "COMPLETED",
  startedAt: "2026-01-01T00:00:00.000Z",
  stepsUsed: 1,
  llmCallsUsed: 0,
  costUsd: 0,
  testRun: null,
  performanceSummary: {
    pagesMeasured: 2,
    worstTtfbMs: 1234.4,
    worstLcpMs: 3100,
    worstCls: 0.1234,
    slowRequestCount: 3,
    oversizedAssetCount: 1,
    failedSubresourceCount: 0,
  },
  findings: [
    auditFinding({
      id: "11111111-1111-4111-8111-111111111111",
      type: "SECURITY",
      rule: "csp-missing",
      summary: "Content-Security-Policy header is missing on https://dev.example",
      severity: "MEDIUM",
    }),
    auditFinding({
      id: "22222222-2222-4222-8222-222222222222",
      type: "SECURITY",
      rule: "x-powered-by-disclosure",
      summary: "X-Powered-By header discloses Express",
      severity: "LOW",
    }),
    auditFinding({
      id: "33333333-3333-4333-8333-333333333333",
      type: "PERFORMANCE",
      rule: "slow-request",
      summary: "GET /api/slow took 3100 ms",
      severity: "MEDIUM",
    }),
  ],
};

function renderRunDetail(detail: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Promise.resolve(
        url.includes("/findings/stats") ? jsonResponse({ newCount: 0, suppressedCount: 0, agree: 0, disagree: 0 }) : jsonResponse(detail),
      ),
    ),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RunDetail runId={RUN_ID} />
    </QueryClientProvider>,
  );
}

describe("RunDetail — security and performance audit", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the severity breakdown and the compact performance summary", async () => {
    renderRunDetail(AUDITED_RUN);

    const panel = await screen.findByRole("region", { name: "Security and performance summary" });
    expect(within(panel).getByText("Security: 2 open finding(s)")).toBeInTheDocument();
    const chips = within(within(panel).getByRole("list", { name: "Security findings by severity" })).getAllByRole("listitem");
    expect(chips.map((chip) => chip.textContent)).toEqual(["Critical 0", "High 0", "Medium 1", "Low 1"]);
    expect(within(panel).getByText("1,234 ms")).toBeInTheDocument();
    expect(within(panel).getByText("3,100 ms")).toBeInTheDocument();
    expect(within(panel).getByText("0.123")).toBeInTheDocument();
    expect(within(panel).getByText("n/a")).toBeInTheDocument();
  });

  it("renders the audit summary text and rule badge on each finding card", async () => {
    renderRunDetail(AUDITED_RUN);

    expect(await screen.findByText("Content-Security-Policy header is missing on https://dev.example")).toBeInTheDocument();
    expect(screen.getByText("Missing Content-Security-Policy")).toBeInTheDocument();
  });

  it("filters findings by category with counts on each button", async () => {
    const user = userEvent.setup();
    renderRunDetail(AUDITED_RUN);

    await screen.findByRole("button", { name: "Security (2)" });
    expect(screen.getByRole("button", { name: "Performance (1)" })).toBeInTheDocument();
    const categoryGroup = screen.getByRole("group", { name: "Filter findings by category" });
    expect(within(categoryGroup).getByRole("button", { name: "All (3)" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Performance (1)" }));
    expect(screen.getByText("GET /api/slow took 3100 ms")).toBeInTheDocument();
    expect(screen.queryByText("X-Powered-By header discloses Express")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Other (0)" }));
    expect(screen.getByText("No findings match these filters.")).toBeInTheDocument();
  });

  it("counts only NEW and RECURRING security findings in the summary", async () => {
    const resolved = {
      ...auditFinding({
        id: "44444444-4444-4444-8444-444444444444",
        type: "SECURITY",
        rule: "hsts-missing",
        summary: "HSTS missing",
        severity: "HIGH",
      }),
      status: "RESOLVED",
    };
    const dismissed = {
      ...auditFinding({
        id: "55555555-5555-4555-8555-555555555555",
        type: "SECURITY",
        rule: "csp-missing",
        summary: "CSP missing",
        severity: "HIGH",
      }),
      status: "DISMISSED",
    };
    const recurring = {
      ...auditFinding({ id: "66666666-6666-4666-8666-666666666666", type: "SECURITY", rule: "mixed-content", summary: "Mixed", severity: "MEDIUM" }),
      status: "RECURRING",
    };
    renderRunDetail({ ...AUDITED_RUN, findings: [...AUDITED_RUN.findings, resolved, dismissed, recurring] });

    const panel = await screen.findByRole("region", { name: "Security and performance summary" });
    expect(within(panel).getByText("Security: 3 open finding(s)")).toBeInTheDocument();
    const chips = within(within(panel).getByRole("list", { name: "Security findings by severity" })).getAllByRole("listitem");
    expect(chips.map((chip) => chip.textContent)).toEqual(["Critical 0", "High 0", "Medium 2", "Low 1"]);
  });

  it("omits the audit panel when a run has neither security findings nor a performance summary", async () => {
    renderRunDetail({ ...AUDITED_RUN, performanceSummary: undefined, findings: [] });

    await screen.findByText("No findings yet.");
    expect(screen.queryByRole("region", { name: "Security and performance summary" })).not.toBeInTheDocument();
  });
});
