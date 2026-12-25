import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuickLaunchPanel } from "../QuickLaunchPanel.js";

const CAPTURE_ID = "capture-1";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function captureView(name: string, status = "AWAITING_LOGIN") {
  return { captureId: CAPTURE_ID, name, status, loginUrl: "https://app.example.com" };
}

interface StubOptions {
  startResponse?: (body: { name: string; targetUrl: string }) => Response;
}

function stubFetch(options: StubOptions = {}) {
  const savedNames: string[] = [];
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as { name: string; targetUrl: string }) : undefined;
    if (url.endsWith("/auth-profiles")) {
      return Promise.resolve(jsonResponse({ names: savedNames }));
    }
    if (url.endsWith("/auth-profiles/capture") && method === "POST" && body) {
      return Promise.resolve(options.startResponse ? options.startResponse(body) : jsonResponse(captureView(body.name), 202));
    }
    if (url.endsWith(`/capture/${CAPTURE_ID}/confirm`) && method === "POST") {
      const name = decodeURIComponent(url.split("/auth-profiles/")[1]?.split("/")[0] ?? "");
      savedNames.push(name);
      return Promise.resolve(jsonResponse(captureView(name, "SAVED")));
    }
    if (url.endsWith(`/capture/${CAPTURE_ID}`) && method === "DELETE") {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.endsWith(`/capture/${CAPTURE_ID}`)) {
      const name = decodeURIComponent(url.split("/auth-profiles/")[1]?.split("/")[0] ?? "");
      return Promise.resolve(jsonResponse(captureView(name)));
    }
    if (url.endsWith("/runs") && method === "POST") {
      return Promise.resolve(jsonResponse({ runId: "run-1", status: "PENDING" }, 202));
    }
    return Promise.resolve(
      jsonResponse(
        url.endsWith("/providers/status")
          ? { providers: [], configuredProviderIds: [], availableTiers: [], recommendedDefault: null, videoJudgeReady: false }
          : [],
      ),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function postedJson(fetchMock: ReturnType<typeof stubFetch>, suffix: string): unknown {
  const call = fetchMock.mock.calls.find(([url, init]) => url.endsWith(suffix) && init?.method === "POST");
  return JSON.parse(typeof call?.[1]?.body === "string" ? call[1].body : "{}");
}

function callsTo(fetchMock: ReturnType<typeof stubFetch>, suffix: string, method: string): number {
  return fetchMock.mock.calls.filter(([url, init]) => url.endsWith(suffix) && (init?.method ?? "GET") === method).length;
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <QuickLaunchPanel onCreated={vi.fn()} />
    </QueryClientProvider>,
  );
}

describe("QuickLaunchPanel — Capture new login", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sits beside the saved-login select and prefills the URL and a hostname-based name from the quick launch URL", async () => {
    stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://staging.example.com/app");

    await userEvent.click(screen.getByRole("button", { name: "Capture new login" }));

    expect(screen.getByLabelText("Login name")).toHaveValue("staging.example.com");
    expect(screen.getByLabelText("Login page URL")).toHaveValue("https://staging.example.com/app");
  });

  it("leaves the name empty when the quick launch URL is empty", async () => {
    stubFetch();
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Capture new login" }));

    expect(screen.getByLabelText("Login name")).toHaveValue("");
    expect(screen.getByLabelText("Login page URL")).toHaveValue("");
  });

  it("captures a login, refreshes the saved-login list, auto-selects the new profile and sends it on the next run", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Capture new login" }));
    await userEvent.clear(screen.getByLabelText("Login name"));
    await userEvent.type(screen.getByLabelText("Login name"), "work-login");

    await userEvent.click(screen.getByRole("button", { name: "Open login browser" }));

    expect(await screen.findByText(/A browser window opened on the server/)).toBeInTheDocument();
    expect(postedJson(fetchMock, "/auth-profiles/capture")).toEqual({ name: "work-login", targetUrl: "https://app.example.com" });

    await userEvent.click(screen.getByRole("button", { name: "Save login" }));

    expect(await screen.findByText("Saved login “work-login” and selected it.")).toBeInTheDocument();
    const select = screen.getByLabelText("Saved login");
    await waitFor(() => expect(select).toHaveValue("work-login"));
    expect(screen.getByRole("option", { name: "work-login" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save login" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Start audit" }));
    await waitFor(() => expect(callsTo(fetchMock, "/runs", "POST")).toBe(1));
    expect(postedJson(fetchMock, "/runs")).toMatchObject({ authProfile: "work-login" });
  });

  it("blocks an unsafe name client-side with an inline alert and never starts a capture", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Capture new login" }));
    await userEvent.clear(screen.getByLabelText("Login name"));
    await userEvent.type(screen.getByLabelText("Login name"), "../stolen");

    await userEvent.click(screen.getByRole("button", { name: "Open login browser" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/letters, digits, dots, underscores and hyphens/);
    expect(callsTo(fetchMock, "/auth-profiles/capture", "POST")).toBe(0);
  });

  it("blocks a non-http URL client-side", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Capture new login" }));
    await userEvent.type(screen.getByLabelText("Login name"), "work-login");
    await userEvent.type(screen.getByLabelText("Login page URL"), "ftp://app.example.com");

    await userEvent.click(screen.getByRole("button", { name: "Open login browser" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/http/);
    expect(callsTo(fetchMock, "/auth-profiles/capture", "POST")).toBe(0);
  });

  it("shows a server rejection such as a disallowed domain and keeps the form open", async () => {
    stubFetch({ startResponse: () => jsonResponse({ error: "host other.example.org is not on the allowlist" }, 403) });
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://other.example.org");
    await userEvent.click(screen.getByRole("button", { name: "Capture new login" }));

    await userEvent.click(screen.getByRole("button", { name: "Open login browser" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("other.example.org is not on the allowlist");
    expect(screen.getByRole("button", { name: "Open login browser" })).toBeEnabled();
    expect(screen.getByLabelText("Saved login")).toHaveValue("");
  });

  it("cancelling a capture returns to the form without selecting anything", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Capture new login" }));
    await userEvent.click(screen.getByRole("button", { name: "Open login browser" }));

    await userEvent.click(await screen.findByRole("button", { name: "Cancel capture" }));

    expect(await screen.findByRole("button", { name: "Open login browser" })).toBeInTheDocument();
    expect(callsTo(fetchMock, `/capture/${CAPTURE_ID}`, "DELETE")).toBe(1);
    expect(screen.getByText("Capture cancelled.")).toBeInTheDocument();
    expect(screen.getByLabelText("Saved login")).toHaveValue("");
  });

  it("pressing Enter in a capture field starts the capture instead of submitting the run form", async () => {
    const fetchMock = stubFetch();
    renderPanel();
    await userEvent.type(screen.getByLabelText(/Target URL/), "https://app.example.com");
    await userEvent.click(screen.getByRole("button", { name: "Capture new login" }));

    await userEvent.type(screen.getByLabelText("Login name"), "{Enter}");

    expect(await screen.findByText(/A browser window opened on the server/)).toBeInTheDocument();
    expect(callsTo(fetchMock, "/runs", "POST")).toBe(0);
  });
});
