import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPendingSafetyGate, openSafetyGate, settleSafetyGate } from "../safetyGate.js";

describe("safety gate registry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves the waiting run with the decision and removes the gate", async () => {
    const gate = openSafetyGate("run-1", 60_000);
    expect(hasPendingSafetyGate("run-1")).toBe(true);

    expect(settleSafetyGate("run-1", "approve")).toBe(true);

    await expect(gate.outcome).resolves.toBe("approve");
    expect(hasPendingSafetyGate("run-1")).toBe(false);
  });

  it("is first-wins: a second answer is refused and cannot flip the outcome", async () => {
    const gate = openSafetyGate("run-2", 60_000);
    expect(settleSafetyGate("run-2", "abort")).toBe(true);
    expect(settleSafetyGate("run-2", "approve")).toBe(false);
    await expect(gate.outcome).resolves.toBe("abort");
  });

  it("refuses to settle a run that has no open gate", () => {
    expect(settleSafetyGate("never-opened", "approve")).toBe(false);
  });

  it("times out to timed_out instead of waiting forever, and then refuses late answers", async () => {
    const gate = openSafetyGate("run-3", 1000);
    await vi.advanceTimersByTimeAsync(1000);

    await expect(gate.outcome).resolves.toBe("timed_out");
    expect(hasPendingSafetyGate("run-3")).toBe(false);
    expect(settleSafetyGate("run-3", "approve")).toBe(false);
  });

  it("does not fire the timeout after an answer", async () => {
    const gate = openSafetyGate("run-4", 1000);
    settleSafetyGate("run-4", "approve");
    await vi.advanceTimersByTimeAsync(5000);
    await expect(gate.outcome).resolves.toBe("approve");
  });

  it("reports cancellation distinctly from a human decision", async () => {
    const gate = openSafetyGate("run-5", 60_000);
    settleSafetyGate("run-5", "cancelled");
    await expect(gate.outcome).resolves.toBe("cancelled");
  });

  it("keeps gates for different runs independent", async () => {
    const first = openSafetyGate("run-a", 60_000);
    const second = openSafetyGate("run-b", 60_000);
    settleSafetyGate("run-a", "approve");
    expect(hasPendingSafetyGate("run-b")).toBe(true);
    settleSafetyGate("run-b", "abort");
    await expect(first.outcome).resolves.toBe("approve");
    await expect(second.outcome).resolves.toBe("abort");
  });

  it("discard removes only its own gate and stops the timer", () => {
    const gate = openSafetyGate("run-6", 1000);
    gate.discard();
    expect(hasPendingSafetyGate("run-6")).toBe(false);

    const replacement = openSafetyGate("run-6", 60_000);
    gate.discard();
    expect(hasPendingSafetyGate("run-6")).toBe(true);
    settleSafetyGate("run-6", "abort");
    void replacement.outcome;
  });
});
