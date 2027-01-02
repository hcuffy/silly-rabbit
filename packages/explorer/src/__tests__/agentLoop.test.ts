import {
  BudgetExhaustedError,
  NoProviderConfiguredError,
  type AgentObservation,
  type AnthropicCreateParameters,
  type BatchResult,
} from "@silly-rabbit/engine";
import { describe, expect, it } from "vitest";
import { MAX_CONSECUTIVE_INFRA_FAILURES, runAgentLoop, STUCK_ABORT_THRESHOLD } from "../agent/agentLoop.js";
import { AGENT_TURN_TOOL_NAME } from "../agent/agentTurnTool.js";
import { CLICK_TURN, fakeClient, fakeSession, GOAL_TURN, loopOptions, NO_PROGRESS, okBatch, PROGRESS } from "./agentLoopFakes.js";

describe("runAgentLoop (mocked LLM, scripted session)", () => {
  it("batches actions, records one verification observation per turn and stops with a verified goal", async () => {
    const { client, calls } = fakeClient([CLICK_TURN, GOAL_TURN]);
    const session = fakeSession();
    const summary = await runAgentLoop(session, loopOptions(client));

    expect(summary).toMatchObject({ turnsUsed: 2, actionsExecuted: 1, stopReason: "goal_reported", goalClaimed: true, endStateVerified: true });
    expect(session.recorded).toBe(1);
    expect(session.expectations).toEqual([{ urlContains: "/b" }]);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.tool_choice).toEqual({ type: "tool", name: AGENT_TURN_TOOL_NAME });
    expect(calls[0]?.model).toBe("claude-haiku-4-5");
  });

  it("never trusts the agent's own claim: a goal report the script cannot verify is flagged", async () => {
    const { client } = fakeClient([GOAL_TURN]);
    const session = fakeSession({ verification: { verified: false, notes: ["expected the url to contain /b"] } });
    const summary = await runAgentLoop(session, loopOptions(client));

    expect(summary).toMatchObject({ stopReason: "goal_reported", goalClaimed: true, endStateVerified: false });
    expect(summary.verificationNotes).toEqual(["expected the url to contain /b"]);
    expect(session.recorded).toBe(1);
  });

  it("escalates the model tier after two consecutive no-op turns", async () => {
    const { client, calls } = fakeClient([CLICK_TURN, CLICK_TURN, CLICK_TURN, GOAL_TURN]);
    const session = fakeSession({ batches: [okBatch(NO_PROGRESS), okBatch(NO_PROGRESS), okBatch(PROGRESS)] });
    await runAgentLoop(session, loopOptions(client));

    expect(calls.map((call) => call.model)).toEqual(["claude-haiku-4-5", "claude-haiku-4-5", "claude-sonnet-4-6", "claude-haiku-4-5"]);
  });

  it("returns to the cheap tier once progress resumes", async () => {
    const { client, calls } = fakeClient([CLICK_TURN, CLICK_TURN, CLICK_TURN, CLICK_TURN, GOAL_TURN]);
    const session = fakeSession({ batches: [okBatch(NO_PROGRESS), okBatch(NO_PROGRESS), okBatch(PROGRESS), okBatch(PROGRESS)] });
    await runAgentLoop(session, loopOptions(client));

    expect(calls.map((call) => call.model)).toEqual([
      "claude-haiku-4-5",
      "claude-haiku-4-5",
      "claude-sonnet-4-6",
      "claude-haiku-4-5",
      "claude-haiku-4-5",
    ]);
  });

  it("treats failed actions as failures that escalate", async () => {
    const failed: BatchResult = {
      outcomes: [{ index: 0, kind: "click", description: 'click button "Go"', status: "failed", detail: "no visible element" }],
      transition: NO_PROGRESS,
      stoppedEarly: true,
    };
    const { client, calls } = fakeClient([CLICK_TURN, CLICK_TURN, CLICK_TURN]);
    await runAgentLoop(fakeSession({ batches: [failed, failed, failed] }), loopOptions(client, { maxTurns: 3 }));
    expect(calls[2]?.model).toBe("claude-sonnet-4-6");
  });

  it("enforces the hard turn cap", async () => {
    const { client, calls } = fakeClient(Array.from({ length: 10 }, () => CLICK_TURN));
    const summary = await runAgentLoop(fakeSession(), loopOptions(client, { maxTurns: 3 }));

    expect(summary).toMatchObject({ turnsUsed: 3, stopReason: "turn_cap", goalClaimed: false, endStateVerified: false });
    expect(calls).toHaveLength(3);
  });

  it("aborts as stuck after repeated no-op turns even below the turn cap", async () => {
    const { client } = fakeClient(Array.from({ length: 20 }, () => CLICK_TURN));
    const session = fakeSession({ batches: Array.from({ length: 20 }, () => okBatch(NO_PROGRESS)) });
    const summary = await runAgentLoop(session, loopOptions(client, { maxTurns: 20 }));

    expect(summary.stopReason).toBe("stuck");
    expect(summary.turnsUsed).toBe(STUCK_ABORT_THRESHOLD);
  });

  it("counts an invalid turn as a failure without executing anything", async () => {
    const { client } = fakeClient([{ invalid: true }, GOAL_TURN]);
    const session = fakeSession();
    const summary = await runAgentLoop(session, loopOptions(client));
    expect(summary.actionsExecuted).toBe(0);
    expect(summary.stopReason).toBe("goal_reported");
  });

  it("stops after consecutive turns that propose no actions", async () => {
    const { client } = fakeClient([{ reasoning: "hmm" }, { reasoning: "still hmm" }]);
    const summary = await runAgentLoop(fakeSession(), loopOptions(client));
    expect(summary.stopReason).toBe("no_actions");
  });

  it("stops cleanly when the LLM budget is exhausted", async () => {
    const { client } = fakeClient([CLICK_TURN, new BudgetExhaustedError("maxLlmCalls", 2, 0)]);
    const session = fakeSession();
    const summary = await runAgentLoop(session, loopOptions(client));
    expect(summary).toMatchObject({ stopReason: "budget_exhausted", turnsUsed: 2, goalClaimed: false });
    expect(session.recorded).toBe(1);
  });

  it("falls back to a screenshot when the ARIA snapshot is ambiguous and selects a vision-capable model", async () => {
    const ambiguous: AgentObservation = { url: "http://t/a", aria: { text: "", truncated: false, estimatedTokens: 0, ambiguous: true } };
    const { client, calls } = fakeClient([GOAL_TURN]);
    const session = fakeSession({ observations: [ambiguous] });
    await runAgentLoop(session, loopOptions(client, { providers: ["claude-cli", "anthropic"] }));

    expect(session.observeCalls).toEqual([false, true]);
    const content = calls[0]?.messages[0]?.content;
    expect(Array.isArray(content) && content.some((block) => block.type === "image")).toBe(true);
    expect(calls[0]?.model).toBe("claude-haiku-4-5");
  });

  it("completes text-only when only a non-vision provider is configured and the snapshot is ambiguous", async () => {
    const ambiguous: AgentObservation = { url: "http://t/a", aria: { text: "", truncated: false, estimatedTokens: 0, ambiguous: true } };
    const { client, calls } = fakeClient([GOAL_TURN]);
    const session = fakeSession({ observations: [ambiguous] });
    const summary = await runAgentLoop(session, loopOptions(client, { providers: ["claude-cli"] }));

    expect(summary).toMatchObject({ stopReason: "goal_reported", goalClaimed: true });
    expect(session.observeCalls).toEqual([false, true, false]);
    expect(calls[0]?.model).toBe("claude-cli:haiku");
    const content = calls[0]?.messages[0]?.content;
    expect(Array.isArray(content) && content.some((block) => block.type === "image")).toBe(false);
  });

  it("honours needsVision from the model on the next turn", async () => {
    const { client } = fakeClient([{ ...CLICK_TURN, needsVision: true }, GOAL_TURN]);
    const session = fakeSession();
    await runAgentLoop(session, loopOptions(client));
    expect(session.observeCalls).toEqual([false, true]);
  });

  it("keeps the ARIA text, not raw HTML, as the primary observation", async () => {
    const { client, calls } = fakeClient([GOAL_TURN]);
    await runAgentLoop(fakeSession(), loopOptions(client));
    const content = calls[0]?.messages[0]?.content;
    const text = Array.isArray(content) ? content.map((block) => (block.type === "text" ? block.text : "")).join("") : String(content);
    expect(text).toContain('- button "Go"');
    expect(Array.isArray(content) && content.some((block) => block.type === "image")).toBe(false);
    expect(text).not.toContain("data-testid");
  });

  it("retries a transient provider failure but gives up after repeated ones", async () => {
    const transient = fakeClient([new Error("network down"), GOAL_TURN]);
    await expect(runAgentLoop(fakeSession(), loopOptions(transient.client))).resolves.toMatchObject({ stopReason: "goal_reported" });

    const persistent = fakeClient(Array.from({ length: MAX_CONSECUTIVE_INFRA_FAILURES }, () => new Error("network down")));
    await expect(runAgentLoop(fakeSession(), loopOptions(persistent.client))).rejects.toThrow("network down");
  });

  it("fails loudly when no provider can serve the request", async () => {
    const { client } = fakeClient([]);
    await expect(runAgentLoop(fakeSession(), loopOptions(client, { providers: [] }))).rejects.toBeInstanceOf(NoProviderConfiguredError);
  });

  it("describes the turn tool with a 1-5 action batch", async () => {
    const { client, calls } = fakeClient([GOAL_TURN]);
    await runAgentLoop(fakeSession(), loopOptions(client));
    const tool = (calls[0] as AnthropicCreateParameters).tools?.[0];
    const properties = tool?.input_schema.properties as { actions: { minItems: number; maxItems: number } };
    expect(properties.actions.minItems).toBe(1);
    expect(properties.actions.maxItems).toBe(5);
    expect(tool?.input_schema).not.toHaveProperty("$schema");
  });
});
