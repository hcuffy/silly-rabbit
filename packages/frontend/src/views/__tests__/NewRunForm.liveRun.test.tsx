import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewRunForm } from "../NewRunForm.js";

const PROFILE_ID = "11111111-1111-4111-8111-111111111111";
const CAPTURE_ID = "capture-1";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

interface FetchState {
  loginConfigured: boolean;
  captureStatus: string;
}

function stubFetch(state: FetchState) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url.endsWith("/target-profiles")) {
      return Promise.resolve(
        jsonResponse([
          {
            id: PROFILE_ID,
            name: "Staging",
            baseUrl: "https://staging.example.com",
            allowedDomains: ["staging.example.com"],
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ]),
      );
    }
    if (url.endsWith(`/target-profiles/${PROFILE_ID}/login-state`)) {
      return Promise.resolve(
        jsonResponse({
          configured: state.loginConfigured,
          metadata: state.loginConfigured
            ? {
                profileId: PROFILE_ID,
                capturedAt: "2026-01-02T03:04:05.000Z",
                targetOrigin: "https://staging.example.com",
                capturedFromOrigin: "https://staging.example.com",
                cookieCount: 2,
                cookieDomains: [],
                localStorageOrigins: [],
              }
            : null,
        }),
      );
    }
    if (url.endsWith("/login-state/capture") && method === "POST") {
      return Promise.resolve(
        jsonResponse({ captureId: CAPTURE_ID, profileId: PROFILE_ID, status: "AWAITING_LOGIN", loginUrl: "https://staging.example.com" }, 202),
      );
    }
    if (url.endsWith(`/capture/${CAPTURE_ID}/confirm`) && method === "POST") {
      state.loginConfigured = true;
      state.captureStatus = "SAVED";
      return Promise.resolve(
        jsonResponse({ captureId: CAPTURE_ID, profileId: PROFILE_ID, status: "SAVED", loginUrl: "https://staging.example.com" }),
      );
    }
    if (url.endsWith(`/capture/${CAPTURE_ID}`) && method === "GET") {
      return Promise.resolve(
        jsonResponse({ captureId: CAPTURE_ID, profileId: PROFILE_ID, status: state.captureStatus, loginUrl: "https://staging.example.com" }),
      );
    }
    if (url.endsWith("/runs") && method === "POST") {
      return Promise.resolve(jsonResponse({ runId: "run-9", status: "PENDING", mode: "smoke" }, 202));
    }
    return Promise.resolve(jsonResponse([]));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function postedRunBody(fetchMock: ReturnType<typeof stubFetch>): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(([url, init]) => url.endsWith("/runs") && init?.method === "POST");
  return JSON.parse(typeof call?.[1]?.body === "string" ? call[1].body : "{}") as Record<string, unknown>;
}

describe("NewRunForm — target profile picker, mode and video (live run UI)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("picking a profile, smoke mode and unchecking video POSTs profileId + mode + recordVideo without a charter or URL", async () => {
    const fetchMock = stubFetch({ loginConfigured: true, captureStatus: "AWAITING_LOGIN" });
    const onCreated = vi.fn();
    const user = userEvent.setup();
    renderWithClient(<NewRunForm onCreated={onCreated} />);

    await screen.findByRole("option", { name: /Staging/ });
    await user.selectOptions(screen.getByLabelText("Target profile"), PROFILE_ID);
    await user.selectOptions(screen.getByLabelText("Mode"), "smoke");
    await user.click(screen.getByLabelText("Record a video of the run"));

    expect(screen.queryByLabelText("Charter")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Target base URL")).not.toBeRequired();
    expect(await screen.findByText(/Saved login captured 2026-01-02/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Run" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("run-9"));
    expect(postedRunBody(fetchMock)).toEqual({ mode: "smoke", profileId: PROFILE_ID, recordVideo: false });
  });

  it("defaults to charter mode with video on, and still requires the charter and URL when no profile is picked", async () => {
    const fetchMock = stubFetch({ loginConfigured: false, captureStatus: "AWAITING_LOGIN" });
    const user = userEvent.setup();
    renderWithClient(<NewRunForm onCreated={vi.fn()} />);

    expect(screen.getByLabelText("Record a video of the run")).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Run" }));

    expect(await screen.findByText("Charter is required.")).toBeInTheDocument();
    expect(screen.getByText("Target base URL is required.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("Capture Login opens a capture, then Save login confirms it and refreshes the saved-login status", async () => {
    const fetchMock = stubFetch({ loginConfigured: false, captureStatus: "AWAITING_LOGIN" });
    const user = userEvent.setup();
    renderWithClient(<NewRunForm onCreated={vi.fn()} />);

    await screen.findByRole("option", { name: /Staging/ });
    await user.selectOptions(screen.getByLabelText("Target profile"), PROFILE_ID);
    expect(await screen.findByText("No saved login for this profile.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Capture Login" }));
    expect(await screen.findByText(/A browser window opened on the server/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url, init]) => url.endsWith("/login-state/capture") && init?.method === "POST")).toBe(true);

    await user.click(screen.getByRole("button", { name: "Save login" }));

    expect(await screen.findByText("Login saved.")).toBeInTheDocument();
    expect(await screen.findByText(/Saved login captured 2026-01-02/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Capture Login" })).toBeInTheDocument();
  });

  it("surfaces a capture start failure as an alert", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if (url.endsWith("/target-profiles")) {
          return Promise.resolve(
            jsonResponse([
              {
                id: PROFILE_ID,
                name: "Staging",
                baseUrl: "https://staging.example.com",
                allowedDomains: ["staging.example.com"],
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
              },
            ]),
          );
        }
        if (url.endsWith("/login-state/capture") && init?.method === "POST") {
          return Promise.resolve(jsonResponse({ error: "a login capture is already in progress" }, 409));
        }
        return Promise.resolve(jsonResponse({ configured: false, metadata: null }));
      }),
    );
    const user = userEvent.setup();
    renderWithClient(<NewRunForm onCreated={vi.fn()} />);

    await screen.findByRole("option", { name: /Staging/ });
    await user.selectOptions(screen.getByLabelText("Target profile"), PROFILE_ID);
    await user.click(await screen.findByRole("button", { name: "Capture Login" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("a login capture is already in progress");
  });
});
