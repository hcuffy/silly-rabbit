import { describe, expect, it } from "vitest";
import { resolveCharter } from "../charter.js";

describe("resolveCharter (driver-spec §4 — charter-scripted, not LLM-chosen)", () => {
  it("resolves the locations charter to a fixed route list", () => {
    const plan = resolveCharter("test the locations flow");
    expect(plan.name).toBe("locations-flow");
    expect(plan.steps).toEqual([{ kind: "navigate", path: "/fleet/auth/platform/locations" }]);
  });

  it("visits the routes the charter names, without needing the word location", () => {
    const plan = resolveCharter("check /billing and /account/settings. Then /billing again");
    expect(plan.steps).toEqual([
      { kind: "navigate", path: "/billing" },
      { kind: "navigate", path: "/account/settings" },
    ]);
  });

  it("starts at the root and follows mentioned links when the charter names no route", () => {
    const plan = resolveCharter("test the billing and/or checkout flow, see http://example.test/elsewhere");
    expect(plan.steps).toEqual([
      { kind: "navigate", path: "" },
      { kind: "visitMentionedLinks", charter: "test the billing and/or checkout flow, see http://example.test/elsewhere" },
    ]);
  });

  it("uses a nav override's locationsPath instead of the mock's fixed shape when set", () => {
    const plan = resolveCharter("test the locations flow", { locationsPath: "/custom/route" });
    expect(plan.steps).toEqual([{ kind: "navigate", path: "/custom/route" }]);
  });

  it("falls back to the mock's fixed shape when nav is passed but locationsPath is unset", () => {
    const plan = resolveCharter("test the locations flow", {});
    expect(plan.steps).toEqual([{ kind: "navigate", path: "/fleet/auth/platform/locations" }]);
  });
});
