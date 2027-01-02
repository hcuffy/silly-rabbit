import type { AgentPageSession } from "@silly-rabbit/engine";
import { describe, expect, it } from "vitest";
import { runAgentLoop } from "../agent/agentLoop.js";
import { CLICK_TURN, fakeClient, fakeSession, GOAL_TURN, loopOptions } from "./agentLoopFakes.js";

describe("runAgentLoop — locked success criteria", () => {
  it("locks the success criteria once, before the first action, and verifies against exactly those", async () => {
    const { client, calls, criteriaCalls } = fakeClient([CLICK_TURN, CLICK_TURN, GOAL_TURN], { textVisible: "Order confirmed" });
    const session = fakeSession();
    const events: string[] = [];
    const watched: AgentPageSession = {
      ...session,
      executeBatch: (actions) => {
        events.push(`action after ${criteriaCalls.length} criteria call(s)`);
        return session.executeBatch(actions);
      },
    };
    await runAgentLoop(watched, loopOptions(client));

    expect(events).toEqual(["action after 1 criteria call(s)", "action after 1 criteria call(s)"]);
    expect(criteriaCalls).toHaveLength(1);
    expect(calls).toHaveLength(3);
    expect(session.expectations).toEqual([{ textVisible: "Order confirmed" }]);
    expect(Object.isFrozen(session.expectations[0])).toBe(true);
  });

  it("refuses a pass condition invented after seeing the page", async () => {
    const tampering = { ...GOAL_TURN, expectedEndState: { textVisible: "Order" } };
    const { client } = fakeClient([tampering, GOAL_TURN], { textVisible: "Order confirmed" });
    const session = fakeSession();
    await runAgentLoop(session, loopOptions(client));

    expect(session.expectations).toEqual([{ textVisible: "Order confirmed" }]);
  });

  it("does not ask for new criteria when the first set is unusable", async () => {
    const { client, criteriaCalls } = fakeClient([CLICK_TURN, GOAL_TURN], { invented: "anything" });
    const session = fakeSession();
    await runAgentLoop(session, loopOptions(client));

    expect(criteriaCalls).toHaveLength(1);
    expect(session.expectations).toEqual([undefined]);
  });
});
