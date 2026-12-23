import { describe, expect, it } from "vitest";
import { CHROMIUM_SANDBOX_DISABLED_ENVIRONMENT_VARIABLE, isChromiumSandboxDisabled } from "../chromiumSandbox.js";

describe("isChromiumSandboxDisabled", () => {
  it("is off (sandbox stays enabled) when the variable is unset or empty", () => {
    expect(isChromiumSandboxDisabled(undefined)).toBe(false);
    expect(isChromiumSandboxDisabled("")).toBe(false);
  });

  it.each(["false", "0", "1", "yes", "no", "off", "enabled"])("only the explicit opt-in value disables the sandbox — %j does not", (value) => {
    expect(isChromiumSandboxDisabled(value)).toBe(false);
  });

  it.each(["true", "TRUE", " true "])("%j is the explicit opt-in", (value) => {
    expect(isChromiumSandboxDisabled(value)).toBe(true);
  });

  it("names the environment variable", () => {
    expect(CHROMIUM_SANDBOX_DISABLED_ENVIRONMENT_VARIABLE).toBe("CHROMIUM_SANDBOX_DISABLED");
  });
});
