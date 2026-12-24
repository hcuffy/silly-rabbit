import { describe, expect, it } from "vitest";
import { describeLaunchSummary } from "../launchSummary.js";

describe("describeLaunchSummary", () => {
  it("describes a smoke audit when no goal is given, even with Features on", () => {
    expect(describeLaunchSummary({ pillars: ["uiux", "features"], goal: "  ", routing: "auto", cheapestModel: "claude-haiku-4-5" })).toBe(
      "Smoke audit · UI/UX, Features · provider: Auto (cheapest first), starting on claude-haiku-4-5",
    );
  });

  it("describes an agent run when Features is on and a goal is given", () => {
    expect(describeLaunchSummary({ pillars: ["security", "features"], goal: "Add to cart", routing: "openai", cheapestModel: undefined })).toBe(
      "Agent run toward your goal · Security, Features · provider: OpenAI (API key)",
    );
  });

  it("ignores a goal when Features is off and handles an empty pillar list", () => {
    expect(describeLaunchSummary({ pillars: [], goal: "Add to cart", routing: "auto", cheapestModel: undefined })).toBe(
      "Smoke audit · no pillars selected · provider: Auto (cheapest first)",
    );
  });
});
