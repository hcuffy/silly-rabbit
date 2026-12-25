import { describe, expect, it } from "vitest";
import { DEFAULT_AUDIT_CONFIG } from "../auditConfig.js";
import { buildQuickLaunchRunRequest, QuickLaunchInputSchema } from "../quickLaunch.js";
import { AuthProfileNameSchema } from "../schemas/authProfileName.js";
import { DEFAULT_TEST_PILLARS, resolvePillarAudit, TestPillarsSchema } from "../schemas/testPillar.js";

describe("quick launch request mapping", () => {
  it("defaults to all four pillars, an agent run when a goal is given, and video for UI/UX", () => {
    expect(DEFAULT_TEST_PILLARS).toEqual(["uiux", "security", "features", "performance"]);
    expect(buildQuickLaunchRunRequest({ targetUrl: "https://app.example.com", goal: " add to cart ", pillars: [...DEFAULT_TEST_PILLARS] })).toEqual({
      mode: "agent",
      charter: "add to cart",
      targetBaseUrl: "https://app.example.com",
      pillars: ["uiux", "security", "features", "performance"],
      recordVideo: true,
    });
  });

  it("falls back to smoke when Features is off or no goal is given", () => {
    expect(buildQuickLaunchRunRequest({ targetUrl: "https://a.example", goal: "ignored", pillars: ["security"] })).toMatchObject({
      mode: "smoke",
      recordVideo: false,
    });
  });

  it("drops the Features pillar from a goalless smoke run and rejects Features alone without a goal", () => {
    expect(buildQuickLaunchRunRequest({ targetUrl: "https://a.example", pillars: [...DEFAULT_TEST_PILLARS] })).toMatchObject({
      mode: "smoke",
      pillars: ["uiux", "security", "performance"],
    });
    expect(QuickLaunchInputSchema.safeParse({ targetUrl: "https://a.example", pillars: ["features"] }).success).toBe(false);
  });

  it("leaves routing out for auto and carries an explicit provider and auth profile", () => {
    expect(buildQuickLaunchRunRequest({ targetUrl: "https://a.example", pillars: ["uiux"], routing: "auto" })).not.toHaveProperty("routing");
    expect(buildQuickLaunchRunRequest({ targetUrl: "https://a.example", pillars: ["uiux"], routing: "xai", authProfile: "work.v2" })).toMatchObject({
      routing: "xai",
      authProfile: "work.v2",
    });
  });

  it("normalises pillar order and rejects empty and unknown pillars", () => {
    expect(TestPillarsSchema.parse(["performance", "uiux"])).toEqual(["uiux", "performance"]);
    expect(TestPillarsSchema.safeParse([]).success).toBe(false);
    expect(TestPillarsSchema.safeParse(["seo"]).success).toBe(false);
  });

  it.each(["ftp://x.example", "javascript:alert(1)", "file:///etc/passwd", "app.example.com", ""])("rejects the target %j", (targetUrl) => {
    expect(QuickLaunchInputSchema.safeParse({ targetUrl, pillars: ["uiux"] }).success).toBe(false);
  });

  it.each(["../x", "..", ".", "a/b", "a b", "a\u0000b", ""])("rejects the auth profile name %j", (name) => {
    expect(AuthProfileNameSchema.safeParse(name).success).toBe(false);
  });

  it.each(["work", "staging.admin", "a_b-c.2"])("accepts the auth profile name %j", (name) => {
    expect(AuthProfileNameSchema.safeParse(name).success).toBe(true);
  });
});

describe("resolvePillarAudit", () => {
  it("maps pillars onto the audit toggles and never re-enables what the operator turned off", () => {
    expect(resolvePillarAudit(["security"], DEFAULT_AUDIT_CONFIG)).toMatchObject({ securityEnabled: true, performanceEnabled: false });
    expect(resolvePillarAudit(["performance", "uiux"], DEFAULT_AUDIT_CONFIG)).toMatchObject({ securityEnabled: false, performanceEnabled: true });
    expect(resolvePillarAudit(["security", "performance"], { ...DEFAULT_AUDIT_CONFIG, securityEnabled: false })).toMatchObject({
      securityEnabled: false,
      performanceEnabled: true,
    });
  });
});
