import { describe, expect, it, vi } from "vitest";
import { confirmProfileLoginCapture, startProfileLoginCapture } from "../loginCaptureRegistry.js";

const saveLoginState = vi.hoisted(() => vi.fn());

vi.mock("@silly-rabbit/driver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@silly-rabbit/driver")>();
  const oversized = { cookies: [], origins: [{ origin: "https://app.example", localStorage: [{ name: "blob", value: "x".repeat(6_000_000) }] }] };
  return {
    ...actual,
    saveLoginState,
    startLoginCapture: () =>
      Promise.resolve({
        closed: new Promise<void>(() => undefined),
        close: () => Promise.resolve(),
        snapshot: () =>
          Promise.resolve({ storageState: oversized, capturedFromOrigin: "https://app.example", capturedFromUrl: "https://app.example/" }),
      }),
  };
});

describe("oversized capture with both a profile and a saved-login name", () => {
  it("fails before persisting either of them", async () => {
    const profileId = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
    const capture = await startProfileLoginCapture({
      profileId,
      authProfileName: "too-big",
      loginUrl: "https://app.example/login",
      productionUrlPatterns: [],
      allowedDomains: ["app.example"],
      targetOrigin: "https://app.example",
      storageStateDirectory: "/nonexistent-silly-rabbit",
    });

    await expect(confirmProfileLoginCapture(profileId, capture.captureId)).rejects.toThrow(/byte limit/);
    expect(saveLoginState).not.toHaveBeenCalled();
  });
});
