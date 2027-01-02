import { describe, expect, it } from "vitest";
import { assertNotDestructive, assertNotProductionUrl, parseProductionUrlPatterns, SafetyViolation } from "../safetyGuards.js";

describe("assertNotDestructive — added verbs", () => {
  it.each(["Destroy", "Refund order", "Checkout", "Purge cache"])("refuses a button named %j", (accessibleName) => {
    expect(() => assertNotDestructive({ role: "button", accessibleName })).toThrow(SafetyViolation);
  });
});

describe("assertNotDestructive — target url", () => {
  it.each([
    "https://app.test/items/5/delete",
    "https://app.test/items?action=destroy",
    "https://app.test/account/deleteUser",
    "https://app.test/#/orders/refund",
    "https://app.test/close-account",
    "https://app.test/items/%64elete",
  ])("refuses a harmless name pointing at %s", (targetUrl) => {
    expect(() => assertNotDestructive({ role: "link", accessibleName: "X", targetUrl })).toThrow(SafetyViolation);
  });

  it.each(["https://delete.app.test/items", "https://app.test/payments", "https://app.test/removed-items"])("allows %s", (targetUrl) => {
    expect(() => assertNotDestructive({ role: "link", accessibleName: "X", targetUrl })).not.toThrow();
  });
});

describe("assertNotProductionUrl — documented behaviour", () => {
  it.each(["https://prod.example.com", "https://app.production.example.com"])("refuses %s with no patterns configured", (url) => {
    expect(() => assertNotProductionUrl(url, [])).toThrow(SafetyViolation);
  });

  it.each(["https://non-prod.example.com", "https://products.example.com", "https://staging.example.com"])("allows %s", (url) => {
    expect(() => assertNotProductionUrl(url, [])).not.toThrow();
  });

  it("covers the www form of a listed host", () => {
    expect(() => assertNotProductionUrl("https://www.example.com", parseProductionUrlPatterns("example.com"))).toThrow(SafetyViolation);
  });

  it("covers subdomains through a wildcard entry only", () => {
    const patterns = parseProductionUrlPatterns("*.example.com");
    expect(() => assertNotProductionUrl("https://a.b.example.com", patterns)).toThrow(SafetyViolation);
    expect(() => assertNotProductionUrl("https://badexample.com", patterns)).not.toThrow();
  });
});
