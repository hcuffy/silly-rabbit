import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TargetProfilePicker } from "../TargetProfilePicker.js";

const PROFILE_A = "11111111-1111-4111-8111-111111111111";
const PROFILE_B = "22222222-2222-4222-8222-222222222222";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function profile(id: string, name: string) {
  return {
    id,
    name,
    baseUrl: "https://staging.example.com",
    allowedDomains: ["staging.example.com"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function ControlledPicker() {
  const [value, setValue] = useState("");
  return <TargetProfilePicker value={value} onChange={setValue} />;
}

describe("TargetProfilePicker", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("switching to another profile mid-capture drops the in-flight capture UI instead of carrying it over", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (url.endsWith("/target-profiles")) {
          return Promise.resolve(jsonResponse([profile(PROFILE_A, "Alpha"), profile(PROFILE_B, "Beta")]));
        }
        if (url.endsWith("/login-state/capture") && method === "POST") {
          return Promise.resolve(
            jsonResponse({ captureId: "capture-a", profileId: PROFILE_A, status: "AWAITING_LOGIN", loginUrl: "https://staging.example.com" }, 202),
          );
        }
        if (url.includes("/login-state/capture/")) {
          return Promise.resolve(
            jsonResponse({ captureId: "capture-a", profileId: PROFILE_A, status: "AWAITING_LOGIN", loginUrl: "https://staging.example.com" }),
          );
        }
        return Promise.resolve(jsonResponse({ configured: false, metadata: null }));
      }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <ControlledPicker />
      </QueryClientProvider>,
    );

    await screen.findByRole("option", { name: /Alpha/ });
    await user.selectOptions(screen.getByLabelText("Target profile"), PROFILE_A);
    await user.click(await screen.findByRole("button", { name: "Capture Login" }));
    expect(await screen.findByRole("button", { name: "Save login" })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Target profile"), PROFILE_B);

    expect(await screen.findByRole("button", { name: "Capture Login" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save login" })).not.toBeInTheDocument();
  });
});
