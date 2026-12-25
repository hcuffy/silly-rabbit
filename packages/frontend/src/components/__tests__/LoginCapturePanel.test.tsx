import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginCapturePanel } from "../LoginCapturePanel.js";

const PROFILE_A = "11111111-1111-4111-8111-111111111111";
const PROFILE_B = "22222222-2222-4222-8222-222222222222";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function captureView(profileId: string, status = "AWAITING_LOGIN") {
  return { captureId: `capture-${profileId}`, profileId, status, loginUrl: "https://staging.example.com" };
}

function Harness() {
  const [profileId, setProfileId] = useState(PROFILE_A);
  return (
    <>
      <button type="button" onClick={() => setProfileId(PROFILE_B)}>
        switch to B
      </button>
      <LoginCapturePanel key={profileId} profileId={profileId} />
    </>
  );
}

function renderHarness() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>,
  );
}

describe("LoginCapturePanel — capture lifecycle edge cases", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("switching profiles mid-capture resets the panel and stops polling the abandoned capture", async () => {
    const polledCaptureUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (url.endsWith("/login-state/capture") && method === "POST") {
          return Promise.resolve(jsonResponse(captureView(url.includes(PROFILE_A) ? PROFILE_A : PROFILE_B), 202));
        }
        if (url.includes("/login-state/capture/") && method === "GET") {
          polledCaptureUrls.push(url);
          return Promise.resolve(jsonResponse(captureView(url.includes(PROFILE_A) ? PROFILE_A : PROFILE_B)));
        }
        return Promise.resolve(jsonResponse({ configured: false, metadata: null }));
      }),
    );
    const user = userEvent.setup({ advanceTimers: (delay) => vi.advanceTimersByTime(delay) });
    renderHarness();

    await user.click(await screen.findByRole("button", { name: "Capture Login" }));
    expect(await screen.findByText(/A browser window opened on the server/)).toBeInTheDocument();
    await waitFor(() => expect(polledCaptureUrls.length).toBeGreaterThan(0));

    await user.click(screen.getByRole("button", { name: "switch to B" }));

    expect(await screen.findByRole("button", { name: "Capture Login" })).toBeInTheDocument();
    expect(screen.queryByText(/A browser window opened on the server/)).not.toBeInTheDocument();
    const callsAfterSwitch = polledCaptureUrls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(polledCaptureUrls.length).toBe(callsAfterSwitch);
    expect(polledCaptureUrls.every((url) => url.includes(PROFILE_A))).toBe(true);
  });

  it("a 404 on the capture poll stops polling, shows the error and offers Capture Login again", async () => {
    let captureGets = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (url.endsWith("/login-state/capture") && method === "POST") {
          return Promise.resolve(jsonResponse(captureView(PROFILE_A), 202));
        }
        if (url.includes("/login-state/capture/") && method === "GET") {
          captureGets += 1;
          return Promise.resolve(jsonResponse({ error: "login capture not found: capture-gone" }, 404));
        }
        return Promise.resolve(jsonResponse({ configured: false, metadata: null }));
      }),
    );
    const user = userEvent.setup({ advanceTimers: (delay) => vi.advanceTimersByTime(delay) });
    renderHarness();

    await user.click(await screen.findByRole("button", { name: "Capture Login" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("login capture not found: capture-gone");
    expect(screen.getByRole("button", { name: "Capture Login" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save login" })).not.toBeInTheDocument();
    const callsAtError = captureGets;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(captureGets).toBe(callsAtError);
  });

  it("names the saved login this profile is linked to", async () => {
    const metadata = {
      profileId: PROFILE_A,
      authProfile: "staging-admin",
      capturedAt: "2026-01-01T00:00:00.000Z",
      cookieCount: 1,
      cookieDomains: [],
      localStorageOrigins: [],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ configured: true, metadata }))),
    );

    renderHarness();

    expect(await screen.findByText(/Saved login “staging-admin” captured/)).toBeInTheDocument();
  });
});
