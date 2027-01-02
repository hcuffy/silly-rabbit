import { describe, expect, it } from "vitest";
import { resolveExplorationPlan } from "../explorationPlan.js";

describe("resolveExplorationPlan", () => {
  it("smoke mode visits the base URL root plus included routes and ignores the charter text", () => {
    const plan = resolveExplorationPlan({ mode: "smoke", charter: "anything at all", routes: { include: ["/reports", "/billing"] } });

    expect(plan.name).toBe("smoke");
    expect(plan.steps).toEqual([
      { kind: "navigate", path: "" },
      { kind: "navigate", path: "/reports" },
      { kind: "navigate", path: "/billing" },
    ]);
  });

  it("smoke mode with no routes is a single visit of the root", () => {
    expect(resolveExplorationPlan({ mode: "smoke", charter: "x" }).steps).toEqual([{ kind: "navigate", path: "" }]);
  });

  it("smoke mode de-duplicates included routes", () => {
    const plan = resolveExplorationPlan({ mode: "smoke", charter: "x", routes: { include: ["/a", "/a", "/b"] } });
    expect(plan.steps).toHaveLength(3);
  });

  it("charter mode plans a root visit for free text instead of rejecting it", () => {
    const plan = resolveExplorationPlan({ mode: "charter", charter: "do something unrelated" });

    expect(plan.steps[0]).toEqual({ kind: "navigate", path: "" });
  });

  it("fails clearly when a charter only names a destructive route, unless routes.include opts in", () => {
    expect(() => resolveExplorationPlan({ mode: "charter", charter: "check /logout" })).toThrow(/routes\.include/);

    const plan = resolveExplorationPlan({ mode: "charter", charter: "check /logout", routes: { include: ["/logout"] } });

    expect(plan.steps).toEqual([{ kind: "navigate", path: "/logout" }]);
  });

  it("charter mode resolves the charter plan and appends included routes after it", () => {
    const plan = resolveExplorationPlan({
      mode: "charter",
      charter: "test the locations flow",
      nav: { locationsPath: "/places" },
      routes: { include: ["/places", "/extra"] },
    });

    expect(plan.steps).toEqual([
      { kind: "navigate", path: "/places" },
      { kind: "navigate", path: "/extra" },
    ]);
  });
});

describe("resolveExplorationPlan — agent mode", () => {
  it("has no scripted plan; the agent drives the run", () => {
    expect(() => resolveExplorationPlan({ mode: "agent", charter: "sign in" })).toThrow(/no scripted plan/);
  });
});
