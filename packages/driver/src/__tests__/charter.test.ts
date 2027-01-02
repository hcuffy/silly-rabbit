import { describe, expect, it, vi } from "vitest";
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

  it.each([
    ["test billing / checkout", ["", undefined]],
    ["Check the locations list / detail view", ["/fleet/auth/platform/locations"]],
  ])("ignores a lone slash in %j", (charter, paths) => {
    const planned = resolveCharter(charter).steps.map((step) => (step.kind === "navigate" ? step.path : undefined));
    expect(planned).toEqual(paths);
  });

  it.each(["check /#/settings", "check /orders/:id", "check /orders/{id}", "check /search?q=a"])("never truncates the route in %j", (charter) => {
    expect(resolveCharter(charter).steps).toEqual([]);
  });

  it.each([
    "check /billing but never open /account/delete",
    "check /billing, do not open /reports",
    "check /billing and /users/42/delete-account",
    'check "/billing" (and /%64elete)',
  ])("plans only the safe, wanted route for %j", (charter) => {
    expect(resolveCharter(charter).steps).toEqual([{ kind: "navigate", path: "/billing" }]);
  });

  it.each([
    "check /billing does not crash and /reports loads",
    "make sure these do not crash: /billing, /reports",
    "check /billing,/reports",
    "check /billing|/reports",
  ])("plans both routes for %j", (charter) => {
    expect(resolveCharter(charter).steps).toEqual([
      { kind: "navigate", path: "/billing" },
      { kind: "navigate", path: "/reports" },
    ]);
  });

  it.each(["Check that we do not lose rows in the locations list", "verify, without changing data, the locations flow"])(
    "keeps the locations flow for %j",
    (charter) => {
      expect(resolveCharter(charter).name).toBe("locations-flow");
    },
  );

  it.each([
    "check /billing's totals",
    "check **/billing**",
    "check /billing, never open /reports or /users",
    "check /billing, skip /reports",
    "check everything on /billing except /reports",
    "check /billing and avoid visiting /reports",
  ])("plans only /billing for %j", (charter) => {
    expect(resolveCharter(charter).steps).toEqual([{ kind: "navigate", path: "/billing" }]);
  });

  it.each([
    "check /billing but do not check /admin",
    "check /billing, do not test /admin",
    "check /billing, never access /admin",
    "check /billing, don't visit or test /admin",
    "check /billing without /admin",
    "check /billing, do not open the page /admin",
    "check /billing without checking /admin",
  ])("does not plan the forbidden route in %j", (charter) => {
    expect(resolveCharter(charter).steps).toEqual([{ kind: "navigate", path: "/billing" }]);
  });

  it("still plans the routes around wording such as without changing data", () => {
    expect(resolveCharter("check /billing without changing data").steps).toEqual([{ kind: "navigate", path: "/billing" }]);
  });

  it("reads an 80k character charter in linear time", () => {
    const start = performance.now();

    resolveCharter("not ".repeat(20_000));
    resolveCharter(`/a${")".repeat(80_000)}b`);

    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("reports a route it drops because the charter negates it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    resolveCharter("check /billing, do not open /reports");

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("/reports"));
    warn.mockRestore();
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
