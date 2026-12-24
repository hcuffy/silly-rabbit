import { describe, expect, it } from "vitest";
import { assertNotProductionUrl, parseProductionUrlPatterns, SafetyViolation } from "../safetyGuards.js";

describe("parseProductionUrlPatterns (moved from backend/driver duplicates into the single shared implementation)", () => {
  it("parses a comma-separated plain-hostname list, not regex — each entry becomes an exact-match pattern", () => {
    const patterns = parseProductionUrlPatterns("app.example.com,example.com");
    expect(patterns).toHaveLength(2);
    expect(patterns[0]?.test("app.example.com")).toBe(true);
    expect(patterns[1]?.test("example.com")).toBe(true);
  });

  it("matches only the exact host — not a subdomain of it, not a superstring containing it", () => {
    const [pattern] = parseProductionUrlPatterns("example.com");
    expect(pattern?.test("example.com")).toBe(true);
    expect(pattern?.test("dev.example.com")).toBe(false);
    expect(pattern?.test("example.com.evil.com")).toBe(false);
  });

  it("an unset or empty env value parses to an empty list (no-op, preserved from before)", () => {
    expect(parseProductionUrlPatterns(undefined)).toEqual([]);
    expect(parseProductionUrlPatterns("")).toEqual([]);
  });
});

describe("assertNotProductionUrl — ports cannot bypass the production guard", () => {
  const patterns = parseProductionUrlPatterns("prod.example.com");

  it.each([
    "https://prod.example.com:8443/",
    "https://prod.example.com:443/",
    "http://prod.example.com:8080/path",
    "https://PROD.example.com.:8443/",
  ])("refuses %s", (url) => {
    expect(() => assertNotProductionUrl(url, patterns)).toThrow(SafetyViolation);
  });

  it("still honours a pattern that names a port", () => {
    const portPatterns = parseProductionUrlPatterns("prod.example.com:8443");
    expect(() => assertNotProductionUrl("https://prod.example.com:8443/", portPatterns)).toThrow(SafetyViolation);
    expect(() => assertNotProductionUrl("https://prod.example.com:9000/", portPatterns)).not.toThrow();
  });
});
