import {
  createModelRouter,
  type AgentObservation,
  type AgentPageSession,
  type AnthropicVisionLike,
  type BatchResult,
  type CapturedObservation,
  type StateTransition,
} from "@silly-rabbit/engine";
import type { AgentEndStateExpectation, AgentTurn } from "@silly-rabbit/shared";
import { AGENT_TURN_TOOL_NAME } from "../agent/agentTurnTool.js";
import { SUCCESS_CRITERIA_TOOL_NAME } from "../agent/successCriteria.js";

type ScriptedReply = AgentTurn | Error | { invalid: true };

interface FakeClient {
  client: AnthropicVisionLike;
  criteriaCalls: Array<Parameters<AnthropicVisionLike["messages"]["create"]>[0]>;
  calls: Array<Parameters<AnthropicVisionLike["messages"]["create"]>[0]>;
}

export function fakeClient(replies: ScriptedReply[], criteria: Record<string, string> = { urlContains: "/b" }): FakeClient {
  const queue = [...replies];
  const calls: FakeClient["calls"] = [];
  const criteriaCalls: FakeClient["criteriaCalls"] = [];
  return {
    calls,
    criteriaCalls,
    client: {
      messages: {
        create: (parameters) => {
          if (parameters.tool_choice?.name === SUCCESS_CRITERIA_TOOL_NAME) {
            criteriaCalls.push(parameters);
            return Promise.resolve({
              content: [{ type: "tool_use", name: SUCCESS_CRITERIA_TOOL_NAME, input: criteria }],
              usage: { input_tokens: 1, output_tokens: 1 },
            });
          }
          calls.push(parameters);
          const reply = queue.shift();
          if (!reply) {
            return Promise.reject(new Error("fakeClient: no more scripted replies"));
          }
          if (reply instanceof Error) {
            return Promise.reject(reply);
          }
          const input = "invalid" in reply ? { reasoning: "x", actions: [] } : reply;
          return Promise.resolve({
            content: [{ type: "tool_use", name: AGENT_TURN_TOOL_NAME, input }],
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
    },
  };
}

export const PROGRESS: StateTransition = {
  urlBefore: "http://t/a",
  urlAfter: "http://t/b",
  urlChanged: true,
  ariaChanged: true,
  newConsoleErrors: [],
  newHttpErrors: [],
  blank: false,
};
export const NO_PROGRESS: StateTransition = { ...PROGRESS, urlAfter: "http://t/a", urlChanged: false, ariaChanged: false };

export function okBatch(transition: StateTransition): BatchResult {
  return { outcomes: [{ index: 0, kind: "click", description: 'click button "Go"', status: "ok" }], transition, stoppedEarly: false };
}

interface FakeSessionOptions {
  batches?: BatchResult[];
  observations?: AgentObservation[];
  verification?: { verified: boolean; notes: string[] };
}

export function fakeSession(
  options: FakeSessionOptions = {},
): AgentPageSession & { observeCalls: boolean[]; recorded: number; expectations: Array<AgentEndStateExpectation | undefined> } {
  const batches = [...(options.batches ?? [])];
  const observations = [...(options.observations ?? [])];
  const state = { observeCalls: [] as boolean[], recorded: 0, expectations: [] as Array<AgentEndStateExpectation | undefined> };
  const defaultObservation: AgentObservation = {
    url: "http://t/a",
    aria: { text: '- button "Go"', truncated: false, estimatedTokens: 4, ambiguous: false },
  };
  return {
    get observeCalls() {
      return state.observeCalls;
    },
    get recorded() {
      return state.recorded;
    },
    get expectations() {
      return state.expectations;
    },
    observe: (observeOptions) => {
      state.observeCalls.push(observeOptions.includeScreenshot);
      const next = observations.shift() ?? defaultObservation;
      return Promise.resolve(observeOptions.includeScreenshot && !next.screenshotBase64 ? { ...next, screenshotBase64: "AAAA" } : next);
    },
    executeBatch: () => Promise.resolve(batches.shift() ?? okBatch(PROGRESS)),
    recordObservation: () => {
      state.recorded += 1;
      return Promise.resolve({ url: "http://t/b", ariaSnapshot: "- main" } satisfies CapturedObservation);
    },
    verifyEndState: (expectation) => {
      state.expectations.push(expectation);
      return Promise.resolve(options.verification ?? { verified: true, notes: [] });
    },
  };
}

export const CLICK_TURN: AgentTurn = { reasoning: "go", actions: [{ kind: "click", target: { by: "role", role: "button", value: "Go" } }] };
export const GOAL_TURN: AgentTurn = { reasoning: "done", goalReached: true };

export function loopOptions(client: AnthropicVisionLike, overrides: { maxTurns?: number; providers?: Parameters<typeof createModelRouter>[0] } = {}) {
  const router = createModelRouter(overrides.providers ?? ["anthropic"]);
  return {
    charter: "reach b",
    maxTurns: overrides.maxTurns ?? 10,
    clientFactory: () => client,
    selectModel: (request: Parameters<typeof router.select>[0]) => router.select(request),
  };
}
