import { BudgetExhaustedError, type AnthropicLike } from "@silly-rabbit/engine";
import type { ResearchInventory } from "@silly-rabbit/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { matchSectionWithLlm } from "../sectionLocateLlmFallback.js";
import { buildTestPlan } from "../testPlan.js";

const budgetExhaustedClient: AnthropicLike = {
  messages: {
    create: () => {
      throw new BudgetExhaustedError("maxLlmCalls", 5, 0.3);
    },
  },
};

const research: ResearchInventory = {
  featureId: "locations",
  sectionUrl: "https://dev.rabbit.example/fleet/locations",
  sectionHeading: "Locations",
  detectedLanguage: "en",
  elements: [],
  entityFields: [],
  ariaSnapshotMasked: "- table",
  capturedAt: new Date(),
};

describe("BudgetExhaustedError is reported as a budget skip, never as a missing ANTHROPIC_API_KEY", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("buildTestPlan returns no hypotheses and logs the budget cap", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const plan = await buildTestPlan(research, [], { clientFactory: () => budgetExhaustedClient });

    expect(plan).toEqual([]);
    const message = String(logged.mock.calls[0]?.[0]);
    expect(message).toContain("LLM call cap reached");
    expect(message).not.toContain("ANTHROPIC_API_KEY");
  });

  it("matchSectionWithLlm returns a zero-confidence no-match and logs the budget cap", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await matchSectionWithLlm("locations", [{ role: "link", label: "Standorte" }], { clientFactory: () => budgetExhaustedClient });

    expect(result).toEqual({ confidence: 0 });
    const message = String(logged.mock.calls[0]?.[0]);
    expect(message).toContain("LLM call cap reached");
    expect(message).not.toContain("ANTHROPIC_API_KEY");
  });
});
