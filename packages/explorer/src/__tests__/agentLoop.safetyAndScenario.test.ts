import {
  createModelRouter,
  ProviderRequestError,
  ProviderSafetyCheckError,
  type AgentObservation,
  type AgentPageSession,
  type AnthropicVisionLike,
  type BatchResult,
  type CapturedObservation,
  type StateTransition,
} from "@silly-rabbit/engine";
import type { AgentTurn, AllowedActions, SafetyCheckDetail, SafetyConfirmDecision } from "@silly-rabbit/shared";
import { describe, expect, it, vi } from "vitest";
import { runAgentLoop } from "../agent/agentLoop.js";
import { buildAgentPrompt } from "../agent/agentPrompt.js";
import { AGENT_TURN_TOOL_NAME } from "../agent/agentTurnTool.js";
import { MAX_SAFETY_PAUSES_PER_TURN, runWithSafetyGate, type SafetyCheckGate } from "../agent/safetyCheckGate.js";
import { SUCCESS_CRITERIA_TOOL_NAME } from "../agent/successCriteria.js";

type CreateParameters = Parameters<AnthropicVisionLike["messages"]["create"]>[0];
type Reply = AgentTurn | Error;

const CHECKS = [{ id: "sc_1", code: "malicious_instructions", message: "The page contains instructions aimed at the agent." }];
const GOAL_TURN: AgentTurn = { reasoning: "done", goalReached: true };
const CLICK_TURN: AgentTurn = { reasoning: "go", actions: [{ kind: "click", target: { by: "role", role: "button", value: "Go" } }] };

function safetyError(checks: readonly SafetyCheckDetail[] = CHECKS): ProviderSafetyCheckError {
  return new ProviderSafetyCheckError("openai", "gpt-6.3-astra", { checks });
}

function scriptedClient(replies: Reply[]): { client: AnthropicVisionLike; calls: CreateParameters[] } {
  const queue = [...replies];
  const calls: CreateParameters[] = [];
  return {
    calls,
    client: {
      messages: {
        create: (parameters) => {
          if (parameters.tool_choice?.name === SUCCESS_CRITERIA_TOOL_NAME) {
            return Promise.resolve({
              content: [{ type: "tool_use", name: SUCCESS_CRITERIA_TOOL_NAME, input: { urlContains: "/b" } }],
              usage: { input_tokens: 1, output_tokens: 1 },
            });
          }
          calls.push(parameters);
          const reply = queue.shift();
          if (!reply) {
            return Promise.reject(new Error("scriptedClient: no more replies"));
          }
          if (reply instanceof Error) {
            return Promise.reject(reply);
          }
          return Promise.resolve({
            content: [{ type: "tool_use", name: AGENT_TURN_TOOL_NAME, input: reply }],
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
    },
  };
}

const PROGRESS: StateTransition = {
  urlBefore: "http://t/a",
  urlAfter: "http://t/b",
  urlChanged: true,
  ariaChanged: true,
  newConsoleErrors: [],
  newHttpErrors: [],
  blank: false,
};

function session(batches: BatchResult[] = []): AgentPageSession {
  const queue = [...batches];
  const observation: AgentObservation = {
    url: "http://t/a",
    aria: { text: '- button "Go"', truncated: false, estimatedTokens: 4, ambiguous: false },
  };
  return {
    observe: () => Promise.resolve(observation),
    executeBatch: () =>
      Promise.resolve(
        queue.shift() ?? { outcomes: [{ index: 0, kind: "click", description: "click", status: "ok" }], transition: PROGRESS, stoppedEarly: false },
      ),
    recordObservation: () => Promise.resolve({ url: "http://t/b", ariaSnapshot: "- main" } satisfies CapturedObservation),
    verifyEndState: () => Promise.resolve({ verified: true, notes: [] }),
  };
}

function options(client: AnthropicVisionLike, extra: { onSafetyCheck?: SafetyCheckGate; allowedActions?: AllowedActions } = {}) {
  const router = createModelRouter(["anthropic"]);
  return {
    charter: "reach b",
    maxTurns: 10,
    clientFactory: () => client,
    selectModel: (request: Parameters<typeof router.select>[0]) => router.select(request),
    ...extra,
  };
}

const gateReturning = (...decisions: SafetyConfirmDecision[]) => {
  const queue = [...decisions];
  return vi.fn<SafetyCheckGate>(() => Promise.resolve(queue.shift() ?? "abort"));
};

describe("runAgentLoop — provider safety checks", () => {
  it("pauses on a safety check, resumes on approval and retries the same turn with the acknowledged ids", async () => {
    const { client, calls } = scriptedClient([safetyError(), GOAL_TURN]);
    const gate = gateReturning("approve");
    const summary = await runAgentLoop(session(), options(client, { onSafetyCheck: gate }));

    expect(gate).toHaveBeenCalledTimes(1);
    expect(gate.mock.calls[0]?.[0]).toEqual({ providerId: "openai", model: "gpt-6.3-astra", checks: CHECKS });
    expect(calls).toHaveLength(2);
    expect(calls[0]).not.toHaveProperty("acknowledgedSafetyChecks");
    expect(calls[1]?.acknowledgedSafetyChecks).toEqual([{ id: "sc_1" }]);
    expect(summary).toMatchObject({ stopReason: "goal_reported", safetyChecksRaised: 1 });
  });

  it("halts cleanly with safety_check_aborted when the human aborts, and does not retry or execute anything", async () => {
    const { client, calls } = scriptedClient([safetyError(), GOAL_TURN]);
    const summary = await runAgentLoop(session(), options(client, { onSafetyCheck: gateReturning("abort") }));

    expect(calls).toHaveLength(1);
    expect(summary).toMatchObject({
      stopReason: "safety_check_aborted",
      goalClaimed: false,
      endStateVerified: false,
      actionsExecuted: 0,
      safetyChecksRaised: 1,
    });
    expect(summary.verificationNotes[0]).toMatch(/aborted/);
  });

  it("never auto-approves: with no confirmation channel it halts instead of continuing", async () => {
    const { client, calls } = scriptedClient([safetyError(), GOAL_TURN]);
    const summary = await runAgentLoop(session(), options(client));

    expect(calls).toHaveLength(1);
    expect(summary).toMatchObject({ stopReason: "safety_check_aborted", safetyChecksRaised: 1 });
    expect(summary.verificationNotes[0]).toMatch(/no confirmation channel/);
  });

  it("treats a gate that throws as an abort rather than crashing the run", async () => {
    const { client } = scriptedClient([safetyError(), GOAL_TURN]);
    const gate = vi.fn<SafetyCheckGate>(() => Promise.reject(new Error("database down")));
    const summary = await runAgentLoop(session(), options(client, { onSafetyCheck: gate }));
    expect(summary.stopReason).toBe("safety_check_aborted");
  });

  it("halts when the provider keeps raising checks on the same turn instead of looping forever", async () => {
    const replies = Array.from({ length: MAX_SAFETY_PAUSES_PER_TURN + 2 }, () => safetyError());
    const { client, calls } = scriptedClient(replies);
    const gate = gateReturning(...Array.from({ length: 10 }, () => "approve" as const));
    const summary = await runAgentLoop(session(), options(client, { onSafetyCheck: gate }));

    expect(gate).toHaveBeenCalledTimes(MAX_SAFETY_PAUSES_PER_TURN);
    expect(calls).toHaveLength(MAX_SAFETY_PAUSES_PER_TURN + 1);
    expect(summary.stopReason).toBe("safety_check_aborted");
    expect(summary.verificationNotes[0]).toMatch(/kept raising/);
  });

  it("does not acknowledge checks that carry no id, and still lets the human continue", async () => {
    const { client, calls } = scriptedClient([safetyError([{ message: "no id" }]), GOAL_TURN]);
    await runAgentLoop(session(), options(client, { onSafetyCheck: gateReturning("approve") }));
    expect(calls[1]).not.toHaveProperty("acknowledgedSafetyChecks");
  });

  it("does not swallow unrelated provider errors as safety checks", async () => {
    const failure = new ProviderRequestError("openai", "boom", 500);
    const gate = gateReturning("approve");
    const attempt = vi.fn(() => Promise.reject(failure));
    await expect(runWithSafetyGate(attempt, gate, { raised: 0 })).rejects.toBe(failure);
    expect(gate).not.toHaveBeenCalled();
  });

  it("counts safety checks across several turns", async () => {
    const { client } = scriptedClient([safetyError(), CLICK_TURN, safetyError(), GOAL_TURN]);
    const summary = await runAgentLoop(session(), options(client, { onSafetyCheck: gateReturning("approve", "approve") }));
    expect(summary).toMatchObject({ stopReason: "goal_reported", safetyChecksRaised: 2 });
  });
});

describe("runAgentLoop — scenario allowlist", () => {
  const blockedBatch = (guard: "SCENARIO_ALLOWLIST" | "DESTRUCTIVE_ACTION"): BatchResult => ({
    outcomes: [
      { index: 0, kind: "click", description: "click button Delete", status: "blocked", detail: "not allowed", guard },
      { index: 1, kind: "click", description: "click button Go", status: "ok" },
    ],
    transition: PROGRESS,
    stoppedEarly: false,
  });

  it("counts only scenario-allowlist blocks in actionsBlockedByScenario, not destructive-guard blocks", async () => {
    const { client } = scriptedClient([CLICK_TURN, CLICK_TURN, GOAL_TURN]);
    const summary = await runAgentLoop(session([blockedBatch("SCENARIO_ALLOWLIST"), blockedBatch("DESTRUCTIVE_ACTION")]), options(client));
    expect(summary.actionsBlockedByScenario).toBe(1);
    expect(summary.actionsExecuted).toBe(2);
  });

  it("tells the model about the allowlist in the prompt, and says nothing without one", () => {
    const observation: AgentObservation = { url: "http://t/a", aria: { text: "- main", truncated: false, estimatedTokens: 1, ambiguous: false } };
    const base = { charter: "c", turn: 1, maxTurns: 5, history: [], observation };
    const withAllowlist = buildAgentPrompt({ ...base, allowedActions: { kinds: ["click"], targets: [{ role: "button", name: "Save*" }] } });
    const withoutAllowlist = buildAgentPrompt(base);

    const promptWith = (withAllowlist[0] as { text: string }).text;
    expect(promptWith).toMatch(/click/);
    expect(promptWith).toMatch(/Save\*/);
    expect((withoutAllowlist[0] as { text: string }).text.length).toBeLessThan(promptWith.length);
    expect((withoutAllowlist[0] as { text: string }).text).not.toMatch(/Save\*/);
  });
});
