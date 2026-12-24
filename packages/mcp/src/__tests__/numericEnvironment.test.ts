import { afterEach, describe, expect, it, vi } from "vitest";
import { createEphemeralServerFromEnvironment } from "../server.js";

describe("ephemeral MCP server boot", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["MAX_LLM_CALLS", "MAX_USD_PER_RUN"])("fails fast on a malformed %s", (name) => {
    vi.stubEnv(name, "500MB");
    expect(() => createEphemeralServerFromEnvironment()).toThrow(name);
  });

  it("boots with a zero budget", () => {
    vi.stubEnv("MAX_LLM_CALLS", "0");
    vi.stubEnv("MAX_USD_PER_RUN", "0");
    expect(() => createEphemeralServerFromEnvironment()).not.toThrow();
  });
});
