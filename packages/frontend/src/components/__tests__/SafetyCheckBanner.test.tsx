import type { Run } from "@silly-rabbit/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SafetyCheckBanner } from "../SafetyCheckBanner.js";

const RUN_ID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

const PAUSE: NonNullable<Run["safetyPause"]> = {
  providerId: "openai",
  model: "gpt-6.3-astra",
  checks: [
    { id: "sc_1", code: "malicious_instructions", message: "The page contains instructions aimed at the agent." },
    { message: "A check with no code" },
  ],
  pausedAt: new Date("2026-01-01T10:00:00.000Z"),
  expiresAt: new Date("2026-01-01T10:15:00.000Z"),
};

function renderBanner(run: Pick<Run, "id" | "status" | "safetyPause">) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SafetyCheckBanner run={run} />
    </QueryClientProvider>,
  );
}

function stubFetch(response: Response | Promise<Response>) {
  const fetchMock = vi.fn(() => Promise.resolve(response));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("SafetyCheckBanner", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"] as const)("renders nothing while the run is %s", (status) => {
    const { container } = renderBanner({ id: RUN_ID, status, safetyPause: PAUSE });
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the run is awaiting but carries no pause details", () => {
    const { container } = renderBanner({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION" });
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the provider, model, every check and the expiry, as an alert", () => {
    renderBanner({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: PAUSE });

    const banner = screen.getByRole("alert", { name: "Safety check awaiting confirmation" });
    expect(banner).toHaveTextContent("openai · gpt-6.3-astra");
    expect(banner).toHaveTextContent("malicious_instructions: The page contains instructions aimed at the agent.");
    expect(banner).toHaveTextContent("A check with no code");
    expect(banner).toHaveTextContent(/never approved automatically/);
    expect(banner).toHaveTextContent(/the run aborts at this check/);
  });

  it("omits the expiry note when the pause has no expiry", () => {
    renderBanner({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: { ...PAUSE, expiresAt: undefined } });
    expect(screen.queryByText(/the run aborts at this check/)).not.toBeInTheDocument();
  });

  it.each([
    ["Approve and continue", "approve"],
    ["Abort run at this check", "abort"],
  ])("%s POSTs the %s decision to the run's safety-confirm endpoint", async (label, decision) => {
    const fetchMock = stubFetch(new Response(JSON.stringify({ runId: RUN_ID, decision }), { status: 202 }));
    const user = userEvent.setup();
    renderBanner({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: PAUSE });

    await user.click(screen.getByRole("button", { name: label }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(new RegExp(`/runs/${RUN_ID}/safety-confirm$`));
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ decision });
  });

  it("disables both buttons while a decision is in flight so it cannot be double-submitted", async () => {
    let release: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchMock = stubFetch(pending);
    const user = userEvent.setup();
    renderBanner({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: PAUSE });

    await user.click(screen.getByRole("button", { name: "Approve and continue" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Approve and continue" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Abort run at this check" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Abort run at this check" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release(new Response("{}", { status: 202 }));
  });

  it("shows the server's error, such as a stale session, instead of failing silently", async () => {
    stubFetch(new Response(JSON.stringify({ error: "this paused session is no longer live on this server" }), { status: 409 }));
    const user = userEvent.setup();
    renderBanner({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: PAUSE });

    await user.click(screen.getByRole("button", { name: "Approve and continue" }));

    expect(await screen.findByText(/no longer live on this server/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve and continue" })).toBeEnabled();
  });
});

describe("SafetyCheckBanner — decision state across pauses", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function bannerTree(run: Pick<Run, "id" | "status" | "safetyPause">, queryClient: QueryClient) {
    return (
      <QueryClientProvider client={queryClient}>
        <SafetyCheckBanner run={run} />
      </QueryClientProvider>
    );
  }

  it("keeps both buttons disabled after a successful submit, until the run leaves the paused state", async () => {
    const fetchMock = stubFetch(new Response("{}", { status: 202 }));
    const user = userEvent.setup();
    renderBanner({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: PAUSE });

    await user.click(screen.getByRole("button", { name: "Approve and continue" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Approve and continue" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Abort run at this check" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Abort run at this check" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("clears a stale error and re-enables the controls when a later, different pause arrives", async () => {
    stubFetch(new Response(JSON.stringify({ error: "run is RUNNING, not paused for a safety check" }), { status: 409 }));
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { rerender } = render(bannerTree({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: PAUSE }, queryClient));

    await user.click(screen.getByRole("button", { name: "Approve and continue" }));
    expect(await screen.findByText(/not paused for a safety check/)).toBeInTheDocument();

    const laterPause = { ...PAUSE, pausedAt: new Date("2026-01-01T10:20:00.000Z"), expiresAt: new Date("2026-01-01T10:35:00.000Z") };
    rerender(bannerTree({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: laterPause }, queryClient));

    await waitFor(() => expect(screen.queryByText(/not paused for a safety check/)).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Approve and continue" })).toBeEnabled();
  });

  it("re-enables the controls for a later pause even after the earlier one was answered successfully", async () => {
    stubFetch(new Response("{}", { status: 202 }));
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { rerender } = render(bannerTree({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: PAUSE }, queryClient));

    await user.click(screen.getByRole("button", { name: "Approve and continue" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve and continue" })).toBeDisabled());

    const laterPause = { ...PAUSE, pausedAt: new Date("2026-01-01T10:20:00.000Z") };
    rerender(bannerTree({ id: RUN_ID, status: "AWAITING_SAFETY_CONFIRMATION", safetyPause: laterPause }, queryClient));

    await waitFor(() => expect(screen.getByRole("button", { name: "Approve and continue" })).toBeEnabled());
  });
});
