import type { ProviderId } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { createLlmRuntime } from "../llmRuntime.js";

const SECRET_VALUES: Record<Exclude<ProviderId, "claude-cli">, string> = {
  anthropic: "sk-ant-combination-secret-0001",
  openai: "sk-openai-combination-secret-0002",
  xai: "xai-combination-secret-0003",
};

const CHEAPEST_FIRST_PRIORITY: readonly ProviderId[] = ["claude-cli", "xai", "openai", "anthropic"];
const CHEAPEST_FAST_MODEL: Record<ProviderId, string> = {
  "claude-cli": "claude-cli:haiku",
  xai: "grok-4-fast",
  openai: "gpt-5-mini",
  anthropic: "claude-haiku-4-5",
};

const ALL_PROVIDERS: readonly ProviderId[] = ["anthropic", "openai", "xai", "claude-cli"];

function subsetsOf<Item>(items: readonly Item[]): Item[][] {
  return items.reduce<Item[][]>((subsets, item) => [...subsets, ...subsets.map((subset) => [...subset, item])], [[]]);
}

function environmentFor(configured: readonly ProviderId[]): NodeJS.ProcessEnv {
  return {
    ...(configured.includes("anthropic") ? { ANTHROPIC_API_KEY: SECRET_VALUES.anthropic } : {}),
    ...(configured.includes("openai") ? { OPENAI_API_KEY: SECRET_VALUES.openai } : {}),
    ...(configured.includes("xai") ? { XAI_API_KEY: SECRET_VALUES.xai } : {}),
    ...(configured.includes("claude-cli") ? { CLAUDE_CLI_ENABLED: "true" } : {}),
  };
}

describe("llm runtime status across every provider combination", () => {
  it.each(subsetsOf(ALL_PROVIDERS).map((configured) => ({ label: configured.join("+") || "none", configured })))(
    "recommends the cheapest configured model first and leaks no secret for $label",
    async ({ configured }) => {
      const runtime = createLlmRuntime({
        environment: environmentFor(configured),
        anthropicClientFactory: () => ({ messages: { create: () => Promise.reject(new Error("not expected")) } }),
        claudeCliProbe: () => Promise.resolve(true),
      });

      const status = await runtime.status();
      const cheapest = CHEAPEST_FIRST_PRIORITY.find((providerId) => configured.includes(providerId));

      expect(new Set(status.configuredProviderIds)).toEqual(new Set(configured));
      expect(status.recommendedDefault?.providerId).toBe(cheapest);
      expect(status.recommendedDefault?.model).toBe(cheapest ? CHEAPEST_FAST_MODEL[cheapest] : undefined);
      expect(status.videoJudgeReady).toBe(configured.includes("openai"));

      const serialized = JSON.stringify(status);
      for (const secret of Object.values(SECRET_VALUES)) {
        expect(serialized).not.toContain(secret);
      }
      expect(serialized).not.toMatch(/sk-|api[_-]?key/i);
    },
  );

  it("never probes the claude binary unless the operator opted in", async () => {
    let probed = false;
    const runtime = createLlmRuntime({
      environment: {},
      anthropicClientFactory: () => ({ messages: { create: () => Promise.reject(new Error("not expected")) } }),
      claudeCliProbe: () => {
        probed = true;
        return Promise.resolve(true);
      },
    });
    await runtime.status();
    expect(probed).toBe(false);
  });
});
