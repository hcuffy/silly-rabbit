import { describe, expect, it, vi } from "vitest";
import { confirmProfileLoginCapture, startProfileLoginCapture } from "../loginCaptureRegistry.js";

const session = vi.hoisted(() => ({ looksSignedOut: true }));

vi.mock("@silly-rabbit/driver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@silly-rabbit/driver")>();
  return {
    ...actual,
    describeCapturedLoginProblem: () => Promise.resolve(undefined),
    saveAuthProfileStorageState: () => Promise.resolve(),
    startLoginCapture: () =>
      Promise.resolve({
        closed: new Promise<void>(() => undefined),
        close: () => Promise.resolve(),
        snapshot: () =>
          Promise.resolve({
            storageState: { cookies: [], origins: [] },
            capturedFromOrigin: "https://app.example",
            capturedFromUrl: "https://app.example/",
            looksSignedOut: session.looksSignedOut,
          }),
      }),
  };
});

async function captureAndSave(authProfileName: string) {
  const capture = await startProfileLoginCapture({
    authProfileName,
    loginUrl: "https://app.example/login",
    productionUrlPatterns: [],
    allowedDomains: ["app.example"],
    targetOrigin: "https://app.example",
    storageStateDirectory: "/nonexistent-silly-rabbit",
  });
  return confirmProfileLoginCapture(`auth-profile:${authProfileName}`, capture.captureId);
}

describe("saving a capture without signing in", () => {
  it("saves it but says no sign-in was detected", async () => {
    session.looksSignedOut = true;

    const saved = await captureAndSave("public-only");

    expect(saved).toMatchObject({ status: "SAVED", warning: expect.stringContaining("No sign-in was detected") as string });
  });

  it("stays quiet when the session carries a login", async () => {
    session.looksSignedOut = false;

    expect(await captureAndSave("signed-in")).not.toHaveProperty("warning");
  });
});
