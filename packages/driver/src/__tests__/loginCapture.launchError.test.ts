import { describe, expect, it, vi } from "vitest";
import { LoginCaptureLaunchError, startLoginCapture } from "../loginCapture.js";

vi.mock("../launchChromium.js", () => ({
  launchChromium: () => Promise.reject(new Error("Missing X server or $DISPLAY")),
}));

describe("startLoginCapture on a host without a display", () => {
  it("fails with an actionable message instead of the raw browser error", async () => {
    const attempt = startLoginCapture({ loginUrl: "http://127.0.0.1/login", allowedDomains: ["127.0.0.1"] });

    await expect(attempt).rejects.toThrow(LoginCaptureLaunchError);
    await expect(attempt).rejects.toThrow(/add a storageState file to STORAGE_STATE_DIR/);
  });
});
