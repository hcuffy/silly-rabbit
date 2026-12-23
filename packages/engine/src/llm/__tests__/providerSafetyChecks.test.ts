import { describe, expect, it } from "vitest";
import { extractPendingSafetyChecks } from "../providerSafetyChecks.js";

describe("extractPendingSafetyChecks", () => {
  const check = { id: "sc_1", code: "malicious_instructions", message: "The page tries to instruct the agent." };

  it.each([
    ["the response root", { pending_safety_checks: [check] }],
    ["a choice", { choices: [{ pending_safety_checks: [check] }] }],
    ["a choice message", { choices: [{ message: { pending_safety_checks: [check] } }] }],
    ["an output item", { output: [{ pending_safety_checks: [check] }] }],
  ])("finds checks on %s", (_location, body) => {
    expect(extractPendingSafetyChecks(body)).toEqual([check]);
  });

  it("returns nothing for a normal response, an empty list, null checks and non-object input", () => {
    expect(extractPendingSafetyChecks({ choices: [{ message: { content: "ok" } }] })).toEqual([]);
    expect(extractPendingSafetyChecks({ pending_safety_checks: [] })).toEqual([]);
    expect(extractPendingSafetyChecks({ pending_safety_checks: null })).toEqual([]);
    expect(extractPendingSafetyChecks(undefined)).toEqual([]);
    expect(extractPendingSafetyChecks("text")).toEqual([]);
  });

  it("falls back to the code, then to a generic message, when the provider sends no message", () => {
    expect(extractPendingSafetyChecks({ pending_safety_checks: [{ id: "a", code: "irrelevant_domain" }] })[0]?.message).toBe("irrelevant_domain");
    expect(extractPendingSafetyChecks({ pending_safety_checks: [{ id: "b" }] })[0]?.message).toMatch(/human to confirm/);
  });

  it("bounds the text length and the number of checks so a hostile provider cannot bloat the run document", () => {
    const flood = Array.from({ length: 50 }, (_, index) => ({ id: `id-${index}`, message: "x".repeat(10_000) }));
    const checks = extractPendingSafetyChecks({ pending_safety_checks: flood });
    expect(checks).toHaveLength(20);
    expect(checks.every((entry) => (entry.message?.length ?? 0) <= 2000)).toBe(true);
  });

  it("collects checks across several locations in one response", () => {
    const checks = extractPendingSafetyChecks({
      pending_safety_checks: [{ id: "root", message: "r" }],
      choices: [{ message: { pending_safety_checks: [{ id: "msg", message: "m" }] } }],
    });
    expect(checks.map((entry) => entry.id)).toEqual(["root", "msg"]);
  });
});
