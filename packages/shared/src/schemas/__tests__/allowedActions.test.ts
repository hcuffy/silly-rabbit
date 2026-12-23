import { describe, expect, it } from "vitest";
import { SafetyViolation } from "../../safetyGuards.js";
import {
  AllowedActionsSchema,
  assertScenarioAllowsTarget,
  describeAllowedActions,
  describeAllowedActionsMisuse,
  isActionKindAllowed,
  isActionTargetAllowed,
  MAX_ALLOWED_ACTION_TARGETS,
} from "../allowedActions.js";

describe("AllowedActionsSchema", () => {
  it("accepts kinds, targets, or both", () => {
    expect(AllowedActionsSchema.safeParse({ kinds: ["click", "fill"] }).success).toBe(true);
    expect(AllowedActionsSchema.safeParse({ targets: [{ role: "button", name: "Save*" }] }).success).toBe(true);
    expect(AllowedActionsSchema.safeParse({ kinds: ["click"], targets: [{ name: "Search" }] }).success).toBe(true);
  });

  it("rejects an empty object, empty lists and a target with neither role nor name", () => {
    expect(AllowedActionsSchema.safeParse({}).success).toBe(false);
    expect(AllowedActionsSchema.safeParse({ kinds: [] }).success).toBe(false);
    expect(AllowedActionsSchema.safeParse({ targets: [] }).success).toBe(false);
    expect(AllowedActionsSchema.safeParse({ targets: [{}] }).success).toBe(false);
  });

  it("rejects unknown action kinds and unknown keys", () => {
    expect(AllowedActionsSchema.safeParse({ kinds: ["drag"] }).success).toBe(false);
    expect(AllowedActionsSchema.safeParse({ kinds: ["click"], extra: true }).success).toBe(false);
    expect(AllowedActionsSchema.safeParse({ targets: [{ role: "button", selector: "#x" }] }).success).toBe(false);
  });

  it("caps the number of targets", () => {
    const targets = Array.from({ length: MAX_ALLOWED_ACTION_TARGETS + 1 }, (_unused, index) => ({ name: `Item ${index}` }));
    expect(AllowedActionsSchema.safeParse({ targets }).success).toBe(false);
  });
});

describe("scenario allowlist matching", () => {
  it("allows every kind and target when no allowlist is set", () => {
    expect(isActionKindAllowed(undefined, "click")).toBe(true);
    expect(isActionTargetAllowed(undefined, { role: "button", accessibleName: "Anything" })).toBe(true);
  });

  it("allows only listed kinds", () => {
    const allowed = { kinds: ["click" as const, "fill" as const] };
    expect(isActionKindAllowed(allowed, "fill")).toBe(true);
    expect(isActionKindAllowed(allowed, "navigate")).toBe(false);
  });

  it("matches names case-insensitively with * wildcards and requires the whole name to match", () => {
    const allowed = { targets: [{ role: "button", name: "save*" }] };
    expect(isActionTargetAllowed(allowed, { role: "button", accessibleName: "Save changes" })).toBe(true);
    expect(isActionTargetAllowed(allowed, { role: "BUTTON", accessibleName: "SAVE" })).toBe(true);
    expect(isActionTargetAllowed(allowed, { role: "button", accessibleName: "Do not save" })).toBe(false);
    expect(isActionTargetAllowed(allowed, { role: "link", accessibleName: "Save changes" })).toBe(false);
  });

  it("treats regular-expression characters in a pattern literally", () => {
    const allowed = { targets: [{ name: "Item (1)." }] };
    expect(isActionTargetAllowed(allowed, { role: "button", accessibleName: "Item (1)." })).toBe(true);
    expect(isActionTargetAllowed(allowed, { role: "button", accessibleName: "Item 1x" })).toBe(false);
  });

  it("matches on role alone and on name alone", () => {
    expect(isActionTargetAllowed({ targets: [{ role: "textbox" }] }, { role: "textbox", accessibleName: "" })).toBe(true);
    expect(isActionTargetAllowed({ targets: [{ name: "Search" }] }, { role: "searchbox", accessibleName: "search" })).toBe(true);
  });

  it("fails closed on an unnamed target when only named targets are allowed", () => {
    expect(isActionTargetAllowed({ targets: [{ name: "Search" }] }, { role: "button", accessibleName: "" })).toBe(false);
  });

  it("assertScenarioAllowsTarget throws a SCENARIO_ALLOWLIST SafetyViolation naming the target", () => {
    const allowed = { targets: [{ role: "button", name: "Save" }] };
    expect(() => assertScenarioAllowsTarget(allowed, { role: "button", accessibleName: "Save" })).not.toThrow();
    expect(() => assertScenarioAllowsTarget(allowed, { role: "button", accessibleName: "Export" })).toThrow(SafetyViolation);
    try {
      assertScenarioAllowsTarget(allowed, { role: "button", accessibleName: "Export" });
    } catch (error) {
      expect(error).toMatchObject({ guard: "SCENARIO_ALLOWLIST" });
      expect((error as Error).message).toContain("Export");
    }
  });
});

describe("allowedActions misuse and description", () => {
  it("rejects an allowlist outside agent mode and accepts it inside", () => {
    const allowed = { kinds: ["click" as const] };
    expect(describeAllowedActionsMisuse("charter", allowed)).toContain("only applies to mode agent");
    expect(describeAllowedActionsMisuse("smoke", allowed)).toContain("only applies to mode agent");
    expect(describeAllowedActionsMisuse("agent", allowed)).toBeUndefined();
    expect(describeAllowedActionsMisuse("charter", undefined)).toBeUndefined();
  });

  it("describes kinds and targets for the agent prompt and the dashboard", () => {
    expect(describeAllowedActions(undefined)).toEqual([]);
    const lines = describeAllowedActions({ kinds: ["click", "fill"], targets: [{ role: "button", name: "Save*" }, { name: "Search" }] });
    expect(lines[0]).toContain("click, fill");
    expect(lines[1]).toContain('role button named "Save*"');
    expect(lines[1]).toContain('any role named "Search"');
  });
});
