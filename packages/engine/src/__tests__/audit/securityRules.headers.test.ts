import { describe, expect, it } from "vitest";
import { evaluateDocumentHeaders } from "../../audit/securityRules.js";

function rulesFor(url: string, headers: Record<string, string>): string[] {
  return evaluateDocumentHeaders({ url, headers }).map((signal) => signal.rule);
}

const HARDENED_HEADERS = {
  "content-security-policy": "default-src 'self'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000",
  "referrer-policy": "no-referrer",
};

describe("evaluateDocumentHeaders", () => {
  it("reports every missing security header on an https origin", () => {
    expect(rulesFor("https://app.example.com/", {}).sort()).toEqual(
      ["content-type-options-missing", "csp-missing", "frame-protection-missing", "hsts-missing", "referrer-policy-missing"].sort(),
    );
  });

  it("reports nothing for a fully hardened https response", () => {
    expect(rulesFor("https://app.example.com/", HARDENED_HEADERS)).toEqual([]);
  });

  it("skips HSTS for http://localhost and http://127.0.0.1", () => {
    expect(rulesFor("http://localhost:3000/", {})).not.toContain("hsts-missing");
    expect(rulesFor("http://127.0.0.1:8080/", {})).not.toContain("hsts-missing");
  });

  it("skips HSTS for https://localhost and https://127.0.0.1 but not other https hosts", () => {
    expect(rulesFor("https://localhost:3000/", {})).not.toContain("hsts-missing");
    expect(rulesFor("https://127.0.0.1:8443/", {})).not.toContain("hsts-missing");
    expect(rulesFor("https://app.example.com/", {})).toContain("hsts-missing");
  });

  it("does not evaluate HSTS on a non-local plain http origin", () => {
    expect(rulesFor("http://staging.example.com/", {})).not.toContain("hsts-missing");
  });

  it("accepts a CSP frame-ancestors directive in place of X-Frame-Options", () => {
    const headers: Record<string, string> = { ...HARDENED_HEADERS, "content-security-policy": "frame-ancestors 'none'" };
    delete headers["x-frame-options"];
    expect(rulesFor("https://app.example.com/", headers)).toEqual([]);
  });

  it("flags X-Frame-Options missing when the CSP has no frame-ancestors", () => {
    const headers: Record<string, string> = { ...HARDENED_HEADERS };
    delete headers["x-frame-options"];
    expect(rulesFor("https://app.example.com/", headers)).toEqual(["frame-protection-missing"]);
  });

  it("flags X-Content-Type-Options values other than nosniff", () => {
    expect(rulesFor("https://app.example.com/", { ...HARDENED_HEADERS, "x-content-type-options": "sniff" })).toEqual([
      "content-type-options-missing",
    ]);
  });

  it("matches header names case-insensitively", () => {
    const headers = Object.fromEntries(Object.entries(HARDENED_HEADERS).map(([name, value]) => [name.toUpperCase(), value]));
    expect(rulesFor("https://app.example.com/", headers)).toEqual([]);
  });

  it("flags X-Powered-By and versioned Server headers as low severity", () => {
    const signals = evaluateDocumentHeaders({
      url: "https://app.example.com/",
      headers: { ...HARDENED_HEADERS, "x-powered-by": "Express", server: "nginx/1.18.0" },
    });
    expect(signals.map((signal) => [signal.rule, signal.severity])).toEqual([
      ["x-powered-by-disclosure", "LOW"],
      ["server-version-disclosure", "LOW"],
    ]);
  });

  it("ignores a Server header without a version", () => {
    expect(rulesFor("https://app.example.com/", { ...HARDENED_HEADERS, server: "cloudflare" })).toEqual([]);
  });

  it("scopes signatures to the origin so every page of one origin dedupes to one finding", () => {
    const first = evaluateDocumentHeaders({ url: "https://app.example.com/a", headers: {} });
    const second = evaluateDocumentHeaders({ url: "https://app.example.com/b?x=1", headers: {} });
    expect(second.map((signal) => signal.signature)).toEqual(first.map((signal) => signal.signature));
  });

  it("ignores non-http documents", () => {
    expect(rulesFor("about:blank", {})).toEqual([]);
  });
});
